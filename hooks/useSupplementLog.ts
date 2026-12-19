import { useCallback, useMemo } from 'react'
import type { User } from 'firebase/auth'
import type { SupplementLog } from '../declarations'
import {
  getJournalDateKey,
  journalDayKeyToDate,
  getSupplementsDueToday,
  getUntakenSupplements,
} from '../utils/supplementSchedule'
import type { DataHook } from './useData'

export function useSupplementLog(
  dataHook: DataHook,
  user: User | null,
  rollover: number,
) {
  const { journalEntries, addJournalEntry, updateJournalEntry } = dataHook
  const day = getJournalDateKey(new Date(), rollover)
  const suggestions = dataHook.settings.supplementSuggestions
  const { now, entries, due, left } = useMemo(() => {
    const now = journalDayKeyToDate(day, rollover)
    const entries = journalEntries.filter(
      (entry) =>
        typeof entry.date?.toDate === 'function' &&
        getJournalDateKey(entry.date.toDate(), rollover) === day,
    )
    const due = getSupplementsDueToday(
      suggestions ?? [],
      now,
      journalEntries,
      rollover,
    )
    const left = getUntakenSupplements(due, entries, now, rollover)
    return { now, entries, due, left }
  }, [day, rollover, journalEntries, suggestions])

  async function logDose(dose: SupplementLog) {
    const date = new Date()
    if (getJournalDateKey(date, rollover) !== day) return
    const entry = entries[0]
    if (!entry) return addJournalEntry('Logged supplements', date, user, [dose])
    return updateJournalEntry(entry.id, entry.note, entry.date.toDate(), user, [
      ...(entry.supplements ?? []),
      dose,
    ])
  }

  const updatePopularSupplements = useCallback(
    async (supplementsToSync: SupplementLog[]) => {
      if (!supplementsToSync || supplementsToSync.length === 0) return

      const currentSuggestions = dataHook.settings.supplementSuggestions || []
      const updatedSuggestions = [...currentSuggestions]
      let hasChanges = false

      supplementsToSync.forEach((supp) => {
        const name = supp.name.trim()
        if (!name) return
        const dosage = supp.dosage ? supp.dosage.trim() : ''

        const existingIndex = updatedSuggestions.findIndex(
          (s) => s.name.toLowerCase() === name.toLowerCase(),
        )

        if (existingIndex === -1) {
          updatedSuggestions.push({ name, defaultDosage: dosage })
          hasChanges = true
        } else if (updatedSuggestions[existingIndex].defaultDosage !== dosage) {
          updatedSuggestions[existingIndex] = {
            ...updatedSuggestions[existingIndex],
            defaultDosage: dosage,
          }
          hasChanges = true
        }
      })

      if (hasChanges) {
        await dataHook.saveSettings(
          {
            ...dataHook.settings,
            supplementSuggestions: updatedSuggestions,
          },
          user,
        )
      }
    },
    [dataHook.settings, dataHook.saveSettings, user],
  )

  return { now, entries, due, left, logDose, updatePopularSupplements }
}
