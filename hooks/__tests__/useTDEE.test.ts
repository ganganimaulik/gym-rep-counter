import { renderHook } from '@testing-library/react-native'
import { useTDEE } from '../useTDEE'
import type { WeightLog, CalorieLog, TDEEConfig } from '../../declarations'
import { Timestamp } from 'firebase/firestore'
import {
  calculateSeedTDEE,
  roundDisplayTDEE,
} from '../../modules/tdeeCalculator'

const createTimestamp = (date: Date): Timestamp =>
  ({
    toDate: () => date,
    toMillis: () => date.getTime(),
  }) as unknown as Timestamp

const createWeightLog = (weight: number, dateStr: string): WeightLog => ({
  id: Math.random().toString(),
  weight,
  date: createTimestamp(
    new Date(dateStr.length === 10 ? dateStr + 'T12:00:00' : dateStr),
  ),
})

const createCalorieLog = (calories: number, dateStr: string): CalorieLog => ({
  id: Math.random().toString(),
  calories,
  date: createTimestamp(
    new Date(dateStr.length === 10 ? dateStr + 'T12:00:00' : dateStr),
  ),
})

const baseConfig: TDEEConfig = {
  weightUnit: 'kg',
  energyUnit: 'cal',
  smoothingWindowWeeks: 12,
}

describe('useTDEE Hook', () => {
  it('Empty arrays → graceful empty result', () => {
    const { result } = renderHook(() => useTDEE([], [], baseConfig))

    expect(result.current.hasEnoughData).toBe(false)
    expect(result.current.weeks).toEqual([])
    expect(result.current.currentTDEE).toBeNull()
  })

  it('No config + no weight logs → returns all zeros/nulls', () => {
    const { result } = renderHook(() => useTDEE([], [], null))

    expect(result.current.displayTDEE).toBeNull()
    expect(result.current.seedTDEE).toBe(0)
    expect(result.current.currentWeight).toBeNull()
    expect(result.current.hasEnoughData).toBe(false)
  })

  it('No config → returns fallback with seedTDEE based on earliest in-window weight log', () => {
    // startingWeight = earliest log inside the selected window; logs arrive
    // newest-first, so the hook reads the last element of the filtered array
    const daysAgo = (n: number) =>
      new Date(Date.now() - n * 24 * 60 * 60 * 1000).toISOString()
    const logs = [
      createWeightLog(80, daysAgo(1)),
      createWeightLog(82, daysAgo(2)), // earliest in-window log
    ]
    const { result } = renderHook(() => useTDEE(logs, [], null))

    const expectedSeed = calculateSeedTDEE(82, 'kg', 'cal')
    expect(result.current.seedTDEE).toBe(expectedSeed)
    expect(result.current.displayTDEE).toBe(roundDisplayTDEE(expectedSeed))
    expect(result.current.hasEnoughData).toBe(false)
  })

  it('Weight log older than 1 year is not used as starting weight', () => {
    const daysAgo = (n: number) =>
      new Date(Date.now() - n * 24 * 60 * 60 * 1000).toISOString()
    const logs = [
      createWeightLog(80, daysAgo(1)),
      createWeightLog(95, daysAgo(400)), // stale log outside the processing window
    ]
    const { result } = renderHook(() => useTDEE(logs, [], null))

    const expectedSeed = calculateSeedTDEE(80, 'kg', 'cal')
    expect(result.current.seedTDEE).toBe(expectedSeed)
  })

  it('With config but no logs → returns seed TDEE, hasEnoughData = false', () => {
    const { result } = renderHook(() => useTDEE([], [], baseConfig))

    expect(result.current.hasEnoughData).toBe(false)
    expect(result.current.seedTDEE).toBe(0)
    // When no logs exist, pipeline returns 0 or null depending on startingWeight.
    // calculateTDEEPipeline logic determines displayTDEE. Let's just expect it to be 0 or null.
    // If we inspect tdeeCalculator, without startingWeight seedTDEE is 0, so displayTDEE is likely 0.
    expect(result.current.displayTDEE).toBe(0)
    expect(result.current.weeksWithData).toBe(0)
  })

  describe('May calendar fixtures', () => {
    beforeEach(() => {
      jest.useFakeTimers({ now: new Date(2026, 4, 24, 12) })
    })
    afterEach(() => {
      jest.useRealTimers()
    })
    it('Single week of data → hasEnoughData = false (needs ≥2 weeks)', () => {
      const weights = [
        createWeightLog(80, '2026-05-04'), // Monday
        createWeightLog(80, '2026-05-05'),
      ]
      const calories = [
        createCalorieLog(2500, '2026-05-04'),
        createCalorieLog(2500, '2026-05-05'),
      ]

      const { result } = renderHook(() =>
        useTDEE(weights, calories, baseConfig),
      )

      // Just 1 week, can't calculate TDEE delta accurately, but we do get a seed TDEE
      expect(result.current.hasEnoughData).toBe(false)
      expect(result.current.weeksWithData).toBe(1)
    })

    it('Two+ weeks of data → hasEnoughData = true, calculated TDEE', () => {
      const weights = [
        // Week 1
        createWeightLog(80, '2026-05-04'), // Monday
        createWeightLog(80, '2026-05-06'),
        // Week 2
        createWeightLog(79.5, '2026-05-11'), // Next Monday
        createWeightLog(79.5, '2026-05-13'),
      ]
      const calories = [
        // Week 1
        createCalorieLog(2500, '2026-05-04'),
        createCalorieLog(2500, '2026-05-05'),
        createCalorieLog(2500, '2026-05-06'),
        createCalorieLog(2500, '2026-05-07'),
        createCalorieLog(2500, '2026-05-08'),
        createCalorieLog(2500, '2026-05-09'),
        createCalorieLog(2500, '2026-05-10'),
        // Week 2
        createCalorieLog(2500, '2026-05-11'),
        createCalorieLog(2500, '2026-05-12'),
        createCalorieLog(2500, '2026-05-13'),
        createCalorieLog(2500, '2026-05-14'),
        createCalorieLog(2500, '2026-05-15'),
        createCalorieLog(2500, '2026-05-16'),
        createCalorieLog(2500, '2026-05-17'),
      ]

      const { result } = renderHook(() =>
        useTDEE(weights, calories, baseConfig),
      )

      expect(result.current.hasEnoughData).toBe(true)
      expect(result.current.weeksWithData).toBeGreaterThanOrEqual(1) // Actually week 2 will have TDEE
      // TDEE should be calculated
      expect(result.current.displayTDEE).not.toBeNull()
    })

    it('Weekly grouping — logs spanning Mon–Sun boundary', () => {
      // 2026-05-04 is Monday, 2026-05-10 is Sunday
      const weights = [
        createWeightLog(80, '2026-05-10'), // Sunday (end of week 1)
        createWeightLog(79, '2026-05-11'), // Monday (start of week 2)
        createWeightLog(78, '2026-05-18'), // Monday (start of week 3)
      ]
      const calories = [
        createCalorieLog(2000, '2026-05-10'),
        createCalorieLog(2000, '2026-05-11'),
        createCalorieLog(2000, '2026-05-18'),
      ]

      const { result } = renderHook(() =>
        useTDEE(weights, calories, baseConfig),
      )

      // Should create 3 distinct weeks because of the boundaries
      expect(result.current.weeks).toHaveLength(3)
    })

    it('Weekly grouping — sparse data (gaps in weight or calorie logs)', () => {
      // Gap week in the middle
      const weights = [
        createWeightLog(80, '2026-05-04'), // Week 1
        createWeightLog(79, '2026-05-18'), // Week 3
      ]
      const calories = [
        createCalorieLog(2000, '2026-05-04'),
        createCalorieLog(2000, '2026-05-18'),
      ]

      const { result } = renderHook(() =>
        useTDEE(weights, calories, baseConfig),
      )

      // Week 1, Week 2 (empty), Week 3 should be created
      expect(result.current.weeks).toHaveLength(3)
      expect(result.current.weeks[1].weightDayCount).toBe(0)
      expect(result.current.weeks[1].calorieDayCount).toBe(0)
    })

    it('Goal projection fields populated when goalWeight + goalWeeklyRate are set', () => {
      const config: TDEEConfig = {
        ...baseConfig,
        goalWeight: 75,
        goalWeeklyRate: 0.5,
      }

      const weights = [
        createWeightLog(80, '2026-05-04'),
        createWeightLog(79, '2026-05-11'),
      ]
      const calories = [
        createCalorieLog(2000, '2026-05-04'),
        createCalorieLog(2000, '2026-05-05'),
        createCalorieLog(2000, '2026-05-06'),
        createCalorieLog(2000, '2026-05-07'),
        createCalorieLog(2000, '2026-05-08'),
        createCalorieLog(2000, '2026-05-09'),
        createCalorieLog(2000, '2026-05-10'),
        createCalorieLog(2000, '2026-05-11'),
      ]

      const { result } = renderHook(() => useTDEE(weights, calories, config))

      // currentWeight should be ~79. goalWeight is 75. diff is 4kg. rate is 0.5kg/week -> ~8 weeks
      expect(result.current.goalCalories).not.toBeNull()
      expect(result.current.dailyDeficit).not.toBeNull()
      expect(result.current.weeksToGoal).not.toBeNull()
      expect(result.current.goalDate).not.toBeNull()
    })

    it('Memoization — same inputs produce referentially stable result', () => {
      const weights = [createWeightLog(80, '2026-05-04')]
      const calories = [createCalorieLog(2500, '2026-05-04')]

      const { result, rerender } = renderHook(
        (props: {
          weights: typeof weights
          calories: typeof calories
          config: typeof baseConfig
        }) => useTDEE(props.weights, props.calories, props.config),
        {
          initialProps: {
            weights,
            calories,
            config: baseConfig,
          },
        },
      )

      const initialResult = result.current

      // Re-render with exact same arrays and config object references
      rerender({ weights, calories, config: baseConfig })

      expect(result.current).toBe(initialResult)
    })
  })

  describe('strict rolling calculation window', () => {
    beforeEach(() => {
      jest.useFakeTimers({ now: new Date(2026, 11, 18, 10) })
    })
    afterEach(() => {
      jest.useRealTimers()
    })
    const day = (ago: number) => new Date(2026, 11, 18 - ago).toISOString()
    const config = { ...baseConfig, goalWeight: 70, goalWeeklyRate: 0.5 }
    it.each([4, 6, 8, 12, 16, 24])(
      'ignores edits and deletions before the %i-week boundary, even with gaps',
      (size) => {
        const firstExcluded = size * 7
        const snapshot = (extra: number[]) => {
          const days = [0, 3, 8, firstExcluded - 3]
          const weights = [
            ...days.map((n) => createWeightLog(75 + n / 100, day(n))),
            ...extra.map((n) => createWeightLog(120, day(n))),
          ]
          const calories = [
            ...days.map((n) => createCalorieLog(2200, day(n))),
            ...extra.map((n) => createCalorieLog(5000, day(n))),
          ]
          const { result } = renderHook(() =>
            useTDEE(weights, calories, {
              ...config,
              smoothingWindowWeeks: size,
            }),
          )
          const { weeks, archivedWeeks, ...live } = result.current
          expect(weeks.length).toBeGreaterThan(0)
          expect(archivedWeeks).toEqual([])
          expect(live.goalCalories).not.toBeNull()
          expect(live.windowStart).toEqual(new Date(day(firstExcluded - 1)))
          expect(live.loggedDays).toBe(4)
          return live
        }
        const clean = snapshot([])
        expect(snapshot([firstExcluded, firstExcluded + 1, 207])).toEqual(clean)
        expect(snapshot([firstExcluded + 5, 200, -1])).toEqual(clean)
      },
    )

    it('includes midnight on day 56 and recalculates when switching windows without shortening history', () => {
      const weights = [6, 13, 55, 56].map((n) => createWeightLog(75, day(n)))
      const calories = [6, 13, 55, 56].map((n) =>
        createCalorieLog(n < 55 ? 2100 : 3000, day(n)),
      )
      const { result, rerender } = renderHook(
        (size: number) =>
          useTDEE(weights, calories, { ...config, smoothingWindowWeeks: size }),
        { initialProps: 8 },
      )
      expect(result.current.loggedDays).toBe(3)
      expect(result.current.currentTDEE).toBe(2400)
      const count = result.current.weeks.length
      const goal = result.current.goalCalories
      rerender(4)
      expect(result.current.loggedDays).toBe(2)
      expect(result.current.currentTDEE).toBe(2100)
      expect(result.current.goalCalories).not.toBe(goal)
      expect(result.current.weeks).toHaveLength(count)
    })

    it('does not revive stale estimates or a seed if all logs have expired', () => {
      const { result } = renderHook(() =>
        useTDEE(
          [createWeightLog(75, day(56))],
          [createCalorieLog(2500, day(56))],
          { ...config, smoothingWindowWeeks: 8 },
        ),
      )
      expect(result.current.currentTDEE).toBeNull()
      expect(result.current.currentWeight).toBeNull()
      expect(result.current.seedTDEE).toBe(0)
      expect(result.current.goalCalories).toBeNull()
      expect(result.current.hasEnoughData).toBe(false)
    })
  })

  it('Filters data to most recent year for performance', () => {
    const now = new Date()

    const twoYearsAgo = new Date(now)
    twoYearsAgo.setFullYear(now.getFullYear() - 2)

    const halfYearAgo = new Date(now)
    halfYearAgo.setMonth(now.getMonth() - 6)

    const weights = [
      createWeightLog(85, twoYearsAgo.toISOString()), // Should be filtered out
      createWeightLog(80, halfYearAgo.toISOString()), // Should be kept
    ]
    const calories = [
      createCalorieLog(2500, twoYearsAgo.toISOString()),
      createCalorieLog(2000, halfYearAgo.toISOString()),
    ]

    const { result } = renderHook(() => useTDEE(weights, calories, baseConfig))

    // If twoYearsAgo was included, we'd have over 52 weeks. Since it's filtered, we should have around 26 weeks.
    expect(result.current.weeks.length).toBeLessThan(52)
  })

  describe('archivedWeeks', () => {
    const daysAgo = (n: number) =>
      new Date(Date.now() - n * 24 * 60 * 60 * 1000).toISOString()

    const recentWeights = [
      createWeightLog(80, daysAgo(3)),
      createWeightLog(81, daysAgo(10)),
      createWeightLog(82, daysAgo(17)),
    ]
    const recentCalories = [
      createCalorieLog(2200, daysAgo(3)),
      createCalorieLog(2300, daysAgo(10)),
      createCalorieLog(2400, daysAgo(17)),
    ]

    it('is empty when every log is inside the one-year window', () => {
      const { result } = renderHook(() =>
        useTDEE(recentWeights, recentCalories, baseConfig),
      )
      expect(result.current.archivedWeeks).toEqual([])
    })

    it('surfaces older weeks without touching the windowed result', () => {
      const olderWeights = [
        ...recentWeights,
        createWeightLog(90, daysAgo(400)),
        createWeightLog(91, daysAgo(407)),
      ]
      const olderCalories = [
        ...recentCalories,
        createCalorieLog(2800, daysAgo(400)),
        createCalorieLog(2900, daysAgo(407)),
      ]

      const { result: windowed } = renderHook(() =>
        useTDEE(recentWeights, recentCalories, baseConfig),
      )
      const { result: full } = renderHook(() =>
        useTDEE(olderWeights, olderCalories, baseConfig),
      )

      // Headline numbers and in-window weeks are identical with or without
      // the stale logs.
      expect(full.current.weeks).toEqual(windowed.current.weeks)
      expect(full.current.displayTDEE).toBe(windowed.current.displayTDEE)
      expect(full.current.currentWeight).toBe(windowed.current.currentWeight)
      expect(full.current.totalWeightChange).toBe(
        windowed.current.totalWeightChange,
      )

      const archived = full.current.archivedWeeks
      expect(archived.length).toBeGreaterThan(0)
      const windowStart = full.current.weeks[0].weekStart.getTime()
      archived.forEach((w) =>
        expect(w.weekStart.getTime()).toBeLessThan(windowStart),
      )
      // Only the two logged weeks (~400 days ago) — not the interpolated
      // stretch between them and the window.
      expect(archived).toHaveLength(2)
      archived.forEach((w) => {
        expect(w.avgWeight).not.toBeNull()
        expect(w.avgCalories).not.toBeNull()
      })
    })
  })
})
