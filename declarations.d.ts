import { Timestamp } from 'firebase/firestore'

// Unit the weight of a set was logged in. Sets saved before this existed
// have no unit field and are treated as 'kg'.
export type WeightUnit = 'kg' | 'plates'

export interface WorkoutSet {
  id: string
  workoutId: string
  exerciseId: string
  exerciseName: string
  reps: number
  weight: number
  weightUnit?: WeightUnit
  gym?: string // Empty means No gym. Only missing values inherit the legacy gym.
  machine?: string
  variant?: string // e.g. "Standing" vs "Sitting" calf raise
  set: number
  startTime?: Timestamp | null // When the set started (optional for backward compat)
  date: Timestamp // When the set ended/was completed
}

export interface WeightLog {
  weightUnit?: 'kg' | 'lb'
  id: string
  weight: number
  date: Timestamp
}

export interface CalorieLog {
  energyUnit?: 'cal' | 'kj'
  id: string
  calories: number
  date: Timestamp
}

export interface SupplementLog {
  name: string
  dosage?: string
}

export interface JournalEntry {
  id: string
  note: string
  date: Timestamp
  supplements?: SupplementLog[]
}

// Analytics Types
// Kg and plates numbers are never comparable or summable, so every analytics
// shape keeps the two units apart.
export interface PRRecord {
  exerciseId: string
  exerciseName: string
  maxWeight: number
  weightUnit: WeightUnit
  repsAtMax: number
  date: Timestamp
}

export interface StreakInfo {
  currentStreak: number // Number of consecutive qualifying weeks
  longestStreak: number
  lastWorkoutDate: Date | null
  currentWeekWorkouts: number // Days worked out this week so far
}

export interface VolumeData {
  label: string // e.g., "Week 1" or "Dec"
  startDate: Date
  endDate: Date
  kgVolume: number // weight × reps sum of kg sets (unit-less legacy sets count as kg)
  platesVolume: number // weight × reps sum of plates sets
}

export interface TrendData {
  date: Date
  avgWeight: number
  avgReps: number
  setCount: number
}

// Per-unit trend line for one exercise; an exercise logged in both units
// yields one series per unit
export interface ExerciseTrendSeries {
  weightUnit: WeightUnit
  data: TrendData[]
}

// TDEE Calculator Types (matching "TDEE variant with bf 3.06" spreadsheet)

export interface TDEEWeekData {
  weekStart: Date
  weekEnd: Date
  dailyWeights: (number | null)[]
  dailyCalories: (number | null)[]
  avgWeight: number | null
  avgCalories: number | null
  weightDelta: number | null
  rawTDEE: number | null
  smoothedTDEE: number | null
  displayTDEE: number | null
  weightDayCount: number
  calorieDayCount: number
}

export interface TDEEConfig {
  legacyWeightUnit?: 'kg' | 'lb'
  legacyEnergyUnit?: 'cal' | 'kj'
  weightUnit: 'lb' | 'kg'
  energyUnit: 'cal' | 'kj'
  smoothingWindowWeeks: number // trailing weeks, default 8
  goalWeight?: number | null
  goalWeeklyRate?: number | null // lb or kg per week
}
