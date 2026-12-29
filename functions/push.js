// Only fixed messages leave the server. Never accept a URL for notification clicks.
const payloads = {
  test: { title: 'Rep Counter', body: 'Notifications are on for this device.' },
  rest: { title: 'Rest complete', body: 'Time for your next set.' },
  stats: {
    title: 'Daily check-in',
    body: 'Open Today to finish logging your stats.',
  },
  supplement: {
    title: 'Supplement reminder',
    body: 'Open Today to check your remaining supplements.',
  },
  journal: {
    title: 'Journal reminder',
    body: 'Remember to make a journal entry today.',
  },
  evening: {
    title: 'Daily reminder',
    body: 'Check your supplements and journal for today.',
  },
}
// The worker uses the original scheduled time to look up individual alerts
// locally. A delayed push may arrive well after that minute.
function pushMessage(kind, at) {
  const message = { kind, ...payloads[kind] }
  if (kind === 'supplement' || kind === 'evening') message.at = at
  return JSON.stringify(message)
}

const day = 86400000
// Cloud Tasks accepts at most 30 days. Keep the original instant in the
// payload for expiry checks and the service worker's local alert lookup.
function enqueuePush(queue, task, now) {
  const scheduleTime = new Date(Math.min(task.at, now + 28 * day))
  return queue.enqueue(task, { scheduleTime })
}

const providers = new Set([
  'https://web.push.apple.com',
  'https://fcm.googleapis.com',
  'https://updates.push.services.mozilla.com',
])
function validate(data, now) {
  const { action, subscription, events } = data || {}
  const { endpoint, keys } = subscription || {}
  if (
    typeof endpoint !== 'string' ||
    endpoint.length > 2048 ||
    !URL.canParse(endpoint)
  )
    return false
  const url = new URL(endpoint)
  if (
    !providers.has(url.origin) ||
    url.username ||
    url.password ||
    url.href !== endpoint ||
    url.protocol !== 'https:'
  )
    return false
  if (typeof keys?.auth !== 'string' || typeof keys?.p256dh !== 'string')
    return false
  if (!/^[\w-]{87}$/.test(keys?.p256dh) || !/^[\w-]{22}$/.test(keys?.auth))
    return false
  if (action === 'enable' || action === 'disable') return !events
  if (
    !['rest', 'daily'].includes(action) ||
    !Array.isArray(events) ||
    // Reserve additional capacity only for distant supplement slots.
    events.length > (action === 'rest' ? 1 : 140) ||
    events.filter((e) => e?.kind !== 'supplement' || e.at < now + 10 * day)
      .length > 70
  )
    return false
  return events.every(
    (event) =>
      event &&
      Number.isSafeInteger(event.at) &&
      event.at > now - 30000 &&
      Number.isFinite(new Date(event.at).getTime()) &&
      (event.kind === 'supplement' || event.at <= now + 11 * day) &&
      (action === 'rest'
        ? event.kind === 'rest'
        : ['stats', 'evening', 'supplement', 'journal'].includes(event.kind)),
  )
}
module.exports = { validate, payloads, pushMessage, enqueuePush }
