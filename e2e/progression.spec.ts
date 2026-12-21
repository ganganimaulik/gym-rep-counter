import { test, expect } from '@playwright/test'
test.use({ viewport: { width: 390, height: 844 } })
test('configures the increase, then applies it without changing saved history until logged', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const exercise = { id: 'bench', name: 'Bench Press', sets: 3, reps: 10 }
    localStorage.setItem(
      'workouts',
      JSON.stringify([{ id: 'push', name: 'Push', exercises: [exercise] }]),
    )
    const history = [2, 6].flatMap((d) =>
      [1, 2, 3].map((set) => ({
        id: d + '-' + set,
        exerciseName: exercise.name,
        exerciseId: exercise.id,
        workoutId: 'push',
        set,
        weightUnit: 'kg',
        weight: 60,
        reps: 10,
        date: {
          seconds: Math.floor(Date.now() / 1000) - d * 86400,
          nanoseconds: 0,
        },
      })),
    )
    localStorage.setItem('guestHistory', JSON.stringify(history))
  })
  await page.goto('/')
  await page.getByTestId('tab-workout').click()
  await page.getByTestId('section-routines').click()
  await page.getByText('Edit', { exact: true }).first().click()
  await page.getByText('1. Bench Press').click()
  await page.getByTestId('progression-min').fill('11')
  await expect(
    page.getByRole('button', { name: 'Save', exact: true }),
  ).toBeDisabled()
  await page.getByTestId('progression-min').fill('7')
  await page.getByTestId('progression-kg').fill('1.25')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await page.getByTestId('tab-workout').click()
  await page.getByText('Select a workout...').click()
  await page.getByText('Push', { exact: true }).click()
  await expect(page.getByTestId('progression')).toContainText(
    '61.25 kg × 7 reps',
  )
  const weight = page.getByTestId('quick-weight')
  const reps = page.getByTestId('quick-reps')
  await expect(weight).toHaveValue('60')
  await expect(reps).toHaveValue('10')
  await page.getByTestId('progression-apply').click()
  await expect(weight).toHaveValue('61.25')
  await expect(reps).toHaveValue('7')
  const history = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('guestHistory')!))
  expect(await history()).toHaveLength(6)
  await reps.fill('8')
  await page.getByTestId('quick-log').click()
  await expect(page.getByTestId('undo-quick')).toBeVisible()
  await expect(page.getByTestId('progression')).toHaveCount(0)
  await expect(weight).toHaveValue('61.25')
  expect((await history())[6]).toMatchObject({ weight: 61.25, reps: 8, set: 1 })
})
