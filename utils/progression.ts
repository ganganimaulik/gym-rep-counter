import type { WeightUnit, WorkoutSet } from '../declarations'
import type { Exercise } from '../hooks/useData'
import { getSetUnit, parseLocalYMD } from './analyticsUtils'
import { selectLastSession, type LastSession } from './lastSession'

export const defaultMinReps = (target: number) => Math.max(1, target - 2)

export function loadStep(exercise: Exercise, unit: WeightUnit) {
  const step =
    unit === 'kg'
      ? exercise.progression?.kgStep
      : exercise.progression?.plateStep
  return step != null && Number.isFinite(step) && step > 0
    ? step
    : unit === 'kg'
      ? 2.5
      : 1
}

interface Suggestion {
  kind: 'weight' | 'rep'
  weight: number
  reps: number
  reason: string
}

// Avoid treating a return after a long break as a continuation of a streak.
function recentEnough(day: string, reference: string) {
  const days = Math.round(
    (parseLocalYMD(reference).getTime() - parseLocalYMD(day).getTime()) /
      86400000,
  )
  return days > 0 && days <= 42
}

// Check the entire set sequence. A partial day, duplicate slot or a change in
// load is not evidence for increasing a straight-set working weight.
function complete(session: LastSession, exercise: Exercise, weight: number) {
  return (
    session.sets.length === exercise.sets &&
    session.sets.every(
      (s, i) =>
        s.set === i + 1 &&
        s.weight === weight &&
        Number.isSafeInteger(s.reps) &&
        s.reps > 0,
    )
  )
}

export function recommendProgression(
  exercise: Exercise,
  set: number,
  unit: WeightUnit,
  variant: string | undefined,
  today: string,
  recent: WorkoutSet[],
  earlier: WorkoutSet[],
): Suggestion | null {
  if (
    exercise.progression?.disabled ||
    !Number.isSafeInteger(exercise.reps) ||
    exercise.reps < 1
  )
    return null
  const matches = (s: WorkoutSet) =>
    s.exerciseId === exercise.id &&
    getSetUnit(s) === unit &&
    (s.variant || undefined) === variant
  const history = recent.filter(matches)
  const latest = selectLastSession(history, today)
  if (!latest || !recentEnough(latest.dateKey, today)) return null
  const weight = latest.sets[0].weight
  if (
    !Number.isFinite(weight) ||
    weight <= 0 ||
    !complete(latest, exercise, weight)
  )
    return null
  if (
    earlier.length !== set - 1 ||
    earlier.some(
      (s) => !matches(s) || s.weight !== weight || s.reps < exercise.reps,
    )
  )
    return null

  const firstMiss = latest.sets.find((s) => s.reps < exercise.reps)
  if (firstMiss) {
    if (set !== firstMiss.set) return null
    return {
      kind: 'rep',
      weight,
      reps: firstMiss.reps + 1,
      reason: `You logged ${firstMiss.reps} reps on set ${set} last time. One more brings you to ${firstMiss.reps + 1} of ${exercise.reps}.`,
    }
  }

  if (set !== 1) return null
  const prior = selectLastSession(history, latest.dateKey)
  if (
    !prior ||
    !recentEnough(prior.dateKey, latest.dateKey) ||
    !complete(prior, exercise, weight) ||
    prior.sets.some((s) => s.reps < exercise.reps)
  )
    return null
  const min = exercise.progression?.minReps ?? defaultMinReps(exercise.reps)
  const next = Number((weight + loadStep(exercise, unit)).toFixed(3))
  if (
    !Number.isSafeInteger(min) ||
    min < 1 ||
    min > exercise.reps ||
    !Number.isFinite(next) ||
    next <= weight
  )
    return null
  return {
    kind: 'weight',
    weight: next,
    reps: min,
    reason: `You hit ${exercise.sets} × ${exercise.reps} at ${weight} ${unit} in both recent sessions.`,
  }
}
