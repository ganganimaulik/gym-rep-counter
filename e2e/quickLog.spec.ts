import { test, expect } from '@playwright/test'

test.use({ viewport: { width: 390, height: 844 } })
test('quick log repeats values, advances with rest, undoes across exercises and resumes timed sets', async ({
  page,
}) => {
  await page.goto('/')
  await page.getByTestId('tab-workout').click()
  await page.getByText('Select a workout...').click()
  await page.getByText('Day 1 (Lower)').click()
  const log = page.getByTestId('quick-log')
  const weight = page.getByTestId('quick-weight')
  const reps = page.getByTestId('quick-reps')
  await weight.fill('62.5')
  await reps.fill('9')
  await log.click()
  await expect(page.getByTestId('main-display-status')).toContainText('Rest:')
  await expect(page.getByText('Set Complete', { exact: true })).toHaveCount(0)
  await expect(weight).toHaveValue('62.5')
  await expect(reps).toHaveValue('9')
  await page.getByLabel('Increase Weight', { exact: true }).click()
  await expect(weight).toHaveValue('65')
  for (let i = 2; i <= 4; i++) {
    await expect(
      page.getByText('Set ' + i + ' of 4', { exact: true }),
    ).toBeVisible()
    await page.waitForTimeout(650)
    await log.click()
  }
  await expect(page.getByText('RDL', { exact: true })).toBeVisible()
  await expect(weight).toHaveValue('')
  await expect(page.getByTestId('main-display-status')).toContainText('Rest:')
  await page.getByTestId('undo-quick').click()
  await expect(page.getByText('Set 4 of 4')).toBeVisible()
  await expect(weight).toHaveValue('65')
  await page.getByText('Start Rep Timer').click()
  await expect(log).toHaveCount(0)
  await page.getByText('End Set', { exact: true }).click()
  await expect(page.getByText('Set Complete', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Skip Rest')).toBeVisible()
})

test('loads prior values and finishes a one-set routine without another rest', async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      'workouts',
      JSON.stringify([
        {
          id: 'routine',
          name: 'Solo',
          exercises: [{ id: 'lift', name: 'Press', sets: 1, reps: 12 }],
        },
      ]),
    )
    localStorage.setItem(
      'guestHistory',
      JSON.stringify([
        {
          id: 'previous',
          workoutId: 'routine',
          exerciseId: 'lift',
          exerciseName: 'Press',
          set: 1,
          reps: 7,
          weight: 30,
          weightUnit: 'kg',
          date: {
            seconds: Math.floor(Date.now() / 1000) - 172800,
            nanoseconds: 0,
          },
        },
      ]),
    )
  })
  await page.goto('/')
  await page.getByTestId('tab-workout').click()
  await page.getByText('Select a workout...').click()
  await page.getByText('Solo', { exact: true }).click()
  await expect(page.getByTestId('quick-weight')).toHaveValue('30')
  await expect(page.getByTestId('quick-reps')).toHaveValue('7')
  await page.getByText('Log Set & Finish').click()
  await expect(page.getByTestId('main-display-status')).toHaveText(
    'Workout Complete!',
  )
  await expect(page.getByTestId('quick-log')).toHaveCount(0)
  await page.getByTestId('undo-quick').click()
  await expect(page.getByTestId('quick-log')).toBeVisible()
  expect(
    await page.evaluate(
      () => JSON.parse(localStorage.getItem('guestHistory')!).length,
    ),
  ).toBe(1)
})
