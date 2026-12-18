import type { WeightLog, CalorieLog, TDEEConfig } from '../declarations'

export function convertWeight(
  value: number,
  from: TDEEConfig['weightUnit'],
  to: TDEEConfig['weightUnit'],
) {
  if (from === to) return value
  return Number(
    (from === 'kg' ? value / 0.45359237 : value * 0.45359237).toFixed(6),
  )
}

// Keep the original measurements so preference changes never compound rounding.
export function displayWeight(log: WeightLog, config: TDEEConfig | null) {
  const unit = config?.weightUnit ?? 'kg'
  const source = log.weightUnit ?? config?.legacyWeightUnit ?? unit
  if (source === unit && log.weightUnit === unit) return log
  const weight =
    source === unit
      ? log.weight
      : Number(convertWeight(log.weight, source, unit).toFixed(3))
  return { ...log, weight, weightUnit: unit }
}

export function displayCalories(log: CalorieLog, config: TDEEConfig | null) {
  const unit = config?.energyUnit ?? 'cal'
  const source = log.energyUnit ?? config?.legacyEnergyUnit ?? unit
  if (source === unit && log.energyUnit === unit) return log
  const calories =
    source === unit
      ? log.calories
      : Math.round(
          source === 'cal' ? log.calories * 4.184 : log.calories / 4.184,
        )
  return { ...log, calories, energyUnit: unit }
}
