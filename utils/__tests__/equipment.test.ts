import {
  emptyEquipment,
  selection,
  machineKey,
  choiceKey,
  loadKey,
  movementKey,
  analyticsSet,
  locationFields,
} from '../equipment'
import { calculatePRs } from '../analyticsUtils'
import type { WorkoutSet } from '../../declarations'

const exercise = {
  id: 'press',
  name: 'Chest press',
  sets: 3,
  reps: 10,
  variants: ['Dumbbell press', 'Machine press'],
}
const e = {
  ...emptyEquipment,
  gyms: ['East', 'West'],
  gym: 'East',
  variants: {
    [choiceKey('press', 'East')]: 'Machine press',
    [choiceKey('press', 'West')]: 'Dumbbell press',
  },
  selected: { [machineKey('press', 'East', 'Machine press')]: 'Blue' },
}
it('remembers the variation per gym and the machine per variation', () => {
  expect(selection(e, exercise)).toMatchObject({
    variant: 'Machine press',
    machine: 'Blue',
  })
  expect(selection({ ...e, gym: 'West' }, exercise)).toMatchObject({
    variant: 'Dumbbell press',
  })
  expect(locationFields(e, 'press', 'Dumbbell press')).toEqual({ gym: 'East' })
  expect(locationFields(e, 'press', 'Machine press')).toEqual({
    gym: 'East',
    machine: 'Blue',
  })
})
it('separates machines even when a variation is shared', () => {
  const s = selection(e, exercise)
  const shared = { ...e, sharing: { [movementKey('press', s.variant)]: true } }
  expect(loadKey(shared, s)).not.toEqual(loadKey(shared, { ...s, gym: 'West' }))
  expect(loadKey(e, s)).not.toEqual(loadKey(e, { ...s, machine: 'Red' }))
})
it('assigns only untagged history without rewriting logged locations', () => {
  const s = { exerciseId: 'press', exerciseName: 'Chest press' }
  const assigned = { ...e, legacyGym: 'East' }
  expect(loadKey(assigned, s)).toEqual(loadKey(e, { ...s, gym: 'East' }))
  expect(loadKey(assigned, { ...s, gym: '' })).not.toEqual(loadKey(assigned, s))
  expect(loadKey(assigned, { ...s, gym: 'West' })).not.toEqual(
    loadKey(assigned, s),
  )
})
it('combines free weight records across gyms unless opted out', () => {
  const sets = ['East', 'West'].flatMap((gym) =>
    exercise.variants.map(
      (variant) =>
        ({
          gym,
          variant,
          exerciseId: 'press',
          exerciseName: 'Chest press',
          weight: 30,
          reps: 10,
          date: { toDate: () => new Date() },
        }) as WorkoutSet,
    ),
  )
  expect(calculatePRs(sets.map((s) => analyticsSet(e, s)))).toHaveLength(3)
  const separate = {
    ...e,
    sharing: { [movementKey('press', 'Dumbbell press')]: false },
  }
  expect(calculatePRs(sets.map((s) => analyticsSet(separate, s)))).toHaveLength(
    4,
  )
})

it('inherits equipment from the exercise for posture variants but respects equipment variants and overrides', () => {
  const curl = {
    exerciseId: 'curl',
    exerciseName: 'Dumbbell Curl',
    variant: 'Standing',
  }
  const sameAcrossGyms = (set: typeof curl, equipment = e) =>
    loadKey(equipment, { ...set, gym: 'East' }) ===
    loadKey(equipment, { ...set, gym: 'West' })
  expect(sameAcrossGyms(curl)).toBe(true)
  expect(sameAcrossGyms({ ...curl, variant: 'Cable' })).toBe(false)
  expect(
    sameAcrossGyms({
      ...curl,
      exerciseName: 'Machine Curl',
      variant: 'Dumbbell',
    }),
  ).toBe(true)
  expect(
    sameAcrossGyms(curl, {
      ...e,
      sharing: { [movementKey('curl', 'Standing')]: false },
    }),
  ).toBe(false)
})

it('keeps new No gym sets out of subsequent legacy assignments', () => {
  const logged = {
    exerciseId: 'press',
    exerciseName: 'Chest press',
    ...locationFields(emptyEquipment, 'press'),
  }
  expect(logged.gym).toBe('')
  expect(loadKey({ ...e, legacyGym: 'West' }, logged)).toEqual(
    loadKey(e, logged),
  )
})
