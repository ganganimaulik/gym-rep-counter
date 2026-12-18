import { Timestamp } from 'firebase/firestore'
import { convertWeight, displayWeight, displayCalories } from '../logUnits'

const metric = {
  weightUnit: 'kg',
  energyUnit: 'cal',
  smoothingWindowWeeks: 12,
} as const
const changed = {
  ...metric,
  weightUnit: 'lb',
  energyUnit: 'kj',
  legacyWeightUnit: 'kg',
  legacyEnergyUnit: 'cal',
} as const
const entry = { id: '1', date: Timestamp.now() }

test('converts untagged measurements using the original preferences and preserves raw values', () => {
  const weight = { ...entry, weight: 80 }
  const calories = { ...entry, calories: 2000 }
  expect(displayWeight(weight, changed)).toMatchObject({
    weight: 176.37,
    weightUnit: 'lb',
  })
  expect(displayCalories(calories, changed)).toMatchObject({
    calories: 8368,
    energyUnit: 'kj',
  })
  expect(displayWeight(weight, metric).weight).toBe(80)
  expect(displayCalories(calories, metric).calories).toBe(2000)
})

test('uses the recorded unit for newer logs in either direction', () => {
  const weight = { ...entry, weight: 176.37, weightUnit: 'lb' as const }
  const calories = { ...entry, calories: 8368, energyUnit: 'kj' as const }
  expect(displayWeight(weight, changed)).toBe(weight)
  expect(displayCalories(calories, changed)).toBe(calories)
  expect(displayWeight(weight, metric).weight).toBe(80)
  expect(displayCalories(calories, metric).calories).toBe(2000)
  expect(convertWeight(convertWeight(0.5, 'kg', 'lb'), 'lb', 'kg')).toBeCloseTo(
    0.5,
    5,
  )
})
