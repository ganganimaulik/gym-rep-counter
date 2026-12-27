import React, { useEffect, useState } from 'react'
import {
  AppState,
  Linking,
  Platform,
  Switch,
  Text,
  TouchableOpacity,
  View,
} from 'react-native'
import { getPermissionsAsync } from 'expo-notifications'
import DateTimePicker from '@react-native-community/datetimepicker'
import { styled } from 'nativewind'
import type { Settings } from '../hooks/useData'
import {
  reminderSchedule,
  type NotificationPreferences,
  type SlotPreference,
} from '../utils/reminderPreferences'

const Box = styled(View)
const Label = styled(Text)
const Button = styled(TouchableOpacity)
const Toggle = styled(Switch)

type Slot = ReturnType<typeof reminderSchedule>['journal']

function formatTime(minute: number) {
  const hour = Math.floor(minute / 60) % 24
  return `${hour % 12 || 12}:${String(minute % 60).padStart(2, '0')} ${hour >= 12 ? 'PM' : 'AM'}`
}

function AlertSwitch({
  id,
  label,
  value,
  onChange,
}: {
  id: string
  label: string
  value: boolean
  onChange: (value: boolean) => void
}) {
  return (
    <Toggle
      testID={`toggle-${id}`}
      accessibilityLabel={label}
      value={value}
      onValueChange={onChange}
      trackColor={{ false: '#27272a', true: '#6366f1' }}
      thumbColor={value ? '#a5b4fc' : '#71717a'}
    />
  )
}

const webTimeStyle: React.CSSProperties = {
  colorScheme: 'dark',
  color: '#e4e4e7',
  background: 'transparent',
  border: 0,
  fontSize: 16,
}

function TimePicker({
  slot,
  label,
  onChange,
}: {
  slot: Slot
  label: string
  onChange: (minute: number) => void
}) {
  const [open, setOpen] = useState(false)
  const hour = Math.floor(slot.minute / 60)
  const minute = slot.minute % 60
  const id = `time-${slot.id}`
  const value = new Date()
  value.setHours(hour, minute, 0, 0)
  if (Platform.OS === 'web') {
    return (
      <input
        type="time"
        data-testid={id}
        aria-label={label}
        style={webTimeStyle}
        value={`${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`}
        onChange={(event) => {
          if (!event.target.value) return
          const [h, m] = event.target.value.split(':').map(Number)
          onChange(h * 60 + m)
        }}
      />
    )
  }
  return (
    <>
      {Platform.OS === 'android' && (
        <Button
          testID={id}
          accessibilityRole="button"
          accessibilityLabel={label}
          onPress={() => setOpen(true)}
          className="py-2 px-2">
          <Label className="text-indigo-300 font-bold">
            {formatTime(slot.minute)}
          </Label>
        </Button>
      )}
      {(Platform.OS === 'ios' || open) && (
        <DateTimePicker
          testID={`picker-${slot.id}`}
          accessibilityLabel={label}
          mode="time"
          themeVariant="dark"
          display={Platform.OS === 'ios' ? 'compact' : 'default'}
          value={value}
          onChange={(event, value) => {
            setOpen(false)
            if (event.type === 'set' && value)
              onChange(value.getHours() * 60 + value.getMinutes())
          }}
        />
      )}
    </>
  )
}

function Category({
  id,
  label,
  value,
  onChange,
  hint,
  times,
  children,
}: {
  id: string
  label: string
  value: boolean
  onChange: (value: boolean) => void
  hint?: string
  times?: string
  children?: React.ReactNode
}) {
  const [editing, setEditing] = useState(false)
  return (
    <Box className="border-t border-zinc-800 py-2.5">
      <Box className="flex-row items-center justify-between">
        <Box className="flex-1 pr-4">
          <Label className="text-sm font-bold text-zinc-300">{label}</Label>
          {hint && <Label className="text-xs text-zinc-400 mt-1">{hint}</Label>}
        </Box>
        <AlertSwitch id={id} label={label} value={value} onChange={onChange} />
      </Box>
      {value && children && (
        <>
          <Button
            testID={`edit-${id}`}
            accessibilityRole="button"
            accessibilityLabel={`Edit ${label}`}
            accessibilityState={{ expanded: editing }}
            className="flex-row items-center justify-between py-2"
            onPress={() => setEditing(!editing)}>
            <Label
              testID={
                id === 'supplement-reminders'
                  ? 'supplement-reminder-times'
                  : `${id}-times`
              }
              className="text-xs text-zinc-400 flex-1 pr-2">
              {times || 'No active times'}
            </Label>
            <Label className="text-xs text-indigo-300 font-bold">
              {editing ? 'Done' : 'Edit'}
            </Label>
          </Button>
          {editing && (
            <Box className="bg-zinc-950/60 p-3 rounded-xl">{children}</Box>
          )}
        </>
      )}
    </Box>
  )
}

function NativePermissions() {
  const [blocked, setBlocked] = useState(false)
  useEffect(() => {
    let mounted = true
    const check = async () => {
      const permission = await getPermissionsAsync().catch(() => null)
      if (mounted && permission) setBlocked(permission.status === 'denied')
    }
    void check()
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void check()
    })
    return () => {
      mounted = false
      subscription.remove()
    }
  }, [])
  if (!blocked) return null
  return (
    <Button
      testID="open-notification-permissions"
      accessibilityRole="button"
      className="py-2"
      onPress={() => void Linking.openSettings()}>
      <Label className="text-sm text-amber-400">
        Notifications are blocked on this device.
      </Label>
      <Label className="text-sm font-bold text-indigo-300 mt-1">
        Open device settings
      </Label>
    </Button>
  )
}

export default function NotificationSettings({
  settings,
  onChange,
}: {
  settings: Settings
  onChange: (settings: Settings) => void
}) {
  const prefs = settings.notifications ?? {}
  const update = (patch: NotificationPreferences) =>
    onChange({ ...settings, notifications: { ...prefs, ...patch } })
  const plan = reminderSchedule(settings)
  const enabled = prefs.enabled !== false
  const preview = (minutes: Set<number>) =>
    [...minutes]
      .sort((a, b) => a - b)
      .map(formatTime)
      .join(' · ')

  function timeRow(slot: Slot, label: string) {
    const { id } = slot
    function change(patch: SlotPreference) {
      update({
        slots: { ...prefs.slots, [id]: { ...prefs.slots?.[id], ...patch } },
      })
    }
    return (
      <Box key={id} className="py-2">
        <Box className="flex-row items-center justify-between gap-2">
          <Box className="flex-1">
            <Label className="text-xs text-zinc-300 font-bold">{label}</Label>
            {slot.enabled && slot.quiet && (
              <Label className="text-xs text-amber-400">In quiet hours</Label>
            )}
          </Box>
          {slot.enabled && (
            <TimePicker
              slot={slot}
              label={`${label} time`}
              onChange={(minute) => change({ minute })}
            />
          )}
          {id !== 'journal' && (
            <AlertSwitch
              id={id}
              label={label}
              value={slot.enabled}
              onChange={(enabled) => change({ enabled })}
            />
          )}
        </Box>
      </Box>
    )
  }

  function resetTimes(slots: Slot[]) {
    const overrides = { ...prefs.slots }
    if (!slots.some((s) => overrides[s.id]?.minute != null)) return null
    return (
      <Button
        testID={`reset-${slots[0].id}`}
        accessibilityRole="button"
        className="py-2"
        onPress={() => {
          for (const { id } of slots)
            overrides[id] = { ...overrides[id], minute: null }
          update({ slots: overrides })
        }}>
        <Label className="text-xs text-indigo-300 font-bold">
          Use automatic times
        </Label>
      </Button>
    )
  }

  const muted = [
    ...(prefs.supplements !== false ? plan.supplements : []),
    ...(plan.weight ? [plan.morning] : []),
    ...(plan.weight || plan.calories ? [plan.evening] : []),
    ...(prefs.journal !== false ? [plan.journal] : []),
  ].some((s) => s.quiet && s.enabled)
  return (
    <>
      <Category
        id="notifications"
        label="All notifications"
        value={enabled}
        onChange={(enabled) => update({ enabled })}
        hint={
          enabled ? undefined : 'Paused. Turn back on to resume your schedule.'
        }
      />
      {enabled && (
        <>
          {Platform.OS !== 'web' && <NativePermissions />}
          <Category
            id="supplement-reminders"
            label="Supplements"
            value={prefs.supplements !== false}
            onChange={(supplements) => update({ supplements })}
            hint="Until all scheduled doses are logged."
            times={preview(plan.supplementMinutes)}>
            {plan.supplements.map((s, i) => timeRow(s, `Reminder ${i + 1}`))}
            {resetTimes(plan.supplements)}
          </Category>
          <Category
            id="stat-reminders"
            label="Daily stats"
            value={settings.statRemindersEnabled !== false}
            onChange={(statRemindersEnabled) =>
              onChange({ ...settings, statRemindersEnabled })
            }
            hint="Only for stats you haven’t logged."
            times={preview(plan.statMinutes)}>
            <Box className="flex-row items-center justify-between py-2">
              <Label className="text-sm text-zinc-300">Weight</Label>
              <AlertSwitch
                id="weight-reminders"
                label="Weight"
                value={prefs.weight !== false}
                onChange={(weight) => update({ weight })}
              />
            </Box>
            <Box className="flex-row items-center justify-between py-2">
              <Label className="text-sm text-zinc-300">Calories</Label>
              <AlertSwitch
                id="calorie-reminders"
                label="Calories"
                value={prefs.calories !== false}
                onChange={(calories) => update({ calories })}
              />
            </Box>
            {prefs.weight !== false && timeRow(plan.morning, 'Weight only')}
            {(prefs.weight !== false || prefs.calories !== false) &&
              timeRow(plan.evening, 'Missing stats')}
            {resetTimes([plan.morning, plan.evening])}
          </Category>
          <Category
            id="journal-reminders"
            label="Journal"
            value={prefs.journal !== false}
            onChange={(journal) => update({ journal })}
            hint="If you haven’t made an entry today."
            times={
              plan.journalTime === null ? '' : formatTime(plan.journalTime)
            }>
            {timeRow(plan.journal, 'Daily reminder')}
            {resetTimes([plan.journal])}
          </Category>
          <Category
            id="rest-reminders"
            label="Rest complete"
            value={prefs.rest !== false}
            onChange={(rest) => update({ rest })}
            hint="At the end of a rest timer, even during quiet hours. Voice cues are separate."
          />
          {muted && (
            <Label className="text-xs text-amber-400">
              Times inside quiet hours are skipped. Edit them to resume alerts.
            </Label>
          )}
        </>
      )}
    </>
  )
}
