import React, { useRef, useState } from 'react'
import {
  Keyboard,
  ScrollView,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native'
import { styled } from 'nativewind'
import {
  ArrowRight,
  Check,
  Dumbbell,
  Pill,
  Settings,
} from 'lucide-react-native'
import type { User } from 'firebase/auth'
import type { DataHook, Workout } from '../hooks/useData'
import { useTDEE } from '../hooks/useTDEE'
import {
  getLocalDateKey,
  getSupplementsDueToday,
  getUntakenSupplements,
} from '../utils/supplementSchedule'

const Box = styled(View)
const Label = styled(Text)
const Button = styled(TouchableOpacity)
const Input = styled(TextInput)
const Scroll = styled(ScrollView)

interface Props {
  data: DataHook
  user: User | null
  today: string
  workout: Workout | null
  ready: boolean
  open: (
    tab: 'workout' | 'journal' | 'progress' | 'weekly' | 'settings',
  ) => void
}

export default function TodayScreen({
  data,
  user,
  today,
  workout,
  ready,
  open,
}: Props) {
  const { weightLogs, calorieLogs, tdeeConfig, settings, journalEntries } = data
  const tdee = useTDEE(weightLogs, calorieLogs, tdeeConfig)
  const weightUnit = tdeeConfig?.weightUnit ?? 'kg'
  const energy = tdeeConfig?.energyUnit === 'kj' ? 'kJ' : 'kcal'
  const now = new Date()
  const days = Array.from({ length: 7 }, (_, i) => {
    const date = new Date(now)
    date.setDate(now.getDate() - 6 + i)
    const day = getLocalDateKey(date)
    const weight = weightLogs.find(
      (l) => getLocalDateKey(l.date.toDate()) === day,
    )
    const calories = calorieLogs.find(
      (l) => getLocalDateKey(l.date.toDate()) === day,
    )
    return { date, day, weight, calories }
  })
  const { weight, calories } = days[6]
  const weights = days.flatMap((d) => (d.weight ? [d.weight.weight] : []))
  const intake = days.flatMap((d) => (d.calories ? [d.calories.calories] : []))
  const delta =
    weights.length >= 2 ? weights[weights.length - 1] - weights[0] : null
  const complete = days.filter((d) => d.weight && d.calories).length
  const rollover = settings.statRemindersSleepEnd ?? 7
  const due = getSupplementsDueToday(
    settings.supplementSuggestions ?? [],
    now,
    journalEntries,
    rollover,
  )
  const left = getUntakenSupplements(due, journalEntries, now, rollover)
  const [weightDraft, setWeight] = useState<string>()
  const [calorieDraft, setCalories] = useState<string>()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(false)
  const lock = useRef(false)
  const w = weightDraft ?? String(weight?.weight ?? '')
  const c = calorieDraft ?? String(calories?.calories ?? '')
  const value = Number(w.replace(',', '.'))
  const validWeight =
    !w || (/^\d*[.,]?\d+$/.test(w) && Number.isFinite(value) && value > 0)
  const validCalories =
    !c || (/^\d+$/.test(c) && Number.isSafeInteger(Number(c)) && Number(c) > 0)
  const changeWeight = !!w && value !== weight?.weight
  const changeCalories = !!c && Number(c) !== calories?.calories
  const changed = changeWeight || changeCalories
  const disabled =
    !ready || saving || !changed || !validWeight || !validCalories

  async function save() {
    const date = new Date()
    if (lock.current || disabled || getLocalDateKey(date) !== today) return
    lock.current = true
    setSaving(true)
    setError(false)
    Keyboard.dismiss()
    try {
      const writes = []
      if (changeWeight)
        writes.push(
          weight
            ? data.updateWeightLog(weight.id, value, weight.date.toDate(), user)
            : data.addWeightLog(value, date, user),
        )
      if (changeCalories)
        writes.push(
          calories
            ? data.updateCalorieLog(
                calories.id,
                Number(c),
                calories.date.toDate(),
                user,
              )
            : data.addCalorieLog(Number(c), date, user),
        )
      const results = await Promise.allSettled(writes)
      if (results.some((r) => r.status === 'rejected')) setError(true)
      else {
        setWeight(undefined)
        setCalories(undefined)
      }
    } finally {
      lock.current = false
      setSaving(false)
    }
  }
  const name = user?.displayName?.trim().split(/\s+/)[0]
  const workoutCount = workout
    ? data.todaysCompletions.filter((s) => s.workoutId === workout.id).length
    : 0
  return (
    <Scroll
      className="flex-1"
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ padding: 16, paddingBottom: 36 }}>
      <Box className="max-w-md mx-auto w-full gap-4">
        <Box className="flex-row items-center">
          <Box className="flex-1">
            <Label className="text-indigo-400 uppercase tracking-widest text-xs font-bold">
              {now.toLocaleDateString(undefined, {
                weekday: 'long',
                month: 'long',
                day: 'numeric',
              })}
            </Label>
            <Label className="text-white text-3xl font-black mt-1">
              {name ? `Hello, ${name}` : 'Today’s overview'}
            </Label>
          </Box>
          <Button
            accessibilityRole="button"
            accessibilityLabel="Settings"
            testID="open-settings"
            onPress={() => open('settings')}
            className="w-11 h-11 items-center justify-center rounded-full bg-zinc-900">
            <Settings size={22} color="#d4d4d8" />
          </Button>
        </Box>
        <Box className="bg-zinc-900 border border-zinc-800 rounded-2xl p-4 gap-3">
          <Box className="flex-row items-center justify-between">
            <Label className="text-white font-bold text-lg">
              Daily check-in
            </Label>
            <Label
              testID="today-count"
              className="text-emerald-400 font-bold text-sm">
              {Number(!!weight) + Number(!!calories)} of 2 saved
            </Label>
          </Box>
          <Box className="flex-row gap-3">
            <Box className="flex-1 min-w-0 gap-2">
              <Label className="text-sm text-zinc-300 font-semibold">
                Weight ({weightUnit})
              </Label>
              <Input
                accessibilityLabel="Weight"
                testID="today-weight"
                keyboardType="decimal-pad"
                placeholder="—"
                placeholderTextColor="#71717a"
                value={w}
                onChangeText={setWeight}
                selectTextOnFocus
                editable={ready && !saving}
                className="w-full bg-zinc-950 text-white text-2xl font-bold rounded-xl p-3"
              />
            </Box>
            <Box className="flex-1 min-w-0 gap-2">
              <Label className="text-sm text-zinc-300 font-semibold">
                {energy === 'kJ' ? 'Energy' : 'Calories'} ({energy})
              </Label>
              <Input
                accessibilityLabel="Calories"
                testID="today-calories"
                keyboardType="number-pad"
                placeholder="—"
                placeholderTextColor="#71717a"
                value={c}
                onChangeText={setCalories}
                selectTextOnFocus
                editable={ready && !saving}
                onSubmitEditing={save}
                className="w-full bg-zinc-950 text-white text-2xl font-bold rounded-xl p-3"
              />
            </Box>
          </Box>
          {(!validWeight || !validCalories || error) && (
            <Label className="text-amber-400 text-sm">
              {error
                ? 'Some changes could not be saved. Try again.'
                : !validWeight
                  ? 'Enter a weight above zero.'
                  : 'Enter a positive whole number for energy.'}
            </Label>
          )}
          <Button
            testID="today-save"
            accessibilityRole="button"
            disabled={disabled}
            onPress={save}
            className={`items-center justify-center rounded-xl py-3 flex-row gap-2 ${disabled ? 'bg-zinc-800' : 'bg-indigo-600'}`}>
            {!!weight && !!calories && !changed && (
              <Check size={18} color="#34d399" />
            )}
            <Label className="text-white font-bold text-base">
              {!ready
                ? 'Loading…'
                : saving
                  ? 'Saving…'
                  : !changed && weight && calories
                    ? 'Check-in complete'
                    : changeWeight && changeCalories
                      ? 'Save both stats'
                      : changeWeight
                        ? 'Save weight'
                        : changeCalories
                          ? energy === 'kcal'
                            ? 'Save calories'
                            : 'Save intake'
                          : 'Save daily stats'}
            </Label>
          </Button>
          <Label className="text-zinc-400 text-xs">
            {weight && calories
              ? 'Edit either value above to update today’s entry.'
              : weight
                ? 'Weight saved. Add your intake when ready.'
                : calories
                  ? 'Intake saved. Add your weight when ready.'
                  : 'Save one value now or both together.'}
          </Label>
        </Box>
        <Button
          accessibilityRole="button"
          onPress={() => open('progress')}
          className="bg-zinc-900 border border-zinc-800 rounded-2xl p-4 gap-4">
          <Box className="flex-row items-center justify-between">
            <Label className="text-white font-bold text-base">
              Last 7 days
            </Label>
            <Label className="text-zinc-400 text-sm">
              {complete} of 7 complete
            </Label>
          </Box>
          <Box className="flex-row justify-between">
            {days.map((d) => {
              const done = d.weight && d.calories
              const partial = d.weight || d.calories
              return (
                <Box
                  key={d.day}
                  className="items-center gap-2"
                  accessible
                  accessibilityLabel={
                    d.day +
                    ' ' +
                    (done ? 'complete' : partial ? 'partial' : 'empty')
                  }>
                  <Label
                    className={`text-xs font-bold ${d.day === today ? 'text-indigo-400' : 'text-zinc-400'}`}>
                    {d.date.toLocaleDateString(undefined, { weekday: 'short' })}
                  </Label>
                  <Box
                    className={`items-center justify-center w-8 h-8 rounded-full ${done ? 'bg-emerald-600' : partial ? 'bg-amber-950' : 'bg-zinc-800'}`}>
                    {done ? (
                      <Check color="white" size={16} />
                    ) : (
                      <Label
                        className={`text-xs font-bold ${partial ? 'text-amber-400' : 'text-zinc-400'}`}>
                        {partial ? '½' : d.date.getDate()}
                      </Label>
                    )}
                  </Box>
                </Box>
              )
            })}
          </Box>
          <Box className="flex-row border-t border-zinc-800 pt-3 gap-2">
            {[
              [
                'Weight change',
                delta === null
                  ? '—'
                  : (delta > 0 ? '+' : '') +
                    delta.toFixed(1) +
                    ' ' +
                    weightUnit,
              ],
              [
                'Avg. intake',
                intake.length
                  ? Math.round(
                      intake.reduce((a, b) => a + b, 0) / intake.length,
                    ) +
                    ' ' +
                    energy
                  : '—',
              ],
              [
                'Est. TDEE',
                tdee.hasEnoughData && tdee.displayTDEE != null
                  ? tdee.displayTDEE + ' ' + energy
                  : '—',
              ],
            ].map(([title, stat]) => (
              <Box key={title} className="flex-1 gap-1">
                <Label className="text-zinc-400 text-xs">{title}</Label>
                <Label className="text-white font-bold text-sm">{stat}</Label>
              </Box>
            ))}
          </Box>
        </Button>
        <Button
          testID="open-weekly"
          accessibilityRole="button"
          onPress={() => open('weekly')}
          className="bg-zinc-900 rounded-xl px-4 py-3 flex-row justify-between items-center">
          <Label className="text-indigo-300 font-bold">
            Weekly fitness report
          </Label>
          <ArrowRight color="#a5b4fc" size={18} />
        </Button>
        <Button
          testID="today-workout"
          accessibilityRole="button"
          onPress={() => open('workout')}
          className="bg-indigo-950 rounded-2xl flex-row p-4 items-center gap-3">
          <Dumbbell size={22} color="#a5b4fc" />
          <Box className="flex-1">
            <Label className="text-white font-bold text-base">
              {workout?.name ?? 'Choose a workout'}
            </Label>
            <Label className="text-indigo-200 text-sm">
              {workout
                ? `${workout.exercises.length} exercises · ${workoutCount} ${workoutCount === 1 ? 'set' : 'sets'} logged`
                : 'Open your routines and rep timer'}
            </Label>
          </Box>
          <ArrowRight color="#a5b4fc" size={20} />
        </Button>
        {due.length > 0 && (
          <Button
            accessibilityRole="button"
            onPress={() => open('journal')}
            className="bg-zinc-900 rounded-2xl p-4 flex-row items-center gap-3">
            <Pill size={20} color="#38bdf8" />
            <Box className="flex-1">
              <Label className="text-white font-bold text-base">
                Supplements
              </Label>
              <Label className="text-zinc-400 text-sm">
                {left.length
                  ? 'Due · ' + left.map((s) => s.name).join(', ')
                  : 'All taken'}
              </Label>
            </Box>
            <ArrowRight color="#71717a" size={20} />
          </Button>
        )}
      </Box>
    </Scroll>
  )
}
