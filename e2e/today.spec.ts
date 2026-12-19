import { test, expect } from '@playwright/test'

test.use({ viewport: { width: 390, height: 844 } })

test('saves partial stats and updates one entry per day across Today and Analytics', async ({
  page,
}) => {
  await page.goto('/')
  const weight = page.getByTestId('today-weight')
  const calories = page.getByTestId('today-calories')
  const save = page.getByTestId('today-save')
  await weight.fill('70,5')
  await save.click()
  await expect(page.getByTestId('today-count')).toHaveText('1 of 2 saved')
  await page.reload()
  await expect(weight).toHaveValue('70.5')
  await calories.fill('2150')
  await save.click()
  await expect(save).toContainText('Check-in complete')
  await expect(page.getByText('1 of 7 complete')).toBeVisible()
  await weight.fill('71')
  await save.click()
  await expect(save).toContainText('Check-in complete')
  await page.getByText('Last 7 days').click()
  await page.getByText('Start Tracking').click()
  await page.getByText('Log Weight / Calories', { exact: true }).click()
  await page.getByTestId('health-calories-input').fill('2275')
  await page.getByTestId('save-health-button').click()
  await page.getByTestId('tab-today').click()
  await expect(weight).toHaveValue('71')
  await expect(calories).toHaveValue('2275')
  const counts = await page.evaluate(() =>
    ['guestWeightLogs', 'guestCalorieLogs'].map(
      (k) => JSON.parse(localStorage.getItem(k)!).length,
    ),
  )
  expect(counts).toEqual([1, 1])
  await page.getByTestId('today-workout').click()
  await expect(page.getByText('Select a workout...')).toBeVisible()
})

test('rejects invalid numbers and resets the check-in at local midnight', async ({
  page,
}) => {
  await page.clock.install({ time: new Date(2026, 6, 1, 23, 59, 35) })
  await page.goto('/')
  const weight = page.getByTestId('today-weight')
  const calories = page.getByTestId('today-calories')
  const save = page.getByTestId('today-save')
  await weight.fill('-2')
  await calories.fill('2000.5')
  await expect(save).toBeDisabled()
  await weight.fill('72')
  await expect(save).toBeDisabled()
  await calories.fill('2000')
  await save.click()
  await expect(save).toContainText('Check-in complete')
  await page.clock.fastForward(30000)
  await expect(weight).toHaveValue('')
  await expect(calories).toHaveValue('')
  await expect(page.getByTestId('today-count')).toHaveText('0 of 2 saved')
  await expect(page.getByText('1 of 7 complete')).toBeVisible()
})

test('returns to an active workout on reload and shows its progress on Today', async ({
  page,
}) => {
  await page.goto('/')
  await page.getByTestId('today-workout').click()
  await page.getByText('Select a workout...').click()
  await page.getByText('Day 1 (Lower)').click()
  await page.getByTestId('quick-log').click()
  await expect(page.getByTestId('undo-quick')).toBeVisible()
  await page.reload()
  await expect(page.getByText('Set 2 of 4')).toBeVisible()
  await page.getByTestId('tab-today').click()
  await expect(page.getByTestId('today-workout')).toContainText('1 set logged')
})

test('changing preferences converts existing measurements and goals across reloads', async ({
  page,
}) => {
  await page.goto('/')
  await page.getByTestId('today-weight').fill('80')
  await page.getByTestId('today-calories').fill('2000')
  await page.getByTestId('today-save').click()
  await expect(page.getByTestId('today-count')).toHaveText('2 of 2 saved')
  await page.getByText('Last 7 days').click()
  await page.getByText('Start Tracking').click()
  await page.getByTestId('goal-weight-input').fill('70')
  await page.getByTestId('goal-rate-input').fill('0.5')
  await page.getByTestId('preferences-expand-button').click()
  await page.getByTestId('weight-unit-picker').selectOption('lb')
  await page.getByTestId('energy-unit-picker').selectOption('kj')
  await page.getByTestId('save-preferences-button').click()
  await expect(page.getByTestId('goal-weight-input')).toHaveValue('154.323584')
  await page.reload()
  await expect(page.getByTestId('today-weight')).toHaveValue('176.37')
  await expect(page.getByTestId('today-calories')).toHaveValue('8368')
})

test('logs and removes individual doses on Today and reflects changes in Journal', async ({
  page,
}) => {
  await page.goto('/')
  await page.getByTestId('today-supplement-add').waitFor()
  await page.evaluate(() =>
    localStorage.setItem(
      'repCounterSettings',
      JSON.stringify({
        supplementSuggestions: [
          {
            name: 'Fish Oil',
            defaultDosage: '1 capsule',
            schedule: 'twice_daily',
            scheduleActivatedDate: '2020-01-01',
          },
        ],
      }),
    ),
  )
  await page.reload()
  const log = page.getByTestId('today-log-fish-oil')
  await log.click()
  await expect(log).toContainText('1/2')
  await log.click()
  await expect(page.getByText('All taken')).toBeVisible()
  const remove = page.getByTestId('today-remove-fish-oil')
  await expect(remove).toHaveCount(2)
  await remove.last().click()
  await expect(log).toContainText('1/2')
  await page.getByTestId('today-supplement-add').click()
  await page.getByTestId('today-supplement-name').fill('Creatine')
  await page.getByTestId('today-supplement-dose').fill('5g')
  await page.getByTestId('today-supplement-save').click()
  const custom = page.getByTestId('today-remove-creatine')
  await expect(custom).toBeVisible()
  await page.reload()
  await expect(custom).toBeVisible()
  await page.getByTestId('tab-journal').click()
  await expect(page.getByTestId('supplement-status-fish-oil')).toContainText(
    '1/2',
  )
  await expect(page.getByText(/Creatine/).first()).toBeVisible()
  await page.getByTestId('tab-today').click()
  await custom.click()
  await expect(custom).toHaveCount(0)
  await remove.click()
  await expect(log).toContainText('0/2')
  await page.reload()
  await expect(log).toContainText('0/2')
  await expect(custom).toHaveCount(0)
})
