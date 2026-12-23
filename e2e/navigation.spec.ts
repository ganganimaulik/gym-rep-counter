import { test, expect } from '@playwright/test'

test.use({ viewport: { width: 360, height: 780 } })

test('four primary tabs keep nested screens accessible', async ({ page }) => {
  await page.goto('/')
  const bar = page.getByTestId('bottom-navigation')
  await expect(bar.getByRole('tab')).toHaveText([
    'Today',
    'Workout',
    'Progress',
    'Journal',
  ])
  await page.getByRole('button', { name: 'Settings' }).click()
  await expect(page.getByText('Sync Account')).toBeVisible()
  await page.getByText('Back to Today').click()
  await expect(page.getByTestId('today-save')).toBeVisible()

  const workout = page.getByTestId('tab-workout')
  await workout.click()
  await page.getByTestId('section-routines').click()
  await expect(page.getByText('Create Routine')).toBeVisible()
  await expect(workout).toHaveAttribute('aria-selected', 'true')
  await workout.click()
  await page.getByText('Select a workout...').click()
  await page.getByText('Day 1 (Lower)').click()
  await page.getByText('Start Rep Timer').click()
  await expect(page.getByText('End Set', { exact: true })).toBeVisible()

  const progress = page.getByTestId('tab-progress')
  await progress.click()
  await expect(page.getByTestId(/^section-/)).toHaveText([
    'Health',
    'Trends',
    'History',
    'Reports',
  ])
  await expect(page.getByTestId('section-health')).toHaveAttribute(
    'aria-selected',
    'true',
  )
  await page.getByTestId('section-history').click()
  await expect(page.getByText('HISTORY', { exact: true })).toBeVisible()
  await page.getByTestId('section-weekly').click()
  await expect(progress).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByText('Weekly fitness report')).toBeVisible()
  await page.getByText('Back', { exact: true }).click()
  await expect(page.getByText('HISTORY', { exact: true })).toBeVisible()
  await page.getByTestId('section-progress').click()
  await expect(page.getByText('Workout Trends')).toBeVisible()

  await page.getByTestId('tab-journal').click()
  await expect(page.getByText('JOURNAL', { exact: true })).toBeVisible()
  await workout.click()
  await expect(page.getByText('End Set', { exact: true })).toBeVisible()
})
