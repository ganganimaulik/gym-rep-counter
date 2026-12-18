import type { WorkoutSet } from '../../declarations'
import { reportHistory, weekReport, workoutReport } from '../fitnessReports'

const stamp = (day: number, hour = 10) => {
  const d = new Date(2026, 11, day, hour)
  return { toDate: () => d, toMillis: () => d.getTime() } as WorkoutSet['date']
}
const lift = (
  id: string,
  day: number,
  changes: Partial<WorkoutSet> = {},
): WorkoutSet => ({
  id,
  workoutId: 'push',
  exerciseId: 'bench',
  exerciseName: 'Bench',
  date: stamp(day),
  weight: 50,
  set: 1,
  reps: 8,
  ...changes,
})
const today = '2026-12-16' // Wednesday

it('deduplicates pending writes and compares only the previous day of that routine', () => {
  const history = reportHistory(
    [
      lift('first', 5),
      lift('last', 9, { weight: 55 }),
      lift('other', 12, { exerciseId: 'other', workoutId: 'other' }),
      lift('a', 16),
      lift('b', 16, {
        set: 2,
        weight: 5,
        weightUnit: 'plates',
        date: stamp(16, 11),
      }),
      lift('future', 17),
      lift('empty', 16, { reps: 0 }),
    ],
    [lift('a', 16, { weight: 60 })],
    today,
  )
  const result = workoutReport(history, 'push', today)
  expect(result.previousDay).toBe('2026-12-09')
  expect(result.previous?.kg).toBe(440)
  expect(result.totals).toMatchObject({
    sets: 2,
    reps: 16,
    kg: 480,
    plates: 40,
    exercises: 1,
  })
  expect(result.duration).toBe('60m 0s')
  expect(result.timed).toBe(false)
  expect(result.highs.map((h) => h.previous)).toEqual([55])
})

it('distinguishes timed durations, unmeasured single sets and ties across variants', () => {
  const entries = [
    lift('a', 10),
    lift('b', 16, { startTime: stamp(16, 9) }),
    lift('c', 16, { variant: 'Wide', weight: 75 }),
  ]
  const r = workoutReport(entries, 'push', today)
  expect(r.timed).toBe(true)
  expect(r.duration).toBe('60m 0s')
  expect(r.highs).toEqual([])
  expect(workoutReport([lift('q', 16)], 'push', today).duration).toBeNull()
})

it('compares Monday to Wednesday with the same weekdays and counts each routine per day once', () => {
  const rows = [
    lift('a', 7),
    lift('skip', 10),
    lift('b', 14),
    lift('c', 14, { set: 2 }),
    lift('d', 14, { workoutId: 'pull' }),
    lift('e', 16),
  ]
  const { current, previous } = weekReport(
    rows,
    today,
    0,
    [
      { id: 'w1', weight: 72, date: stamp(14) },
      { id: 'w2', weight: 71, date: stamp(16) },
    ],
    [
      { id: 'a', calories: 2000, date: stamp(14) },
      { id: 'b', calories: 1800, date: stamp(15) },
    ],
    [
      { id: 'j', note: 'Early', date: stamp(14, 2) },
      { id: 'j2', note: 'Morning', date: stamp(14, 8) },
    ],
    7,
  )
  expect(current).toMatchObject({
    length: 3,
    start: '2026-12-14',
    end: today,
    weightChange: -1,
    avgCalories: 1900,
    checkIns: 1,
    journalDays: 1,
  })
  expect(current.totals).toMatchObject({ sets: 4, days: 2, workouts: 3 })
  expect(current.sessions).toHaveLength(3)
  expect(previous).toMatchObject({
    start: '2026-12-07',
    end: '2026-12-09',
    totals: { sets: 1 },
  })
  expect(weekReport(rows, today, 1, [], [], [], 7).current.totals.sets).toBe(2)
})

it('handles a new year and sparse data without presenting missing intake as zero', () => {
  const { current } = weekReport(
    [],
    '2027-01-01',
    0,
    [{ id: 'w', weight: 65, date: stamp(30) }],
    [],
    [],
    7,
  )
  expect(current).toMatchObject({
    start: '2026-12-28',
    length: 5,
    avgCalories: null,
    weightChange: null,
    checkIns: 0,
  })
})
