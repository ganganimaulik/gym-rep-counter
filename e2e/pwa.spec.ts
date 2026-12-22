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
