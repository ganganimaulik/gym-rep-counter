import { test, expect } from '@playwright/test'

test.describe('Authenticated User State', () => {
  test.beforeEach(async ({ page }) => {
    // Navigate and inject mock user to window object instead of localStorage
    // because localStorage might be cleared or not read in time by useAuth
    await page.goto('http://localhost:8081')
    await page.waitForTimeout(3000)
    await page.evaluate(() => {
      if ((window as any).setMockUser) {
        ;(window as any).setMockUser({
          uid: 'test-user-id',
          email: 'testuser@playwright.com',
          displayName: 'Playwright Tester',
          photoURL: 'https://example.com/photo.png',
        })
      }
    })
    await page.waitForTimeout(1000)
  })

  test('should show user profile in Settings when authenticated', async ({
    page,
  }) => {
    // Navigate to settings
    await page.getByTestId('tab-today').click()
    await page.getByTestId('open-settings').click()
    await page.waitForTimeout(1000)

    // Should see the user name
    await expect(page.locator('text=Playwright Tester')).toBeVisible()
    await expect(page.locator('text=testuser@playwright.com')).toBeVisible()
  })
})

test('keeps pending writes private across offline sign-out', async ({
  page,
  context,
}) => {
  await page.goto('/')
  await page.getByTestId('tab-today').click()
  await context.setOffline(true)
  await page.evaluate(() => {
    const win = window as unknown as {
      setMockUser: (user: {
        uid: string
        displayName: string
        email: string
      }) => void
    }
    localStorage.setItem(
      'pendingOps:offline-a',
      JSON.stringify([{ kind: 'delete', coll: 'history', id: 'offline-set' }]),
    )
    win.setMockUser({
      uid: 'offline-a',
      displayName: 'First account',
      email: 'a@example.org',
    })
  })
  await page.getByTestId('open-settings').click()
  await page.getByTestId('disconnect-button').click()
  await expect(page.getByText('Sign in with Google')).toBeVisible()
  await page.evaluate(() => {
    const win = window as unknown as {
      setMockUser: (user: {
        uid: string
        displayName: string
        email: string
      }) => void
    }
    win.setMockUser({
      uid: 'offline-b',
      displayName: 'Second account',
      email: 'b@example.org',
    })
  })
  await expect(page.getByText('Second account')).toBeVisible()
  expect(
    await page.evaluate(() => localStorage.getItem('pendingOps:offline-a')),
  ).toContain('offline-set')
  expect(
    await page.evaluate(() => localStorage.getItem('pendingOps:offline-b')),
  ).toBeNull()
})
