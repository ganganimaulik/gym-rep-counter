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

  test('saves a new supplement to the journal without logging a dose', async ({
    page,
  }) => {
    await page.getByTestId('settings-manage-supplements').click()
    await page.getByTestId('manage-add-supplement').click()
    await page.getByTestId('manage-supplement-name').fill('Vitamin C')
    await page.getByTestId('manage-supplement-dosage').fill('1 tablet')
    await page.getByTestId('manage-confirm-add').click()
    await page.getByTestId('schedule-option-daily').click()
    await page.getByTestId('important-supplement-Vitamin C').click()
    await page.getByTestId('close-manage-modal').click()
    await expect(page.getByText('Unsaved changes')).toBeVisible()
    await page.getByText('Save Changes').click()
    await expect(page.getByText('Unsaved changes')).toHaveCount(0)
    await page.reload()
    await expect(page.getByTestId('today-log-vitamin-c')).toContainText('★')
    await page.getByTestId('tab-journal').click()
    await expect(page.getByTestId('supplement-status-vitamin-c')).toBeVisible()
    await expect(page.getByText('Logged supplements')).toHaveCount(0)
    await page.getByTestId('add-journal-note-button').click()
    await page.getByPlaceholder('Search or add a supplement').click()
    await page.getByTestId('manage-supplements-button').click()
    const row = page.getByTestId('manage-supplement-Vitamin C')
    await expect(row).toContainText('1 tablet')
    await expect(row).toContainText('Daily')
    await expect(row).toContainText('Important')
    await row.click()
    await page.getByTestId('important-supplement-Vitamin C').click()
    await expect(row).not.toContainText('Important')
    await page.reload()
    await expect(page.getByTestId('today-log-vitamin-c')).toBeVisible()
    await expect(page.getByTestId('today-log-vitamin-c')).not.toContainText('★')
  })

  test('can cancel a removal or discard confirmed changes', async ({
    page,
  }) => {
    const manage = page.getByTestId('settings-manage-supplements')
    const remove = page.getByTestId('remove-manage-Creatine')
    await manage.click()
    page.once('dialog', (dialog) => dialog.dismiss())
    await remove.click()
    await expect(remove).toBeVisible()
    page.once('dialog', (dialog) => dialog.accept())
    await remove.click()
    await expect(remove).toHaveCount(0)
    await page.getByTestId('close-manage-modal').click()
    await page.getByTestId('tab-today').click()
    await page.getByText('Discard changes').click()
    await page.getByTestId('open-settings').click()
    await manage.click()
    await expect(remove).toBeVisible()
  })

  test('shows four supplement times independently of stat reminders', async ({
    page,
  }) => {
    const times = page.getByTestId('supplement-reminder-times')
    await expect(times).toHaveText('10:00 AM · 1:00 PM · 4:00 PM · 7:00 PM')
    await page.getByTestId('sleep-start-minus').click()
    await page.getByTestId('sleep-end-minus').click()
    await page.getByTestId('toggle-stat-reminders').click()
    await expect(times).toHaveText('9:00 AM · 12:00 PM · 3:00 PM · 6:00 PM')
  })

  test('saves individual alert types, times and a master pause across reloads', async ({
    page,
  }) => {
    const id = (name: string) => page.getByTestId(name)
    await id('edit-supplement-reminders').click()
    await expect(id('time-dose1')).toHaveCSS('color', 'rgb(228, 228, 231)')
    await id('time-dose1').fill('06:30')
    await expect(page.getByText('In quiet hours')).toBeVisible()
    await id('time-dose1').fill('09:25')
    await id('toggle-dose3').click()
    await id('edit-stat-reminders').click()
    await id('toggle-weight-reminders').click()
    await id('time-evening').fill('20:40')
    await id('edit-journal-reminders').click()
    await id('time-journal').fill('18:45')
    await id('toggle-journal-reminders').click()
    await id('toggle-rest-reminders').click()
    await id('toggle-notifications').click()
    await page.getByText('Save Changes').click()
    await expect(page.getByText('Unsaved changes')).toHaveCount(0)
    await page.reload()
    await id('open-settings').click()
    await expect(id('toggle-supplement-reminders')).toHaveCount(0)
    await id('toggle-notifications').click()
    await expect(id('supplement-reminder-times')).toHaveText(
      '9:25 AM · 1:00 PM · 7:00 PM',
    )
    await expect(id('stat-reminders-times')).toHaveText('8:40 PM')
    await expect(id('edit-journal-reminders')).toHaveCount(0)
    await id('toggle-journal-reminders').click()
    await expect(id('journal-reminders-times')).toHaveText('6:45 PM')
    await id('toggle-supplement-reminders').click()
    await page.getByText('Save Changes').click()
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            JSON.parse(localStorage.getItem('repCounterSettings')!)
              .notifications,
        ),
      )
      .toMatchObject({
        enabled: true,
        supplements: false,
        journal: true,
        rest: false,
        weight: false,
        slots: {
          dose1: { minute: 565 },
          dose3: { enabled: false },
          evening: { minute: 1240 },
          journal: { minute: 1125 },
        },
      })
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

    await expect(page.getByTestId('edit-stat-reminders')).toHaveCount(0)
    await expect(page.getByTestId('sleep-start-text')).toBeVisible()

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

    await expect(page.getByTestId('edit-stat-reminders')).toHaveCount(0)
    await expect(page.getByTestId('sleep-start-text')).toBeVisible()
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
