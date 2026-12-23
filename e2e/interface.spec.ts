import { expect, test } from '@playwright/test'

test.use({ viewport: { width: 360, height: 780 } })
test('compact workout keeps actions visible and returns to a paused set', async ({
  page,
}) => {
  await page.goto('/')
  await page.getByTestId('tab-workout').click()
  await page.getByText('Select a workout...').click()
  await page.getByText('Day 1 (Lower)').click()
  const log = page.getByTestId('quick-log')
  await expect(log).toBeInViewport({ ratio: 1 })
  const initial = await log.boundingBox()
  await log.click()
  await expect(page.getByTestId('undo-quick')).toBeVisible()
  expect((await log.boundingBox())?.y).toBe(initial?.y)
  await page.getByTestId('equipment-toggle').click()
  await expect(page.getByRole('button', { name: 'Gym: Default' })).toBeVisible()
  await page.getByText('Start Rep Timer').click()
  const end = page.getByRole('button', { name: 'End Set', exact: true })
  await expect(end).toBeInViewport({ ratio: 1 })
  await page.getByText('Pause', { exact: true }).click()
  await page.getByTestId('tab-journal').click()
  await expect(page.getByTestId('return-to-workout')).toContainText('Paused')
  await page.getByTestId('return-to-workout').click()
  await page.getByText('Resume', { exact: true }).click()
  await expect(end).toBeInViewport({ ratio: 1 })
  await end.click()
  await expect(page.getByTestId('weight-input')).toBeVisible()
})

test('settings protect a draft on back and tab changes', async ({ page }) => {
  await page.goto('/')
  await page.getByTestId('open-settings').click()
  const rest = page.getByTestId('setting-rest')
  const initial = await rest.inputValue()
  await rest.fill('123')
  await page.getByText('Back to Today').click()
  await page.getByText('Keep editing').click()
  await expect(rest).toHaveValue('123')
  await page.getByTestId('tab-journal').click()
  await page
    .getByRole('button', { name: 'Discard changes', exact: true })
    .click()
  await page.getByText('Add first note').click()
  await expect(page.getByText('New Note')).toBeVisible()
  await page.getByText('Cancel').click()
  await page.getByTestId('tab-today').click()
  await page.getByTestId('open-settings').click()
  await expect(rest).toHaveValue(initial)
})

test('volume labels fit the card and searching grouped history preserves editable sets', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const date = {
      seconds: Math.floor(Date.now() / 1000) - 86400,
      nanoseconds: 0,
    }
    localStorage.setItem(
      'guestHistory',
      JSON.stringify(
        ['Squat', 'Squat', 'Press'].map((name, i) => ({
          id: 'rep-' + i,
          exerciseId: name,
          exerciseName: name,
          workoutId: 'example',
          set: i + 1,
          weight: 200,
          reps: 64,
          weightUnit: name === 'Press' ? 'plates' : 'kg',
          date,
        })),
      ),
    )
  })
  await page.goto('/')
  await page.getByTestId('tab-progress').click()
  await page.getByTestId('section-progress').click()
  const chart = page.getByTestId('chart-frame').first()
  await expect(
    chart.locator('svg text').filter({ hasText: 'Now' }).first(),
  ).toBeAttached()
  await expect(chart.locator('svg circle[r="5"]')).toHaveCount(1)
  expect(
    await chart.evaluate((el) => {
      const box = el.getBoundingClientRect()
      return Array.from(el.querySelectorAll('svg text')).every((node) => {
        const label = node.getBoundingClientRect()
        return (
          !node.textContent ||
          (label.left >= box.left && label.right <= box.right)
        )
      })
    }),
  ).toBe(true)
  await page.getByTestId('section-history').click()
  await page.getByText('plates', { exact: true }).click()
  await expect(page.getByText('Press', { exact: true })).toBeVisible()
  await expect(page.getByText('Squat', { exact: true })).toHaveCount(0)
  await page.getByText('All units').click()
  await page.getByTestId('history-search').fill('sQuAt')
  await expect(page.getByText('Press', { exact: true })).toHaveCount(0)
  await page.getByText(/2 sets/).click()
  await page.getByRole('button', { name: 'Edit Squat set 1' }).click()
  await expect(page.getByText('Edit Set Log')).toBeVisible()
})
