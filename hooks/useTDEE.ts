import { useMemo } from 'react'
import type { WeightLog, CalorieLog, TDEEConfig } from '../declarations'
import {
  calculateTDEEPipeline,
  calculationWeeks,
  type WeekInput,
  type TDEEPipelineResult,
  type TDEEPipelineConfig,
  roundDisplayTDEE,
  calculateSeedTDEE,
} from '../modules/tdeeCalculator'

/** History starts on Mondays. The live calculation uses seven-day blocks ending today. */
function groupLogsByWeek(
  weightLogs: WeightLog[],
  calorieLogs: CalorieLog[],
  startDay = 1,
): WeekInput[] {
  if (weightLogs.length === 0 && calorieLogs.length === 0) return []

  // Find the earliest log date to determine start
  const allDates: Date[] = [
    ...weightLogs.map((l) => l.date.toDate()),
    ...calorieLogs.map((l) => l.date.toDate()),
  ]

  if (allDates.length === 0) return []

  const earliest = new Date(Math.min(...allDates.map((d) => d.getTime())))
  const latest = new Date(Math.max(...allDates.map((d) => d.getTime())))

  const weekStart = new Date(earliest)
  weekStart.setDate(
    weekStart.getDate() - ((weekStart.getDay() - startDay + 7) % 7),
  )
  weekStart.setHours(0, 0, 0, 0)

  // Build a map for quick lookup: dateStr -> value
  const weightMap = new Map<string, number>()
  weightLogs.forEach((log) => {
    const d = log.date.toDate()
    const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
    weightMap.set(key, log.weight)
  })

  const calorieMap = new Map<string, number>()
  calorieLogs.forEach((log) => {
    const d = log.date.toDate()
    const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
    calorieMap.set(key, log.calories)
  })

  const weeks: WeekInput[] = []
  let hasStarted = false

  while (weekStart <= latest) {
    const dailyWeights: (number | null)[] = []
    const dailyCalories: (number | null)[] = []

    for (let dayOffset = 0; dayOffset < 7; dayOffset++) {
      const date = new Date(weekStart)
      date.setDate(date.getDate() + dayOffset)
      const key = `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`

      dailyWeights.push(weightMap.get(key) ?? null)
      dailyCalories.push(calorieMap.get(key) ?? null)
    }

    const hasWeightData = dailyWeights.some((v) => v !== null)
    const hasCalorieData = dailyCalories.some((v) => v !== null)

    if (hasWeightData || hasCalorieData) {
      hasStarted = true
    }

    if (hasStarted) {
      weeks.push({
        weekStart: new Date(weekStart),
        dailyWeights,
        dailyCalories,
      })
    }

    weekStart.setDate(weekStart.getDate() + 7)
  }

  return weeks
}

export interface UseTDEEResult {
  /** Per-week TDEE data */
  weeks: TDEEPipelineResult['weeks']
  windowStart: Date
  windowEnd: Date
  loggedDays: number
  archivedWeeks: TDEEPipelineResult['weeks']
  /** Latest smoothed TDEE (raw number) */
  currentTDEE: number | null
  /** Display-ready TDEE rounded to nearest 25 */
  displayTDEE: number | null
  /** Seed TDEE before enough data (weight × multiplier) */
  seedTDEE: number
  /** Latest weight rounded to 0.5 */
  currentWeight: number | null
  /** Total weight change from starting weight */
  totalWeightChange: number | null
  /** Goal daily calories */
  goalCalories: number | null
  /** Daily deficit/surplus */
  dailyDeficit: number | null
  /** Estimated weeks to reach goal */
  weeksToGoal: number | null
  /** Estimated date to reach goal */
  goalDate: Date | null
  /** Whether we have enough data for a meaningful TDEE */
  hasEnoughData: boolean
  /** Number of weeks with TDEE data */
  weeksWithData: number
}

/**
 * Custom hook that computes adaptive TDEE from weight and calorie logs.
 * The rolling estimate and calendar history are independent.
 */
export function useTDEE(
  weightLogs: WeightLog[],
  calorieLogs: CalorieLog[],
  tdeeConfig: TDEEConfig | null,
): UseTDEEResult {
  const today = new Date().setHours(0, 0, 0, 0)
  return useMemo(() => {
    const windowEnd = new Date(today)
    const windowStart = new Date(today)
    const size = calculationWeeks(tdeeConfig?.smoothingWindowWeeks)
    windowStart.setDate(windowStart.getDate() - size * 7 + 1)
    const tomorrow = new Date(today)
    tomorrow.setDate(tomorrow.getDate() + 1)
    const inWindow = (log: WeightLog | CalorieLog) =>
      log.date.toMillis() >= windowStart.getTime() &&
      log.date.toMillis() < tomorrow.getTime()
    const inputs = groupLogsByWeek(
      weightLogs.filter(inWindow),
      calorieLogs.filter(inWindow),
      windowStart.getDay(),
    )
    const startingWeight =
      inputs.flatMap((w) => w.dailyWeights).find((w) => w !== null) ?? null
    const loggedDays = inputs.reduce(
      (sum, w) =>
        sum +
        w.dailyWeights.filter(
          (v, i) => v !== null && w.dailyCalories[i] !== null,
        ).length,
      0,
    )
    const coverage = { windowStart, windowEnd, loggedDays }

    if (!tdeeConfig) {
      const fallbackSeed = startingWeight
        ? calculateSeedTDEE(startingWeight, 'kg', 'cal')
        : 0
      return {
        ...coverage,
        weeks: [],
        archivedWeeks: [],
        currentTDEE: null,
        displayTDEE: fallbackSeed ? roundDisplayTDEE(fallbackSeed) : null,
        seedTDEE: fallbackSeed,
        currentWeight: null,
        totalWeightChange: null,
        goalCalories: null,
        dailyDeficit: null,
        weeksToGoal: null,
        goalDate: null,
        hasEnoughData: false,
        weeksWithData: 0,
      }
    }

    // Build pipeline config
    const pipelineConfig: TDEEPipelineConfig = {
      startingWeight,
      weightUnit: tdeeConfig.weightUnit,
      energyUnit: tdeeConfig.energyUnit,
      smoothingWindowWeeks: tdeeConfig.smoothingWindowWeeks,
      goalWeight: tdeeConfig.goalWeight ?? undefined,
      goalWeeklyRate: tdeeConfig.goalWeeklyRate ?? undefined,
    }

    const result = calculateTDEEPipeline(inputs, pipelineConfig)
    const weeksWithData = result.weeks.filter((w) => w.rawTDEE !== null).length

    // Preserve calendar charts and reports independently of the live lookback.
    const yearStart = new Date(today)
    yearStart.setFullYear(yearStart.getFullYear() - 1)
    const inYear = (log: WeightLog | CalorieLog) =>
      log.date.toMillis() >= yearStart.getTime() &&
      log.date.toMillis() < tomorrow.getTime()
    const history = (weights: WeightLog[], calories: CalorieLog[]) => {
      const buckets = groupLogsByWeek(weights, calories)
      return calculateTDEEPipeline(buckets, {
        ...pipelineConfig,
        startingWeight:
          buckets.flatMap((w) => w.dailyWeights).find((w) => w !== null) ??
          null,
      }).weeks
    }
    const weeks = history(weightLogs.filter(inYear), calorieLogs.filter(inYear))
    const archiveEnd = weeks[0]?.weekStart ?? yearStart
    const archivedWeeks = [...weightLogs, ...calorieLogs].some(
      (log) => log.date.toMillis() < yearStart.getTime(),
    )
      ? history(weightLogs, calorieLogs).filter(
          (w) =>
            w.weekStart < archiveEnd &&
            w.weightDayCount + w.calorieDayCount > 0,
        )
      : []

    // Need at least 2 weeks of data for meaningful TDEE
    const hasEnoughData = weeksWithData >= 2

    return {
      ...coverage,
      weeks,
      archivedWeeks,
      currentTDEE: result.currentTDEE,
      displayTDEE: result.displayTDEE,
      seedTDEE: result.seedTDEE,
      currentWeight: result.currentWeight,
      totalWeightChange: result.totalWeightChange,
      goalCalories: result.goalCalories,
      dailyDeficit: result.dailyDeficit,
      weeksToGoal: result.weeksToGoal,
      goalDate: result.goalDate,
      hasEnoughData,
      weeksWithData,
    }
  }, [weightLogs, calorieLogs, tdeeConfig, today])
}
