import { recommendProgression } from '../progression'
import type { WorkoutSet } from '../../declarations'
import type { Exercise } from '../../hooks/useData'

const press: Exercise = { id: 'p', name: 'Press', sets: 3, reps: 10 }
function session(
  day: number,
  reps = [10, 10, 10],
  overrides: Partial<WorkoutSet> = {},
): WorkoutSet[] {
  return reps.map(
    (count, i) =>
      ({
        id: day + '-' + i,
        workoutId: 'routine',
        exerciseId: 'p',
        exerciseName: 'Press',
        set: i + 1,
        reps: count,
        weight: 60,
        date: { toDate: () => new Date(2026, 5, day, 12) },
        ...overrides,
      }) as WorkoutSet,
  )
}
const history = [...session(10), ...session(5)]
const suggest = (
  sets: WorkoutSet[],
  exercise = press,
  earlier: WorkoutSet[] = [],
) =>
  recommendProgression(
    exercise,
    earlier.length + 1,
    'kg',
    undefined,
    '2026-06-15',
    sets,
    earlier,
  )

it('requires two distinct past days and offers the starting reps only on set one', () => {
  expect(suggest(history.slice().reverse())).toMatchObject({
    kind: 'weight',
    weight: 62.5,
    reps: 8,
  })
  expect(suggest([...session(15), ...session(16), ...session(10)])).toBeNull()
  expect(suggest(history, press, session(15, [10]))).toBeNull()
  expect(
    suggest(history, { ...press, progression: { minReps: 7, kgStep: 1.25 } }),
  ).toMatchObject({ weight: 61.25, reps: 7 })
  expect(
    suggest(history, { ...press, progression: { disabled: true } }),
  ).toBeNull()
})

it('uses one more rep on the first missed set and backs off if today changed', () => {
  const missed = session(10, [10, 7, 6])
  expect(suggest(missed)).toBeNull()
  expect(suggest(missed, press, session(15, [10]))).toMatchObject({
    kind: 'rep',
    weight: 60,
    reps: 8,
  })
  expect(suggest(missed, press, session(15, [8]))).toBeNull()
  expect(suggest(missed, press, session(15, [10], { weight: 62.5 }))).toBeNull()
  expect(suggest(missed, press, session(15, [10, 10]))).toBeNull()
})

it('isolates variants, units and exercises, including legacy kilogram entries', () => {
  const plates = { weightUnit: 'plates' as const, weight: 4, variant: 'Wide' }
  const rows = [
    ...session(10, undefined, plates),
    ...session(5, undefined, plates),
  ]
  expect(suggest(rows)).toBeNull()
  expect(
    suggest([...session(10), ...session(5, undefined, { variant: 'Wide' })]),
  ).toBeNull()
  expect(
    suggest([
      ...session(10),
      ...session(5, undefined, { exerciseId: 'other' }),
    ]),
  ).toBeNull()
  expect(
    recommendProgression(
      { ...press, progression: { plateStep: 0.5 } },
      1,
      'plates',
      'Wide',
      '2026-06-15',
      [...rows, ...history],
      [],
    ),
  ).toMatchObject({ weight: 4.5, reps: 8 })
})

it('never skips a partial day or increases after inconsistent, invalid or stale sessions', () => {
  for (const rows of [
    [...history, ...session(12, [10, 10])],
    [...history, ...session(11, [10, 10, 10], { set: 1 })],
    [...history, ...session(12, [10, 0, 10])],
    [...history, ...session(12, undefined, { weight: 0 })],
    [...history, ...session(12, undefined, { weight: 55 })],
    [...session(10), ...session(4, [10, 9, 10])],
    [...session(10), ...session(-50)],
    [...session(-50), ...session(-55)],
    history.map((s, i) => (i === 1 ? { ...s, weight: 52 } : s)),
  ])
    expect(suggest(rows)).toBeNull()
})
