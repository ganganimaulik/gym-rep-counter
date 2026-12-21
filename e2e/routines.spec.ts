import { test, expect } from '@playwright/test'

test.describe('Routines Flow', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('http://localhost:8081')
    await page.waitForTimeout(2000)
    await page.getByTestId('tab-workout').click()
    await page.getByTestId('section-routines').click()
  })

  test('should render and create routine structure', async ({ page }) => {
    await expect(page.locator('text=Create Routine').first()).toBeVisible()
    await expect(page.locator('text=Create').first()).toBeVisible()
    // Validate default routine is rendered
    await expect(page.locator('text=Day 1 (Lower)').first()).toBeVisible()
  })

  test('should display routine exercises and drag affordances', async ({
    page,
  }) => {
    // Locate the Day 1 (Lower) routine card and verify default exercises are present
    const routineCard = page
      .locator('div.rounded-2xl', { hasText: 'Day 1 (Lower)' })
      .last()
    await routineCard.getByText('Edit', { exact: true }).click()
    await expect(routineCard.locator('text=1. Leg Press')).toBeVisible()
    await expect(routineCard.locator('text=2. RDL')).toBeVisible()

    // Verify presence of drag-and-drop grip handle icons.
    // Note: react-native-gesture-handler's web implementation handles drag-and-drop
    // via complex pointer capture events that are not reliably simulated in headless browser environments.
    // Functional drag-reordering logic is fully tested in components/__tests__/WorkoutManagementModal.test.tsx.
    const gripIcons = routineCard.locator('svg')
    const count = await gripIcons.count()
    expect(count).toBeGreaterThanOrEqual(2)
  })
})

test('deleting the last routine survives reload', async ({ page }) => {
  await page.goto('/')
  await page.evaluate(() =>
    localStorage.setItem(
      'workouts',
      JSON.stringify([{ id: 'only', name: 'Only routine', exercises: [] }]),
    ),
  )
  await page.reload()
  const openRoutines = async () => {
    await page.getByTestId('tab-workout').click()
    await page.getByTestId('section-routines').click()
    await expect(
      page.getByText('Create Routine', { exact: true }),
    ).toBeVisible()
  }
  await openRoutines()
  await page.getByTestId('delete-workout-button').click()
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('workouts')))
    .toBe('[]')
  await page.reload()
  await openRoutines()
  await expect(page.getByTestId('delete-workout-button')).toHaveCount(0)
  expect(await page.evaluate(() => localStorage.getItem('workouts'))).toBe('[]')
})
