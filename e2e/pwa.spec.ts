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

test('push displays a rest alert and the tap opens Workout', async ({
  page,
  context,
}) => {
  test.skip(!process.env.CI, 'Run against the static export with CI=1')
  await context.grantPermissions(['notifications'])
  await page.goto('/')
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)
  await expect(page.getByTestId('tab-today')).toBeVisible()
  const [worker] = context.serviceWorkers()
  // Headless Chromium has no OS notification center. Capture the browser API call.
  const alert = await worker.evaluate(`new Promise(resolve => {
    self.registration.showNotification = async (title, options) => resolve({title, ...options})
    const event = new PushEvent('push',{data: JSON.stringify({kind:'rest',title:'Rest complete',body:'Time for your next set.'})})
    event.waitUntil = promise => promise
    self.dispatchEvent(event)
  })`)
  expect(alert).toMatchObject({
    title: 'Rest complete',
    data: { screen: 'workout' },
  })
  await worker.evaluate(`(() => {
    const event = new Event('notificationclick')
    event.notification = {...${JSON.stringify(alert)}, close(){}}
    event.waitUntil = promise => promise.catch(() => {}) // Synthetic clicks cannot focus a window.
    self.dispatchEvent(event)
  })()`)
  await expect(page.getByTestId('tab-workout')).toHaveAttribute(
    'aria-selected',
    'true',
  )
})

test('Reload preserves unsaved edits and retries after going offline', async ({
  page,
  context,
}) => {
  test.skip(!process.env.CI, 'Run against the static export with CI=1')
  await page.goto('/')
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)
  await page.getByRole('button', { name: 'Settings' }).click()
  const reload = page.getByTestId('pwa-reload')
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
  await Promise.all([
    page.waitForEvent('framenavigated', (frame) => frame === page.mainFrame()),
    reload.click(),
  ])
  await expect(page.getByTestId('tab-today')).toBeVisible()
})

test('Today has a Reload shortcut that protects a check-in draft', async ({
  page,
}) => {
  test.skip(!process.env.CI, 'Run against the static export with CI=1')
  await page.goto('/')
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)
  const reload = page.getByRole('button', { name: 'Reload', exact: true })
  await expect(reload).toBeInViewport()
  const weight = page.getByTestId('today-weight')
  await weight.fill('76')
  await expect(reload).toBeDisabled()
  await weight.fill('')
  await expect(reload).toBeEnabled()
  await Promise.all([
    page.waitForEvent('framenavigated', (frame) => frame === page.mainFrame()),
    reload.click(),
  ])
  await expect(reload).toBeVisible()
})
