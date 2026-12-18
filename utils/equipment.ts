import type { WorkoutSet } from '../declarations'
import type { Exercise } from '../hooks/useData'

// Names are stable identifiers within a profile. Tuple keys allow punctuation
// in user-entered labels without conflating different combinations.
export interface Equipment {
  gyms: string[]
  gym: string
  legacyGym?: string
  variants: Record<string, string>
  machines: Record<string, string[]>
  selected: Record<string, string>
  sharing: Record<string, boolean>
}
export const emptyEquipment: Equipment = {
  gyms: [],
  gym: '',
  variants: {},
  machines: {},
  selected: {},
  sharing: {},
}
type Movement = Pick<WorkoutSet, 'exerciseId' | 'exerciseName' | 'variant'>
export const choiceKey = (id: string, gym: string) => JSON.stringify([id, gym])
export const movementKey = (id: string, variant?: string) =>
  JSON.stringify([id, variant || ''])
export const machineKey = (id: string, gym: string, variant?: string) =>
  JSON.stringify([id, gym, variant || ''])

export function sharesLoad(e: Equipment, s: Movement) {
  const label = s.variant || s.exerciseName
  return (
    e.sharing[movementKey(s.exerciseId, s.variant)] ??
    (/\b(dumbbells?|barbells?|db|bb|bodyweight)\b/i.test(label) &&
      !/\b(smith|machine|cable)\b/i.test(label))
  )
}

export function selection(e: Equipment, exercise: Exercise, fallback?: string) {
  const saved =
    e.variants[choiceKey(exercise.id, e.gym)] ?? (!e.gym ? fallback : undefined)
  const variant =
    saved && exercise.variants?.includes(saved) ? saved : undefined
  const key = machineKey(exercise.id, e.gym, variant)
  const machine = e.selected[key]
  return {
    exerciseId: exercise.id,
    exerciseName: exercise.name,
    ...(variant ? { variant } : {}),
    gym: e.gym,
    ...(machine ? { machine } : {}),
  }
}

export function comparisonGym(
  e: Equipment,
  s: Movement & Pick<WorkoutSet, 'gym' | 'machine'>,
) {
  return !s.machine && sharesLoad(e, s) ? '' : (s.gym ?? e.legacyGym ?? '')
}

export function loadKey(
  e: Equipment,
  s: Movement & Pick<WorkoutSet, 'gym' | 'machine'>,
) {
  return JSON.stringify([
    s.exerciseId,
    s.variant || '',
    comparisonGym(e, s),
    s.machine || '',
  ])
}

export function equipmentLabel(s: WorkoutSet) {
  return [s.exerciseName, s.variant, s.gym, s.machine]
    .filter(Boolean)
    .join(' · ')
}

// Project only analytics rows. Stored sets always retain their actual location.
export function analyticsSet(e: Equipment, s: WorkoutSet): WorkoutSet {
  const gym = comparisonGym(e, s)
  if (!gym && !s.machine && !s.variant) return s
  return {
    ...s,
    exerciseId: loadKey(e, s),
    exerciseName: equipmentLabel({ ...s, gym }),
  }
}

export function preferenceKey(
  e: Equipment,
  current: ReturnType<typeof selection>,
) {
  return !current.gym &&
    !current.machine &&
    !e.variants[choiceKey(current.exerciseId, '')]
    ? current.exerciseId
    : loadKey(e, current)
}
export function locationFields(e: Equipment, id: string, variant?: string) {
  const machine = e.selected[machineKey(id, e.gym, variant)]
  return {
    ...(e.gym || e.legacyGym ? { gym: e.gym } : {}),
    ...(machine ? { machine } : {}),
  }
}
