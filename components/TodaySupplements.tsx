import React, { useRef, useState } from 'react'
import { Text, TextInput, TouchableOpacity, View } from 'react-native'
import { styled } from 'nativewind'
import { Check, Pill } from 'lucide-react-native'
import type { User } from 'firebase/auth'
import type { DataHook } from '../hooks/useData'
import type { SupplementLog } from '../declarations'
import { useSupplementLog } from '../hooks/useSupplementLog'
import { getSupplementIntakeCountOnDate } from '../utils/supplementSchedule'

const Box = styled(View)
const Label = styled(Text)
const Button = styled(TouchableOpacity)
const Input = styled(TextInput)

export default function TodaySupplements({
  data,
  user,
  ready,
}: {
  data: DataHook
  user: User | null
  ready: boolean
}) {
  const { settings, journalEntries } = data
  const rollover = settings.statRemindersSleepEnd ?? 7
  const { now, entries, due, left, logDose, updatePopularSupplements } =
    useSupplementLog(data, user, rollover)
  const suggestions = settings.supplementSuggestions ?? []
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState('')
  const [dosage, setDosage] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(false)
  const lock = useRef(false)
  const disabled = !ready || saving

  async function save(action: () => Promise<void>) {
    if (disabled || lock.current) return
    lock.current = true
    setSaving(true)
    setError(false)
    try {
      await action()
    } catch {
      setError(true)
    } finally {
      setSaving(false)
      lock.current = false
    }
  }

  function close() {
    setEditing(false)
    setName('')
    setDosage('')
  }

  function addCustom() {
    const dose: SupplementLog = { name: name.trim(), dosage: dosage.trim() }
    if (!dose.name) return
    void save(async () => {
      await updatePopularSupplements([dose])
      await logDose(dose)
      close()
    })
  }

  return (
    <Box className="bg-zinc-900 rounded-2xl p-4">
      <Box className="flex-row items-center gap-3">
        <Pill size={20} color="#38bdf8" />
        <Box className="flex-1">
          <Label className="text-white font-bold text-base">Supplements</Label>
          {due.length > 0 && (
            <Label className="text-zinc-400 text-sm">
              {left.length ? `${left.length} due` : 'All taken'}
            </Label>
          )}
        </Box>
        <Button
          testID="today-supplement-add"
          accessibilityRole="button"
          accessibilityLabel={editing ? 'Cancel' : 'Add supplement'}
          disabled={disabled}
          onPress={() => (editing ? close() : setEditing(true))}
          className="py-3 px-2">
          <Label className="text-sky-400 font-semibold">
            {editing ? 'Cancel' : '+ Add'}
          </Label>
        </Button>
      </Box>
      {editing && (
        <Box className="gap-2 py-2">
          <Input
            testID="today-supplement-name"
            accessibilityLabel="Supplement name"
            placeholder="Supplement name"
            placeholderTextColor="#a1a1aa"
            className="bg-zinc-800 rounded-xl p-3 text-white"
            value={name}
            onChangeText={setName}
            editable={!saving}
          />
          {suggestions.length > 0 && (
            <Box className="flex-row flex-wrap gap-2">
              {suggestions
                .filter((s) =>
                  s.name.toLowerCase().includes(name.trim().toLowerCase()),
                )
                .map((s) => (
                  <Button
                    key={s.name}
                    accessibilityRole="button"
                    disabled={disabled}
                    onPress={() => {
                      setName(s.name)
                      setDosage(s.defaultDosage || '')
                    }}
                    className="bg-sky-950 px-3 py-2 rounded-xl">
                    <Label className="text-sky-300">{s.name}</Label>
                  </Button>
                ))}
            </Box>
          )}
          <Box className="flex-row gap-2">
            <Input
              testID="today-supplement-dose"
              accessibilityLabel="Dosage"
              placeholder="Dosage (optional)"
              placeholderTextColor="#a1a1aa"
              className="flex-1 bg-zinc-800 rounded-xl p-3 text-white"
              value={dosage}
              onChangeText={setDosage}
              editable={!saving}
              onSubmitEditing={addCustom}
            />
            <Button
              testID="today-supplement-save"
              accessibilityRole="button"
              disabled={disabled || !name.trim()}
              onPress={addCustom}
              className={
                name.trim()
                  ? 'bg-sky-400 rounded-xl px-4 justify-center'
                  : 'bg-zinc-600 rounded-xl px-4 justify-center'
              }>
              <Label className="text-zinc-950 font-bold">Log dose</Label>
            </Button>
          </Box>
        </Box>
      )}
      {left.map((s) => (
        <Button
          key={s.name}
          testID={`today-log-${s.name.toLowerCase().replace(/\s+/g, '-')}`}
          accessibilityRole="button"
          accessibilityLabel={`Log ${s.name} ${s.defaultDosage || ''}`}
          disabled={disabled}
          onPress={() =>
            save(() => logDose({ name: s.name, dosage: s.defaultDosage || '' }))
          }
          className="flex-row items-center gap-2 py-3 border-t border-zinc-800">
          {s.important && (
            <Label accessibilityLabel="Important" className="text-amber-400">
              ★
            </Label>
          )}
          <Label className="flex-1 text-white">
            {s.name}
            {s.schedule === 'twice_daily'
              ? ` (${getSupplementIntakeCountOnDate(s.name, now, journalEntries, rollover)}/2)`
              : ''}
            {s.defaultDosage ? ` · ${s.defaultDosage}` : ''}
          </Label>
          <Label className="text-sky-400 font-semibold">+ Log</Label>
        </Button>
      ))}
      {entries.map((entry) =>
        entry.supplements?.map((dose, index) => (
          <Box
            key={`${entry.id}-${index}`}
            className="flex-row items-center gap-2 border-t border-zinc-800">
            <Check size={16} color="#34d399" />
            <Label className="flex-1 text-zinc-200">
              {dose.name}
              {dose.dosage ? ` · ${dose.dosage}` : ''}
            </Label>
            <Button
              testID={`today-remove-${dose.name.toLowerCase().replace(/\s+/g, '-')}`}
              accessibilityRole="button"
              accessibilityLabel={`Remove ${dose.name} ${dose.dosage || ''}`}
              disabled={disabled}
              onPress={() =>
                save(() =>
                  data.updateJournalEntry(
                    entry.id,
                    entry.note,
                    entry.date.toDate(),
                    user,
                    entry.supplements?.filter((_, i) => i !== index),
                  ),
                )
              }
              className="py-3">
              <Label className="text-zinc-400">Remove</Label>
            </Button>
          </Box>
        )),
      )}
      {error && (
        <Label accessibilityRole="alert" className="text-rose-400">
          Couldn’t save supplements. Try again.
        </Label>
      )}
    </Box>
  )
}
