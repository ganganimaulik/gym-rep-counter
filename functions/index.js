const { createHash, randomUUID } = require('node:crypto')
const { initializeApp } = require('firebase-admin/app')
const { getFirestore } = require('firebase-admin/firestore')
const { getFunctions } = require('firebase-admin/functions')
const { defineJsonSecret } = require('firebase-functions/params')
const { onCall, HttpsError } = require('firebase-functions/v2/https')
const { onTaskDispatched } = require('firebase-functions/v2/tasks')
const { validate, pushMessage, enqueuePush } = require('./push')

initializeApp()
const db = getFirestore('default')
const keys = defineJsonSecret('WEB_PUSH_KEYS')
const devices = db.collection('pushDevices')

async function notify(subscription, kind, at) {
  const { sendNotification } = await import('web-push')
  const { publicKey, privateKey } = keys.value()
  await sendNotification(subscription, pushMessage(kind, at), {
    TTL: kind === 'rest' ? 60 : 1800,
    urgency: 'high',
    vapidDetails: {
      subject: 'https://' + process.env.GCLOUD_PROJECT + '.web.app',
      publicKey,
      privateKey,
    },
  })
}

exports.webPush = onCall(
  { secrets: [keys], maxInstances: 5 },
  async ({ auth, data }) => {
    if (!auth || auth.token.firebase.sign_in_provider !== 'google.com')
      throw new HttpsError('unauthenticated', 'Sign in with Google first.')
    if (data?.action === 'key') return keys.value().publicKey
    if (!validate(data, Date.now()))
      throw new HttpsError('invalid-argument', 'Invalid push request.')
    const { action, events } = data
    const {
      endpoint,
      keys: { auth: secret, p256dh },
    } = data.subscription
    const subscription = { endpoint, keys: { auth: secret, p256dh } }
    const id = createHash('sha256').update(subscription.endpoint).digest('hex')
    const device = devices.doc(id)
    const quota = db.collection('pushLimits').doc(auth.uid)
    const revision = randomUUID()
    const signature =
      action === 'daily'
        ? createHash('sha256')
            .update(JSON.stringify(events.map(({ kind, at }) => [kind, at])))
            .digest('hex')
        : null
    const changed = await db.runTransaction(async (tx) => {
      const previous = (await tx.get(device)).data()
      if (previous && previous.uid !== auth.uid)
        throw new HttpsError('permission-denied', 'Device already registered.')
      if (action === 'disable') {
        tx.delete(device)
        return false
      }
      if (action !== 'enable' && !previous)
        throw new HttpsError('not-found', 'Enable notifications again.')
      if (signature && previous.dailySignature === signature) return false
      const hour = Math.floor(Date.now() / 3600000)
      const limit = (await tx.get(quota)).data()
      const count =
        (limit?.hour === hour ? limit.count : 0) + (events?.length ?? 1)
      if (count > 500 && events?.length !== 0)
        throw new HttpsError(
          'resource-exhausted',
          'Notification limit reached.',
        )
      tx.set(quota, { hour, count })
      if (action === 'enable') {
        tx.set(device, { uid: auth.uid, subscription }, { merge: true })
      } else {
        // Replacing the revision invalidates tasks for a paused rest or edited log.
        tx.update(
          device,
          action === 'daily'
            ? { daily: revision, dailySignature: null }
            : { rest: revision },
        )
      }
      return true
    })
    if (!changed) return null
    if (action === 'enable') {
      try {
        await notify(subscription, 'test')
      } catch {
        await device.delete()
        throw new HttpsError(
          'unavailable',
          'Push provider rejected subscription.',
        )
      }
    } else {
      const queue = getFunctions().taskQueue('deliverPush')
      await Promise.all(
        events.map(({ kind, at }) =>
          enqueuePush(queue, { id, action, revision, kind, at }, Date.now()),
        ),
      )
      if (signature) {
        // Only deduplicate fully queued plans. A failed enqueue can be retried.
        await db.runTransaction(async (tx) => {
          if ((await tx.get(device)).get('daily') === revision)
            tx.update(device, { dailySignature: signature })
        })
      }
    }
    return null
  },
)

exports.deliverPush = onTaskDispatched(
  {
    secrets: [keys],
    retryConfig: { maxAttempts: 3, minBackoffSeconds: 5 },
  },
  async ({ data }) => {
    const { id, action, revision, kind, at } = data
    const device = devices.doc(id)
    const snapshot = await device.get()
    if (
      !snapshot.exists ||
      snapshot.get(action) !== revision ||
      Date.now() - at > (kind === 'rest' ? 60000 : 1800000)
    )
      return
    // Recheck the revision before each hop so edits and opt-outs cancel
    // distant reminders without requiring another visit to the app.
    const now = Date.now()
    if (at > now) {
      await enqueuePush(getFunctions().taskQueue('deliverPush'), data, now)
      return
    }
    try {
      await notify(snapshot.get('subscription'), kind, at)
    } catch (error) {
      if ([404, 410].includes(error.statusCode)) {
        await device.delete({ lastUpdateTime: snapshot.updateTime })
      } else throw new Error('Push delivery failed')
    }
  },
)
