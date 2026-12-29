const test = require('node:test')
const assert = require('node:assert/strict')
const { validate, payloads, pushMessage, enqueuePush } = require('./push')
const now = Date.now()
const subscription = {
  endpoint: 'https://web.push.apple.com/Q',
  keys: { p256dh: 'A'.repeat(87), auth: 'B'.repeat(22) },
}
const rest = {
  subscription,
  action: 'rest',
  events: [{ at: now + 30000, kind: 'rest' }],
}
test('only supported endpoints can register or schedule', () => {
  assert.ok(validate(rest, now))
  for (const endpoint of [
    'http://web.push.apple.com/Q',
    'https://example.org/Q',
    'https://web.push.apple.com.example.org/Q',
    'invalid',
  ]) {
    assert.equal(
      validate({ ...rest, subscription: { ...subscription, endpoint } }, now),
      false,
    )
  }
})
test('limits message types, quantity and scheduling horizon but allows cancellation', () => {
  for (const events of [
    [{ kind: 'test', at: now }],
    [{ kind: 'rest', at: now + 12 * 86400000 }],
    [...rest.events, ...rest.events],
    [null],
  ]) {
    assert.equal(validate({ ...rest, events }, now), false)
  }
  assert.ok(validate({ ...rest, events: [] }, now))
  assert.ok(
    validate(
      {
        ...rest,
        action: 'daily',
        events: [
          { kind: 'evening', at: now },
          { kind: 'stats', at: now },
        ],
      },
      now,
    ),
  )
})
test('web-push accepts the VAPID settings and encrypts the notification locally', async () => {
  const { generateVAPIDKeys, generateRequestDetails } = await import('web-push')
  const { publicKey } = generateVAPIDKeys()
  const request = generateRequestDetails(
    { ...subscription, keys: { ...subscription.keys, p256dh: publicKey } },
    JSON.stringify(payloads.rest),
    {
      vapidDetails: { subject: 'https://example.org', ...generateVAPIDKeys() },
    },
  )
  assert.equal(request.headers['Content-Encoding'], 'aes128gcm')
  assert.ok(request.headers.Authorization.startsWith('vapid '))
})

test('accepts ten full days of check-ins and supplement slots, with fixed journal-only copy', () => {
  const events = Array.from({ length: 10 }, (_, day) =>
    [
      'stats',
      'supplement',
      'supplement',
      'supplement',
      'supplement',
      'journal',
      'stats',
    ].map((kind, i) => ({ kind, at: now + day * 86400000 + i * 3600000 })),
  ).flat()
  const request = { subscription, action: 'daily', events }
  assert.ok(validate(request, now))
  assert.equal(
    validate({ ...request, events: [...events, events[0]] }, now),
    false,
  )
  assert.ok(
    validate({ ...request, events: [{ kind: 'journal', at: now }] }, now),
  )
  assert.equal(
    validate({ ...rest, events: [{ kind: 'supplement', at: now }] }, now),
    false,
  )
  assert.match(payloads.supplement.body, /supplement/)
  assert.doesNotMatch(payloads.journal.body, /supplement/)
})

test('only pushes that can include supplements carry the scheduled instant', () => {
  for (const kind of ['supplement', 'evening']) {
    assert.deepEqual(JSON.parse(pushMessage(kind, now)), {
      kind,
      at: now,
      ...payloads[kind],
    })
  }
  for (const kind of ['rest', 'stats', 'test', 'journal']) {
    assert.deepEqual(JSON.parse(pushMessage(kind, now)), {
      kind,
      ...payloads[kind],
    })
  }
})

test('only supplements can extend a daily plan beyond the normal window', () => {
  const at = now + 90 * 86400000
  const accepts = (kind) =>
    validate({ subscription, action: 'daily', events: [{ kind, at }] }, now)
  assert.ok(accepts('supplement'))
  for (const kind of ['stats', 'journal', 'evening', 'rest'])
    assert.equal(accepts(kind), false)
  assert.equal(
    validate(
      {
        subscription,
        action: 'daily',
        events: Array(141).fill({ kind: 'supplement', at }),
      },
      now,
    ),
    false,
  )
})

test('long reminders keep the original time and revision across queue hops', async () => {
  const day = 86400000
  const task = { at: now + 65 * day, revision: 'saved', kind: 'supplement' }
  let time = now
  const queue = {
    enqueue: async (data, options) => {
      assert.deepEqual(data, task)
      time = options.scheduleTime.getTime()
    },
  }
  for (const offset of [28, 56, 65]) {
    await enqueuePush(queue, task, time)
    assert.equal(time, now + offset * day)
  }
})
