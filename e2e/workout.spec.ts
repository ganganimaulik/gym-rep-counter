import { test, expect } from '@playwright/test'

test.describe('Workout Screen Tests', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('http://localhost:8081')
    await page.waitForTimeout(3000)
    await page.getByTestId('tab-workout').click()
  })

  test('should render workout selector', async ({ page }) => {
    await expect(page.locator('text=Select a workout...').first()).toBeVisible()
  })

  test('should jump reps using RepJumper', async ({ page }) => {
    // Select workout
    await page.click('text=Select a workout...')
    await page.click('text=Day 1 (Lower)')

    // Click rep number 5 in Rep Jumper to jump reps
    await page.getByTestId('jump-toggle').click()
    const repButton = page
      .locator('[data-testid="rep-jumper-container"]')
      .locator('text=5')
      .first()
    await repButton.scrollIntoViewIfNeeded()
    await repButton.click()

    // The workout should start, and the active phase should be "Concentric"
    await expect(page.locator('text=Concentric').first()).toBeVisible()

    // The active rep display (an input containing "5") should be visible
    const repInput = page.locator('input[value="5"]').first()
    await expect(repInput).toBeVisible()
  })

  test('should jump sets using SetTracker', async ({ page }) => {
    // Select workout
    await page.click('text=Select a workout...')
    await page.click('text=Day 1 (Lower)')

    // Start workout
    await page.click('text=Start Rep Timer')

    // End Set 1 immediately
    await page.click('text=End Set')

    // Fill Modal
    await page.locator('[data-testid="reps-input"]').fill('10')
    await page.locator('[data-testid="weight-input"]').fill('80')
    await page.getByRole('button', { name: 'Save' }).click()

    // Now we should be on Rest phase or Set 2
    // Click the set tracker button "1" (which is now completed) to jump back to Set 1
    await page.locator('[data-testid="set-tracker-button-1"]').click()

    // Since we jumped back to Set 1, it triggers countdown, so the phase becomes "Get Ready"
    await expect(page.locator('text=Get Ready').first()).toBeVisible()
  })

  test('should restore active workout after page reload', async ({ page }) => {
    // Select a workout
    await page.click('text=Select a workout...')
    await page.click('text=Day 1 (Lower)')

    // Verify the workout is selected — exercise name should be visible
    await expect(page.locator('text=Leg Press').first()).toBeVisible()

    // Verify activeWorkoutSession is saved in AsyncStorage
    const sessionBefore = await page.evaluate(() => {
      return localStorage.getItem('activeWorkoutSession')
    })
    expect(sessionBefore).not.toBeNull()

    // Reload the page (simulates app restart)
    await page.reload()
    await page.waitForTimeout(3000)

    // After reload, the same workout and exercise should be restored
    await expect(page.locator('text=Leg Press').first()).toBeVisible()
  })

  test('should trigger rest timer after final set of an exercise', async ({
    page,
  }) => {
    // Select workout (Leg Press has 4 sets)
    await page.click('text=Select a workout...')
    await page.click('text=Day 1 (Lower)')

    // --- Set 1 ---
    await page.click('text=Start Rep Timer')
    await page.click('text=End Set')
    await page.locator('[data-testid="reps-input"]').fill('10')
    await page.locator('[data-testid="weight-input"]').fill('80')
    await page.getByRole('button', { name: 'Save' }).click()

    // Rest after Set 1 -> Start Set 2
    await expect(page.locator('text=Skip Rest').first()).toBeVisible()
    await page.click('text=Skip Rest')

    // --- Set 2 ---
    await expect(page.locator('text=End Set').first()).toBeVisible()
    await page.click('text=End Set')
    await page.locator('[data-testid="reps-input"]').fill('10')
    await page.locator('[data-testid="weight-input"]').fill('80')
    await page.getByRole('button', { name: 'Save' }).click()

    // Rest after Set 2 -> Start Set 3
    await expect(page.locator('text=Skip Rest').first()).toBeVisible()
    await page.click('text=Skip Rest')

    // --- Set 3 ---
    await expect(page.locator('text=End Set').first()).toBeVisible()
    await page.click('text=End Set')
    await page.locator('[data-testid="reps-input"]').fill('10')
    await page.locator('[data-testid="weight-input"]').fill('80')
    await page.getByRole('button', { name: 'Save' }).click()

    // Rest after Set 3 -> Start Set 4 (Final Set)
    await expect(page.locator('text=Skip Rest').first()).toBeVisible()
    await page.click('text=Skip Rest')

    // --- Set 4 (Final Set) ---
    await expect(page.locator('text=End Set').first()).toBeVisible()
    await page.click('text=End Set')
    await page.locator('[data-testid="reps-input"]').fill('10')
    await page.locator('[data-testid="weight-input"]').fill('80')
    await page.getByRole('button', { name: 'Save' }).click()

    // After saving details for Set 4 (final set), rest timer for final set MUST run!
    await expect(page.locator('text=Rest').first()).toBeVisible()
    await expect(page.locator('text=Skip Rest').first()).toBeVisible()

    // Skipping rest after final set completes Leg Press and advances to RDL
    await page.click('text=Skip Rest')
    await page.evaluate(() => window.scrollTo(0, 0))
    await expect(page.locator('text=RDL').first()).toBeVisible()
  })

  test('should count the rest timer down on screen', async ({ page }) => {
    await page.click('text=Select a workout...')
    await page.click('text=Day 1 (Lower)')

    await page.click('text=Start Rep Timer')
    await page.click('text=End Set')

    // Rest starts as soon as the set ends, behind the "Set Complete" modal.
    const status = page.locator('[data-testid="main-display-status"]')
    await expect(status).toHaveText(/^Rest: \d+s$/)
    const first = Number((await status.textContent())!.match(/\d+/)![0])

    // The displayed number has to actually drop — it used to sit frozen at the
    // value it was mounted with, because the animated `text` prop never
    // reaches a multi-line TextInput (a <textarea>) on web.
    await expect(status).not.toHaveText(`Rest: ${first}s`, { timeout: 4000 })
    const later = Number((await status.textContent())!.match(/\d+/)![0])
    expect(later).toBeLessThan(first)
  })
})

test('two pauses preserve the countdown duration', async ({ page }) => {
  const start = new Date('2026-06-10T12:00:00Z')
  await page.clock.install({ time: start })
  await page.addInitScript(() =>
    localStorage.setItem(
      'repCounterSettings',
      JSON.stringify({ countdownSeconds: 3, concentricSeconds: 3 }),
    ),
  )
  await page.goto('/')
  await page.getByTestId('tab-workout').click()
  await page.getByText('Select a workout...').click()
  await page.getByText('Day 1 (Lower)').click()
  await page.clock.pauseAt(new Date(start.getTime() + 60000))
  const press = (label: string) =>
    page.getByText(label, { exact: true }).dispatchEvent('click')
  await press('Start Rep Timer')
  for (let i = 0; i < 2; i++) {
    await page.clock.runFor(1000)
    await press('Pause')
    await page.clock.runFor(2000)
    await press('Resume')
  }
  await page.clock.runFor(1010)
  await expect(
    page.getByText('Concentric', { exact: true }).first(),
  ).toBeVisible()
})
