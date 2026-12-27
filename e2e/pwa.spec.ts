import { createServer } from 'node:http'
import { test, expect } from '@playwright/test'

test('the installed web app can start a workout offline', async ({
  page,
  context,
}) => {
  test.skip(!process.env.CI, 'Run against the static export with CI=1')
  await page.goto('/')
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
    'href',
    '/manifest.webmanifest',
  )
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready
  })
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)
  const cdp = await context.newCDPSession(page)
  await cdp.send('Page.enable')
  expect(
    (await cdp.send('Page.getInstallabilityErrors')).installabilityErrors,
  ).toEqual([])

  await context.setOffline(true)
  await page.reload()
  await page.getByTestId('tab-workout').click()
  await page.getByText('Select a workout...').click()
  await page.getByText('Day 1 (Lower)').click()
  await page.getByText('Start Rep Timer').click()
  await expect(page.getByText('End Set', { exact: true })).toBeVisible()
})

test('iPhone browser explains how to install before asking for push permission', async ({
  browser,
}) => {
  const page = await browser.newPage({
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 16_4 like Mac OS X) AppleWebKit/605.1.15 Version/16.4 Mobile/15E148 Safari/604.1',
  })
  await page.goto('http://localhost:8081/')
  await page.getByRole('button', { name: 'Settings' }).click()
  await expect(page.getByTestId('web-push')).toContainText('Add to Home Screen')
  await expect(page.getByTestId('toggle-web-push')).toHaveCount(0)
  await page.close()
})

for (const { kind, title, screen } of [
  { kind: 'rest', title: 'Rest complete', screen: 'workout' },
  { kind: 'supplement', title: 'Supplement reminder', screen: 'today' },
]) {
  test(`push displays a ${kind} alert and the tap opens ${screen}`, async ({
    page,
    context,
  }) => {
    test.skip(!process.env.CI, 'Run against the static export with CI=1')
    await context.grantPermissions(['notifications'])
    await page.goto('/')
    await page.waitForFunction(() => !!navigator.serviceWorker.controller)
    await expect(page.getByTestId('tab-today')).toBeVisible()
    if (screen === 'today') await page.getByTestId('tab-workout').click()
    const [worker] = context.serviceWorkers()
    // Headless Chromium has no OS notification center. Capture the browser API call.
    const alert = await worker.evaluate(`new Promise(resolve => {
    self.registration.showNotification = async (title, options) => resolve({title, ...options})
    const event = new PushEvent('push',{data: JSON.stringify({kind:'${kind}',title:'${title}'})})
    event.waitUntil = promise => promise
    self.dispatchEvent(event)
  })`)
    expect(alert).toMatchObject({
      title,
      renotify: kind === 'supplement',
      data: { screen },
    })
    await worker.evaluate(`(() => {
    const event = new Event('notificationclick')
    event.notification = {...${JSON.stringify(alert)}, close(){}}
    event.waitUntil = promise => promise.catch(() => {}) // Synthetic clicks cannot focus a window.
    self.dispatchEvent(event)
  })()`)
    await expect(page.getByTestId(`tab-${screen}`)).toHaveAttribute(
      'aria-selected',
      'true',
    )
  })
}

test('a scheduled push shows separate named alerts without duplicating the group', async ({
  page,
  context,
}) => {
  test.skip(!process.env.CI, 'Run against the static export with CI=1')
  await page.goto('/')
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)
  const [worker] = context.serviceWorkers()
  const result = await worker.evaluate(`(async () => {
    const cache = await caches.open('supplement-alerts-v1')
    await cache.put('/individual-supplements', new Response(JSON.stringify({
      key:'device',
      alerts:{
        100:{names:['A','B'],grouped:true},
        200:{names:['B'],grouped:false},
      },
    })))
    self.registration.pushManager.getSubscription = async () => ({toJSON:()=>({keys:{p256dh:'device'}})})
    async function send(at,kind) {
      const notifications = []
      self.registration.showNotification = async (title,options) => notifications.push({title,...options})
      const event = new PushEvent('push',{data: JSON.stringify({at,kind,title:'Group',body:'Open Today'})})
      let work
      event.waitUntil = promise => {work=promise}
      self.dispatchEvent(event)
      await work
      return notifications
    }
    const mixed = await send(100,'supplement')
    const single = await send(200,'supplement')
    const journal = await send(200,'evening')
    self.registration.pushManager.getSubscription = async () => null
    const expired = await send(100,'supplement')
    return {mixed,single,journal,expired}
  })()`)
  expect(result).toMatchObject({
    mixed: [
      {
        body: 'A is still due today.',
        tag: 'rep-counter-important-a',
        renotify: true,
        data: { screen: 'today' },
      },
      { body: 'B is still due today.', tag: 'rep-counter-important-b' },
      { title: 'Group', tag: 'rep-counter-supplement' },
    ],
    single: [{ body: 'B is still due today.' }],
    journal: [{ body: 'B is still due today.' }, { title: 'Journal reminder' }],
    expired: [{ title: 'Group' }],
  })
})

// Serve two releases from one origin without changing the shared export.
test('Reload only appears for a downloaded update and disappears after activation', async ({
  page,
  context,
  baseURL,
}) => {
  test.skip(!process.env.CI, 'Run against the static export with CI=1')
  let nextRelease = false
  const server = createServer(async (req, res) => {
    const path = req.url || '/'
    const response = await fetch(baseURL + path)
    res.setHeader(
      'Content-Type',
      response.headers.get('content-type') || 'application/octet-stream',
    )
    res.setHeader('Cache-Control', 'no-store')
    const bytes = Buffer.from(await response.arrayBuffer())
    res.writeHead(response.status)
    if (nextRelease && ['/', '/index.html', '/sw.js'].includes(path))
      res.end(
        bytes
          .toString()
          .replace(/rep-counter-[a-f0-9]{64}/g, 'rep-counter-next'),
      )
    else res.end(bytes)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    const address = server.address()
    if (!address || typeof address === 'string')
      throw new Error('Missing test port')
    await page.goto(`http://127.0.0.1:${address.port}/`)
    await page.waitForFunction(() => !!navigator.serviceWorker.controller)
    const reload = page.getByTestId('pwa-reload')
    await expect(page.getByTestId('today-weight')).toBeVisible()
    await expect(reload).toHaveCount(0)
    await page.getByTestId('open-settings').click()
    await expect(page.getByTestId('setting-countdown')).toBeVisible()
    await expect(reload).toHaveCount(0)
    await page.getByText('Back to Today').click()
    await expect(page.getByTestId('today-weight')).toBeVisible()
    nextRelease = true
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    await expect(reload).toBeInViewport()
    const weight = page.getByTestId('today-weight')
    await weight.fill('76')
    await expect(reload).toBeDisabled()
    await weight.fill('')
    await expect(reload).toBeEnabled()
    await page.getByTestId('open-settings').click()
    const countdown = page.getByTestId('setting-countdown')
    const original = await countdown.inputValue()
    await countdown.fill(String(Number(original) + 1))
    await expect(reload).toBeDisabled()
    await countdown.fill(original)
    await expect(reload).toBeEnabled()
    await context.setOffline(true)
    await reload.click()
    await expect(page.getByText(/Could not check for updates/)).toBeVisible()
    await context.setOffline(false)
    await page.getByText('Back to Today').click()
    await expect(weight).toBeVisible()
    await Promise.all([
      page.waitForEvent(
        'framenavigated',
        (frame) => frame === page.mainFrame(),
      ),
      reload.click(),
    ])
    await expect(page.locator('meta[name="pwa-version"]')).toHaveAttribute(
      'content',
      'rep-counter-next',
    )
    await expect(weight).toBeVisible()
    await expect(reload).toHaveCount(0)
    await page.getByTestId('open-settings').click()
    await expect(countdown).toBeVisible()
    await expect(reload).toHaveCount(0)
  } finally {
    server.close()
  }
})
