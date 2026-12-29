import { Platform } from 'react-native'
import {
  optedIn,
  syncPush,
  type PushEventTime,
  type IndividualAlerts,
} from './webPush'
import { auth } from './firebase'
import * as Notifications from 'expo-notifications'
import { WeightLog, CalorieLog, JournalEntry } from '../declarations'
import { Settings } from '../hooks/useData'
import {
  buildBedtimeReminderBody,
  daysSinceScheduleStart,
  type SupplementSuggestion,
  getLocalDateKey,
  getJournalDayDate,
} from './supplementSchedule'
import { reminderSchedule, restAlertsEnabled } from './reminderPreferences'
import { REST_END_NOTIFICATION_TYPE } from './restNotification'

export const DAILY_STATS_TYPE = 'daily-stats'
export const SUPPLEMENT_TYPE = 'supplement'
const REMINDER_DAYS = 10
let activeRunId = 0

interface Reminder {
  date: Date
  kind: Exclude<PushEventTime['kind'], 'rest'>
  title: string
  body: string
}

// A save can arrive while the native scheduler is still accepting a request.
async function scheduleReminder(
  { date, kind, title, body }: Reminder,
  isAborted: () => boolean,
) {
  const type =
    kind === 'stats'
      ? DAILY_STATS_TYPE
      : kind === 'evening'
        ? SUPPLEMENT_TYPE
        : kind
  try {
    const id = await Notifications.scheduleNotificationAsync({
      content: {
        title,
        body,
        data: { type },
        sound: true,
        priority: Notifications.AndroidNotificationPriority.HIGH,
      },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date },
    })
    if (isAborted()) await Notifications.cancelScheduledNotificationAsync(id)
  } catch (err) {
    console.error('Error scheduling notification', err)
  }
}

export function listenForTodayReminders(openToday: () => void) {
  const handle = (response: Notifications.NotificationResponse | null) => {
    const type = response?.notification.request.content.data?.type
    if (type === DAILY_STATS_TYPE || type === SUPPLEMENT_TYPE) {
      openToday()
      Notifications.clearLastNotificationResponse()
    }
  }
  const listener = Notifications.addNotificationResponseReceivedListener(handle)
  handle(Notifications.getLastNotificationResponse())
  return () => listener.remove()
}

/**
 * Cancel scheduled reminders. Unless muted, preserve a pending
 * rest-end alert (scheduled by the workout timer via restNotification.ts).
 * Stats and journal entries can be edited mid-rest.
 */
async function cancelReminderNotifications(runId: number, keepRest = true) {
  const scheduled = await Notifications.getAllScheduledNotificationsAsync()
  if (runId !== activeRunId) return
  await Promise.all(
    scheduled
      .filter(
        (n) => !keepRest || n.content.data?.type !== REST_END_NOTIFICATION_TYPE,
      )
      .map((n) =>
        Notifications.cancelScheduledNotificationAsync(n.identifier).catch(
          () => {},
        ),
      ),
  )
}

export async function setupReminders(
  settings: Settings,
  weightLogs: WeightLog[],
  calorieLogs: CalorieLog[],
  journalEntries: JournalEntry[],
) {
  const runId = ++activeRunId
  const isAborted = () => runId !== activeRunId

  try {
    const web = Platform.OS === 'web'
    if (web && !optedIn(auth?.currentUser?.uid)) return
    const schedule = reminderSchedule(settings)
    const { statMinutes, supplementMinutes, journalTime, end, quiet } = schedule
    const keepRest = restAlertsEnabled(settings)
    if (web && !keepRest) void syncPush('rest', [])
    if (!web) {
      if (
        !keepRest &&
        !statMinutes.size &&
        !supplementMinutes.size &&
        journalTime === null
      ) {
        await cancelReminderNotifications(runId, false)
        return
      }
      if (!(await prepareNativeReminders(runId, isAborted, keepRest))) return
    }

    const reminders: Reminder[] = []
    const now = new Date()
    if (statMinutes.size) {
      const weightDays = new Set(
        weightLogs.map((l) => getLocalDateKey(l.date.toDate())),
      )
      const calorieDays = new Set(
        calorieLogs.map((l) => getLocalDateKey(l.date.toDate())),
      )
      for (let day = 0; day < REMINDER_DAYS; day++) {
        for (const minute of statMinutes) {
          const date = new Date(now)
          date.setDate(now.getDate() + day)
          date.setHours(0, minute, 0, 0)
          if (date <= now || quiet(date.getHours() * 60 + date.getMinutes()))
            continue
          const key = getLocalDateKey(date)
          const missing = []
          if (schedule.weight && !weightDays.has(key)) missing.push('weight')
          if (
            schedule.calories &&
            schedule.evening.active &&
            minute === schedule.evening.minute &&
            !calorieDays.has(key)
          )
            missing.push('calories')
          if (missing.length)
            reminders.push({
              date,
              kind: 'stats',
              title: 'Update Stats 📊',
              body: `Log your ${missing.join(' and ')} for today.`,
            })
        }
      }
    }

    // Only ordinary supplements share the journal alert. On web one push
    // wakes the worker for the slot, regardless of how many names are due.
    const individualAlerts: IndividualAlerts = {}
    const slots = new Set(supplementMinutes)
    if (journalTime !== null) slots.add(journalTime)
    const firstDay = getJournalDayDate(now, end)
    if (quiet(now.getHours() * 60 + now.getMinutes()))
      firstDay.setDate(firstDay.getDate() + 1)
    const suggestions = supplementMinutes.size
      ? (settings.supplementSuggestions ?? [])
      : []
    const plan = new Map<number, SupplementSuggestion[]>()
    for (let day = 0; slots.size && day < REMINDER_DAYS; day++) {
      plan.set(day, suggestions)
    }
    // Include distant start dates and the next long-interval dose without
    // extending daily reminders or scanning every intervening day.
    for (const supp of suggestions) {
      const interval = supp.scheduleIntervalDays
      if (
        supp.schedule !== 'interval' ||
        !supp.scheduleStartDate ||
        !interval ||
        !Number.isSafeInteger(interval) ||
        interval < 1
      )
        continue
      const elapsed = daysSinceScheduleStart(
        supp.scheduleStartDate,
        firstDay,
        end,
      )
      if (interval < REMINDER_DAYS && -elapsed < REMINDER_DAYS) continue
      const periods = Math.max(
        0,
        Math.ceil((elapsed + REMINDER_DAYS) / interval),
      )
      const next = periods * interval - elapsed
      if (Number.isSafeInteger(next)) {
        plan.set(next, [...(plan.get(next) ?? []), supp])
      }
    }
    for (const [day, dailySuggestions] of plan) {
      const journalDay = new Date(firstDay)
      journalDay.setDate(firstDay.getDate() + day)
      if (Number.isNaN(journalDay.getTime())) continue
      const reminder = buildBedtimeReminderBody(
        dailySuggestions,
        journalEntries,
        journalDay,
        end,
      )
      if (!reminder) continue
      for (const minute of slots) {
        const supplementSlot = supplementMinutes.has(minute)
        const supplements = supplementSlot && reminder.supplementBody
        const individual = supplementSlot ? reminder.importantNames : []
        const journal =
          day < REMINDER_DAYS && minute === journalTime && reminder.journalBody
        if (!supplements && !journal && !individual.length) continue
        const date = new Date(journalDay)
        date.setHours(0, minute, 0, 0)
        if (date <= now || quiet(date.getHours() * 60 + date.getMinutes()))
          continue
        if (web && individual.length) {
          individualAlerts[date.getTime()] = {
            names: individual,
            grouped: !!supplements,
          }
        } else {
          for (const name of individual) {
            reminders.push({
              date,
              kind: 'supplement',
              title: 'Important supplement 💊',
              body: `${name} is still due today.`,
            })
          }
          if (!supplements && !journal) continue
        }
        const hasSupplements = supplements || (web && individual.length)
        reminders.push({
          date,
          kind: hasSupplements
            ? journal
              ? 'evening'
              : 'supplement'
            : 'journal',
          title: journal
            ? schedule.journal.minute < 17 * 60
              ? 'Journal Reminder 📓'
              : reminder.title
            : 'Supplement Reminder 💊',
          body: [supplements, journal].filter(Boolean).join('\n'),
        })
      }
    }

    reminders.sort((a, b) => a.date.getTime() - b.date.getTime())
    if (web) {
      // Replace the previous plan even when the user switched everything off.
      await syncPush(
        'daily',
        reminders.map(({ kind, date }) => ({ kind, at: date.getTime() })),
        individualAlerts,
      )
      return
    }
    // Leave room for an active workout's rest alert on iOS.
    const pending = Platform.OS === 'ios' ? reminders.slice(0, 63) : reminders
    for (const reminder of pending) {
      if (isAborted()) return
      await scheduleReminder(reminder, isAborted)
    }
  } catch (e) {
    console.error('Error in setupReminders:', e)
  }
}

export async function cancelAllReminders() {
  await cancelReminderNotifications(++activeRunId)
}

async function prepareNativeReminders(
  runId: number,
  isAborted: () => boolean,
  keepRest: boolean,
) {
  // Clear disabled alerts even if the OS permission has since changed.
  await cancelReminderNotifications(runId, keepRest)
  if (isAborted()) return false

  // 1. Check permissions
  const { status: existingStatus } = await Notifications.getPermissionsAsync()
  if (isAborted()) return false

  let finalStatus = existingStatus
  if (existingStatus !== 'granted') {
    const { status } = await Notifications.requestPermissionsAsync()
    if (isAborted()) return false
    finalStatus = status
  }
  if (finalStatus !== 'granted') {
    return false
  }

  // 2. Configure foreground handler. Rest-end alerts are silenced while the
  // app is foregrounded — the in-app timer and voice cue already cover it.
  Notifications.setNotificationHandler({
    handleNotification: async (notification) => {
      const isRestEnd =
        notification?.request?.content?.data?.type ===
        REST_END_NOTIFICATION_TYPE
      return {
        shouldShowAlert: !isRestEnd,
        shouldPlaySound: !isRestEnd,
        shouldSetBadge: false,
        shouldShowBanner: !isRestEnd,
        shouldShowList: !isRestEnd,
      }
    },
  })

  return true
}
