import { equipmentLabel } from './equipment'
import type {
  WorkoutSet,
  WeightLog,
  CalorieLog,
  JournalEntry,
} from '../declarations'
import {
  getSetUnit,
  getWeekStart,
  parseLocalYMD,
  toLocalYMD,
} from './analyticsUtils'
import { getJournalDateKey } from './supplementSchedule'

export const numberLabel = (n: number) =>
  n.toLocaleString(undefined, { maximumFractionDigits: 2 })
export const dayLabel = (key: string) =>
  parseLocalYMD(key).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  })
export const movement = (s: WorkoutSet) => equipmentLabel(s)
const dayOf = (s: WorkoutSet) => toLocalYMD(s.date.toDate())
const groupKey = (s: WorkoutSet) =>
  JSON.stringify([
    s.exerciseId,
    s.variant || '',
    s.gym || '',
    s.machine || '',
    getSetUnit(s),
  ])

export function shiftDay(key: string, days: number) {
  const date = parseLocalYMD(key)
  date.setDate(date.getDate() + days)
  return toLocalYMD(date)
}

export function reportHistory(
  history: WorkoutSet[],
  local: WorkoutSet[],
  today: string,
) {
  // The local version wins while a write is awaiting a server acknowledgement.
  const entries = new Map<string, WorkoutSet>()
  for (const s of [...history, ...local]) {
    if (
      !s.date?.toDate ||
      !Number.isFinite(s.date.toDate().getTime()) ||
      dayOf(s) > today ||
      s.reps <= 0 ||
      !Number.isFinite(s.reps)
    )
      continue
    entries.set(s.id, s)
  }
  return [...entries.values()].sort(
    (a, b) => a.date.toDate().getTime() - b.date.toDate().getTime(),
  )
}

export function trainingTotals(rows: WorkoutSet[]) {
  let kg = 0,
    plates = 0,
    reps = 0
  const days = new Set<string>()
  const workouts = new Set<string>()
  const exercises = new Set<string>()
  for (const s of rows) {
    const day = dayOf(s)
    days.add(day)
    workouts.add(JSON.stringify([day, s.workoutId]))
    exercises.add(s.exerciseId)
    reps += s.reps
    if (!Number.isFinite(s.weight) || s.weight <= 0) continue
    if (getSetUnit(s) === 'plates') plates += s.weight * s.reps
    else kg += s.weight * s.reps
  }
  return {
    sets: rows.length,
    reps,
    kg,
    plates,
    days: days.size,
    workouts: workouts.size,
    exercises: exercises.size,
  }
}

// One high per movement in the selected period. A first observation is a
// baseline, and a tied load is not a new best.
export function loadHighs(rows: WorkoutSet[], before: WorkoutSet[]) {
  function peaks(sets: WorkoutSet[]) {
    const best = new Map<string, WorkoutSet>()
    for (const s of sets) {
      const k = groupKey(s)
      if (Number.isFinite(s.weight) && s.weight > (best.get(k)?.weight ?? 0))
        best.set(k, s)
    }
    return best
  }
  const prior = peaks(before)
  return [...peaks(rows)].flatMap(([key, s]) => {
    const prev = prior.get(key)
    return prev && s.weight > prev.weight
      ? [{ key, set: s, previous: prev.weight }]
      : []
  })
}

export function workoutReport(history: WorkoutSet[], id: string, day: string) {
  const rows = history.filter((s) => s.workoutId === id && dayOf(s) === day)
  const before = history.filter((s) => dayOf(s) < day)
  const earlier = before.filter((s) => s.workoutId === id)
  const previousDay = earlier.length ? dayOf(earlier[earlier.length - 1]) : null
  const previous = previousDay
    ? trainingTotals(earlier.filter((s) => dayOf(s) === previousDay))
    : null
  const first = rows[0]
  const end = rows[rows.length - 1]?.date.toDate().getTime()
  const firstLog = first?.date.toDate().getTime()
  // Guest storage may have serialized a timed set's start as plain seconds.
  const start = first?.startTime
  const ms =
    start?.toMillis?.() ?? (start?.seconds != null ? start.seconds * 1000 : 0)
  const timed = ms > 0 && ms < firstLog
  const seconds = Math.round((end - (timed ? ms : firstLog)) / 1000)
  const duration =
    seconds > 0
      ? seconds < 60
        ? seconds + 's'
        : Math.floor(seconds / 60) + 'm ' + (seconds % 60) + 's'
      : null
  return {
    rows,
    totals: trainingTotals(rows),
    previous,
    previousDay,
    highs: loadHighs(rows, before),
    duration,
    timed,
  }
}

export function weekReport(
  history: WorkoutSet[],
  today: string,
  offset: number,
  weightLogs: WeightLog[],
  calorieLogs: CalorieLog[],
  journal: JournalEntry[],
  rollover: number,
) {
  const start = shiftDay(
    toLocalYMD(getWeekStart(parseLocalYMD(today))),
    -7 * offset,
  )
  const length = offset === 0 ? parseLocalYMD(today).getDay() || 7 : 7
  function period(from: string) {
    const end = shiftDay(from, length - 1)
    const within = (day: string) => day >= from && day <= end
    const rows = history.filter((s) => within(dayOf(s)))
    const dates = Array.from({ length }, (_, i) => shiftDay(from, i))
    const weights = new Map<string, number>()
    const calories = new Map<string, number>()
    for (const w of weightLogs) {
      const day = toLocalYMD(w.date.toDate())
      if (within(day) && !weights.has(day)) weights.set(day, w.weight)
    }
    for (const c of calorieLogs) {
      const day = toLocalYMD(c.date.toDate())
      if (within(day) && !calories.has(day)) calories.set(day, c.calories)
    }
    const weighIns = dates.flatMap((d) =>
      weights.has(d) ? [weights.get(d)!] : [],
    )
    const checkIns = dates.filter(
      (d) => weights.has(d) && calories.has(d),
    ).length
    const journalDays = new Set(
      journal
        .map((j) => getJournalDateKey(j.date.toDate(), rollover))
        .filter(within),
    ).size
    const sessions = new Map<string, WorkoutSet[]>()
    for (const row of rows) {
      const key = JSON.stringify([dayOf(row), row.workoutId])
      const group = sessions.get(key) ?? []
      group.push(row)
      sessions.set(key, group)
    }
    return {
      start: from,
      end,
      length,
      checkIns,
      journalDays,
      weightDays: weights.size,
      calorieDays: calories.size,
      weightChange:
        weighIns.length >= 2
          ? weighIns[weighIns.length - 1] - weighIns[0]
          : null,
      avgCalories: calories.size
        ? Math.round(
            [...calories.values()].reduce((a, b) => a + b, 0) / calories.size,
          )
        : null,
      totals: trainingTotals(rows),
      highs: loadHighs(
        rows,
        history.filter((s) => dayOf(s) < from),
      ),
      sessions: [...sessions].reverse().map(([key, sets]) => ({
        key,
        day: dayOf(sets[0]),
        id: sets[0].workoutId,
        sets,
      })),
    }
  }
  return { current: period(start), previous: period(shiftDay(start, -7)) }
}
