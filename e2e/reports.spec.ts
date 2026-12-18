import { test, expect } from '@playwright/test'
test.use({ viewport: { width: 390, height: 844 } })
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const date = (days: number) => ({
      seconds: Math.floor(Date.now() / 1000) - days * 86400,
      nanoseconds: 0,
    })
    localStorage.setItem(
      'workouts',
      JSON.stringify([
        {
          id: 'push',
          name: 'Push day',
          exercises: [{ id: 'bench', name: 'Bench press', sets: 1, reps: 8 }],
        },
      ]),
    )
    localStorage.setItem(
      'guestHistory',
      JSON.stringify([
        {
          id: 'old',
          workoutId: 'push',
          exerciseId: 'bench',
          exerciseName: 'Bench press',
          set: 1,
          weight: 60,
          reps: 8,
          date: date(7),
        },
      ]),
    )
    localStorage.setItem(
      'guestWeightLogs',
      JSON.stringify([{ id: 'w', weight: 72, date: date(0) }]),
    )
    localStorage.setItem(
      'guestCalorieLogs',
      JSON.stringify([{ id: 'c', calories: 2150, date: date(0) }]),
    )
  })
  await page.goto('/')
  await page.getByTestId('today-workout').click()
  await page.getByText('Select a workout...').click()
  await page.getByText('Push day', { exact: true }).click()
})
test('shows saved set and comparison, adds a journal reflection, opens reports and undoes', async ({
  page,
}) => {
  await expect(page.getByTestId('quick-weight')).toHaveValue('60')
  await page.getByTestId('quick-weight').fill('65')
  await page.getByTestId('quick-log').click()
  const card = page.getByTestId('workout-summary')
  await expect(card).toContainText('520')
  await expect(card).toContainText('+40')
  await expect(card).toContainText('60 → 65 kg')
  await card.getByText('Add a rating or note').click()
  await page.getByLabel('4 out of 5').click()
  await page.getByTestId('workout-note').fill('Felt good')
  await page.getByText('Save to Journal').click()
  await expect(card).toContainText('Saved to Journal')
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await card.getByText('Copy summary').click()
  await expect(card.getByText('Copied')).toBeVisible()
  const copied = await page.evaluate(() => navigator.clipboard.readText())
  expect(copied).toContain('Bench press · 65 kg × 8')
  expect(copied).not.toContain('Felt good')
  await card.getByText('Weekly report').click()
  const training = page.getByTestId('weekly-training')
  await expect(training).toContainText('520')
  await expect(page.getByTestId('weekly-health')).toContainText('2,150 kcal')
  await training.getByText('Push day').click()
  await expect(training).toContainText('65 kg × 8')
  await page.getByLabel('Previous week').click()
  await expect(training).toContainText('480')
  await page.getByText('Back', { exact: true }).click()
  await page.getByTestId('undo-quick').click()
  await expect(card).toHaveCount(0)
  await page.getByTestId('tab-today').click()
  await page.getByTestId('open-weekly').click()
  await expect(training).toContainText('No sets logged')
  await page.getByTestId('tab-journal').click()
  await expect(page.getByText(/Felt good/).first()).toBeVisible()
})
test('timed finish includes actual reps with no extra rest step', async ({
  page,
}) => {
  await page.getByText('Start Rep Timer').click()
  await page.getByText('End Set', { exact: true }).click()
  await page.getByTestId('reps-input').fill('9')
  await page.getByTestId('weight-input').fill('55')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByTestId('workout-summary')).toContainText('55 kg × 9')
  await expect(page.getByText('Skip Rest')).toHaveCount(0)
})
