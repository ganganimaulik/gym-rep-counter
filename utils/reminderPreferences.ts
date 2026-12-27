import type { Settings } from '../hooks/useData'
import { getSupplementReminderMinutes } from './supplementSchedule'

export const supplementSlots = ['dose1', 'dose2', 'dose3', 'dose4'] as const
export type ReminderSlot =
  | (typeof supplementSlots)[number]
  | 'morning'
  | 'evening'
  | 'journal'
export type SlotPreference = {
  enabled?: boolean
  // Minutes since local midnight. Explicit null restores automatic timing
  // even when settings are merged into an existing Firestore document.
  minute?: number | null
}

export interface NotificationPreferences {
  enabled?: boolean
  supplements?: boolean
  journal?: boolean
  rest?: boolean
  weight?: boolean
  calories?: boolean
  slots?: Partial<Record<ReminderSlot, SlotPreference>>
}

export function restAlertsEnabled({ notifications }: Settings) {
  return notifications?.enabled !== false && notifications?.rest !== false
}

// The editor and both notification transports share the same clock rules.
export function reminderSchedule(settings: Settings) {
  const start = settings.statRemindersSleepStart ?? 23
  const end = settings.statRemindersSleepEnd ?? 7
  const awake = (start - end + 24) % 24 || 24
  const preferences = settings.notifications
  const automatic = getSupplementReminderMinutes(start, end)
  const quiet = (minute: number) =>
    (minute - end * 60 + 1440) % 1440 >= awake * 60

  function slot(id: ReminderSlot, fallback: number, defaultOn = true) {
    const saved = preferences?.slots?.[id]
    const custom = saved?.minute
    const minute =
      typeof custom === 'number' &&
      Number.isInteger(custom) &&
      custom >= 0 &&
      custom < 1440
        ? custom
        : fallback % 1440
    const enabled = saved?.enabled ?? defaultOn
    return {
      id,
      minute,
      enabled,
      quiet: quiet(minute),
      active: enabled && !quiet(minute),
    }
  }

  const morning = slot('morning', (end + 1) * 60, awake > 3)
  const evening = slot('evening', (end + Math.max(0, awake - 2)) * 60)
  const supplements = supplementSlots.map((id, i) => slot(id, automatic[i]))
  const journal = slot('journal', automatic[3])
  const enabled = preferences?.enabled !== false
  const stats = enabled && settings.statRemindersEnabled !== false
  const weight = stats && preferences?.weight !== false
  const calories = stats && preferences?.calories !== false

  // Match a time after midnight to the journal day that began at Quiet End.
  const journalMinute = (minute: number) =>
    minute < end * 60 ? minute + 1440 : minute
  const supplementMinutes = new Set(
    enabled && preferences?.supplements !== false
      ? supplements.filter((s) => s.active).map((s) => journalMinute(s.minute))
      : [],
  )
  const journalTime =
    enabled && preferences?.journal !== false && journal.active
      ? journalMinute(journal.minute)
      : null
  const statMinutes = new Set<number>()
  if (weight && morning.active) statMinutes.add(morning.minute)
  if ((weight || calories) && evening.active) statMinutes.add(evening.minute)

  return {
    end,
    quiet,
    morning,
    evening,
    supplements,
    journal,
    weight,
    calories,
    statMinutes,
    supplementMinutes,
    journalTime,
  }
}
