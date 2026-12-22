const test = require('node:test')
const assert = require('node:assert/strict')
const { validate, payloads } = require('./push')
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
