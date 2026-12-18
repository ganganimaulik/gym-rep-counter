import { test, expect } from '@playwright/test'

test.describe('Settings Screen', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('http://localhost:8081')
    await page.waitForTimeout(3000)
    await page.getByTestId('tab-today').click()
    await page.getByTestId('open-settings').click()
    await page.waitForTimeout(1000)
  })

  test('should render settings screen components', async ({ page }) => {
    await expect(page.locator('text=Sync Account').first()).toBeVisible()
    await expect(page.locator('text=Sign in with Google').first()).toBeVisible()
    await expect(page.locator('text=Timer Intervals').first()).toBeVisible()
    await expect(page.locator('text=Save Changes').first()).toBeVisible()
  })

  test('should modify, save, and persist all settings configurations', async ({
    page,
  }) => {
    // Quiet-window controls are visible when stat reminders are enabled (default)
    await expect(page.locator('[data-testid="sleep-start-text"]')).toBeVisible()

    // 1. Fill all remaining inputs
    await page.locator('[data-testid="setting-announcement"]').fill('3')
    await page.locator('[data-testid="setting-max-reps"]').fill('30')
    await page.locator('[data-testid="setting-max-sets"]').fill('8')
    await page.getByTestId('setting-concentric').clear()
    await page.getByTestId('setting-concentric').pressSequentially('2.5')
    await page.locator('[data-testid="setting-eccentric"]').fill('4.5')

    // 2. Toggle off stat reminders
    await page.locator('[data-testid="toggle-stat-reminders"]').click()

    // Verify the quiet-window controls are now hidden
    await expect(
      page.locator('[data-testid="sleep-start-text"]'),
    ).not.toBeVisible()

    // 3. Save Changes
    await page.click('text=Save Changes')
    await page.waitForTimeout(1000)

    // 4. Reload page and navigate back to settings
    await page.reload()
    await page.waitForTimeout(2000)
    await page.getByTestId('tab-today').click()
    await page.getByTestId('open-settings').click()
    await page.waitForTimeout(1000)

    // 5. Verify all values are persisted correctly
    await expect(
      page.locator('[data-testid="setting-announcement"]'),
    ).toHaveValue('3')
    await expect(page.locator('[data-testid="setting-max-reps"]')).toHaveValue(
      '30',
    )
    await expect(page.locator('[data-testid="setting-max-sets"]')).toHaveValue(
      '8',
    )
    await expect(
      page.locator('[data-testid="setting-concentric"]'),
    ).toHaveValue('2.5')
    await expect(page.locator('[data-testid="setting-eccentric"]')).toHaveValue(
      '4.5',
    )

    // Verify stat reminders toggle state is persisted (controls remain hidden)
    await expect(
      page.locator('[data-testid="sleep-start-text"]'),
    ).not.toBeVisible()
  })
})

test('rejects an out-of-range rep phase before saving', async ({ page }) => {
  await page.goto('/')
  await page.getByTestId('open-settings').click()
  await page.getByTestId('setting-eccentric').fill('0.01')
  await page.getByText('Save Changes').click()
  await expect(
    page.getByText('Rep phases must be between 0.1 and 60 seconds.'),
  ).toBeVisible()
})
