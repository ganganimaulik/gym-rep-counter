import React, { useState } from 'react'
import {
  Alert,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native'
import DateTimePicker from '@react-native-community/datetimepicker'
import WebDatePicker from './WebDatePicker'
import { styled } from 'nativewind'
import { BlurView } from 'expo-blur'
import { Calendar, Check, Trash2, X } from 'lucide-react-native'
import {
  getJournalDateKey,
  getLocalDateKey,
  journalDayKeyToDate,
  type SupplementScheduleType,
  type SupplementSuggestion,
} from '../utils/supplementSchedule'

const StyledView = styled(View)
const StyledText = styled(Text)
const StyledTouchableOpacity = styled(TouchableOpacity)
const StyledTextInput = styled(TextInput)
const StyledBlurView = styled(BlurView)
const StyledScrollView = styled(ScrollView)

const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

const SCHEDULE_OPTIONS: { value: SupplementScheduleType; label: string }[] = [
  { value: 'none', label: 'Not Scheduled' },
  { value: 'daily', label: 'Daily' },
  { value: 'twice_daily', label: 'Twice Daily' },
  { value: 'specific_days', label: 'Specific Days' },
  { value: 'every_other_day', label: 'Every Other Day' },
  { value: 'interval', label: 'Custom Interval' },
]

function IntervalInput({
  days,
  start,
  onChange,
}: {
  days: number
  start: Date
  onChange: (days: number, start: Date) => void
}) {
  const [showPicker, setShowPicker] = useState(false)
  const [draft, setDraft] = useState<string | null>(null)
  const value = draft ?? String(days)
  const isValid = (text: string) =>
    /^\d+$/.test(text) && Number.isSafeInteger(Number(text)) && Number(text) > 0

  return (
    <StyledView>
      <StyledView className="flex-row items-center gap-2">
        <StyledText className="text-sm text-white">Every</StyledText>
        <StyledTextInput
          testID="schedule-interval-days"
          accessibilityLabel="Interval in days"
          keyboardType="number-pad"
          selectTextOnFocus
          value={value}
          onChangeText={(text) => {
            setDraft(text)
            if (isValid(text) && Number(text) !== days)
              onChange(Number(text), start)
          }}
          onBlur={() => setDraft(null)}
          className="flex-1 bg-zinc-800 rounded-xl p-3 text-white text-center"
        />
        <StyledText className="text-sm text-white">
          {Number(value) === 1 ? 'day' : 'days'}
        </StyledText>
      </StyledView>
      {!isValid(value) && (
        <StyledText className="text-xs text-amber-400 mt-1">
          Enter a whole number of days greater than zero.
        </StyledText>
      )}
      <StyledView className="flex-row items-center justify-between mt-2">
        <StyledText className="text-sm text-white">Start date</StyledText>
        {Platform.OS !== 'ios' && (
          <StyledTouchableOpacity
            testID="schedule-start-button"
            accessibilityRole="button"
            onPress={() => setShowPicker(true)}
            className="bg-zinc-800 rounded-xl p-3">
            <StyledText className="text-indigo-300 font-bold">
              {start.toLocaleDateString(undefined, {
                month: 'short',
                day: 'numeric',
                year: 'numeric',
              })}
            </StyledText>
            <WebDatePicker
              testID="schedule-start-date"
              accessibilityLabel="Start date"
              value={start}
              onChange={(date) => onChange(days, date)}
            />
          </StyledTouchableOpacity>
        )}
        {(Platform.OS === 'ios' ||
          (Platform.OS === 'android' && showPicker)) && (
          <DateTimePicker
            testID="schedule-start-date"
            value={start}
            mode="date"
            display={Platform.OS === 'ios' ? 'compact' : 'default'}
            themeVariant="dark"
            onChange={(event, date) => {
              setShowPicker(false)
              if (event.type === 'set' && date) onChange(days, date)
            }}
          />
        )}
      </StyledView>
    </StyledView>
  )
}

interface Props {
  suggestions: SupplementSuggestion[]
  dayRolloverHour: number
  onChange: (suggestions: SupplementSuggestion[]) => void
  onClose: () => void
  saveHint?: string
}

export function confirmRemoveSupplement(
  name: string,
  suggestions: SupplementSuggestion[],
  onChange: Props['onChange'],
) {
  const message = `Are you sure you want to delete "${name}" from popular supplements?`
  const remove = () =>
    onChange(
      suggestions.filter((s) => s.name.toLowerCase() !== name.toLowerCase()),
    )

  if (Platform.OS === 'web') {
    if (window.confirm(message)) remove()
  } else {
    Alert.alert('Delete Supplement', message, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: remove },
    ])
  }
}

export default function ManageSupplementsModal({
  suggestions,
  dayRolloverHour,
  onChange,
  onClose,
  saveHint,
}: Props) {
  const [expandedName, setExpandedName] = useState<string | null>(null)
  const [adding, setAdding] = useState(suggestions.length === 0)
  const [name, setName] = useState('')
  const [dosage, setDosage] = useState('')
  const duplicate = suggestions.some(
    (s) => s.name.toLowerCase() === name.trim().toLowerCase(),
  )

  function closeAddForm() {
    setAdding(false)
    setName('')
    setDosage('')
    Keyboard.dismiss()
  }

  function addSupplement() {
    if (!name.trim() || duplicate) return
    const supplement = { name: name.trim(), defaultDosage: dosage.trim() }
    onChange([supplement, ...suggestions])
    setExpandedName(supplement.name)
    closeAddForm()
  }

  function handleUpdateSchedule(
    supp: SupplementSuggestion,
    schedule: SupplementScheduleType,
    days = supp.scheduleDays ?? [],
  ) {
    const updated = { ...supp, schedule }
    const today = getJournalDateKey(new Date(), dayRolloverHour)
    if (schedule === 'specific_days') updated.scheduleDays = days
    else delete updated.scheduleDays
    if (schedule === 'interval') {
      updated.scheduleIntervalDays = 3
      updated.scheduleStartDate = today
    } else {
      delete updated.scheduleIntervalDays
      if (schedule === 'every_other_day') updated.scheduleStartDate = today
      else delete updated.scheduleStartDate
    }
    if (schedule === 'none') delete updated.scheduleActivatedDate
    else updated.scheduleActivatedDate ??= today

    onChange(suggestions.map((s) => (s === supp ? updated : s)))
  }

  return (
    <Modal
      animationType={Platform.OS === 'web' ? 'none' : 'slide'}
      transparent={true}
      visible
      onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <StyledBlurView
          intensity={25}
          tint="dark"
          className="flex-1 justify-end bg-black/60">
          <StyledView className="bg-zinc-900 border-t border-zinc-800 rounded-t-3xl shadow-2xl max-h-[85%]">
            <StyledView className="flex-row justify-between items-center px-6 pt-6 pb-3">
              <StyledText className="text-white text-lg font-black">
                Manage Supplements
              </StyledText>
              <StyledTouchableOpacity
                testID="close-manage-modal"
                accessibilityRole="button"
                accessibilityLabel="Close supplement manager"
                hitSlop={8}
                onPress={onClose}
                className="bg-zinc-800 p-1.5 rounded-full">
                <X color="#a1a1aa" size={16} />
              </StyledTouchableOpacity>
            </StyledView>
            <StyledText className="text-zinc-400 text-[11px] font-semibold px-6 mb-4">
              Tap a supplement to edit its schedule and reminders.
              {saveHint && ` ${saveHint}`}
            </StyledText>
            <StyledScrollView
              contentContainerStyle={{
                paddingHorizontal: 24,
                paddingBottom: 32,
              }}
              showsVerticalScrollIndicator={true}
              keyboardShouldPersistTaps="handled">
              <StyledTouchableOpacity
                testID="manage-add-supplement"
                accessibilityRole="button"
                accessibilityState={{ expanded: adding }}
                onPress={() => (adding ? closeAddForm() : setAdding(true))}
                className="py-3 mb-2">
                <StyledText className="text-indigo-300 text-sm font-bold">
                  {adding ? 'Cancel' : '+ Add supplement'}
                </StyledText>
              </StyledTouchableOpacity>
              {adding && (
                <StyledView className="gap-2 mb-3">
                  <StyledTextInput
                    testID="manage-supplement-name"
                    accessibilityLabel="Supplement name"
                    placeholder="Supplement name"
                    placeholderTextColor="#a1a1aa"
                    value={name}
                    onChangeText={setName}
                    className="bg-zinc-800 rounded-xl p-3 text-white"
                  />
                  {duplicate && (
                    <StyledText className="text-amber-400 text-xs">
                      This supplement is already on your list.
                    </StyledText>
                  )}
                  <StyledView className="flex-row gap-2">
                    <StyledTextInput
                      testID="manage-supplement-dosage"
                      accessibilityLabel="Default dosage"
                      placeholder="Dosage (optional)"
                      placeholderTextColor="#a1a1aa"
                      value={dosage}
                      onChangeText={setDosage}
                      onSubmitEditing={addSupplement}
                      className="flex-1 bg-zinc-800 rounded-xl p-3 text-white"
                    />
                    <StyledTouchableOpacity
                      testID="manage-confirm-add"
                      accessibilityRole="button"
                      disabled={!name.trim() || duplicate}
                      onPress={addSupplement}
                      className={`rounded-xl px-4 justify-center ${!name.trim() || duplicate ? 'bg-zinc-600' : 'bg-indigo-600'}`}>
                      <StyledText className="text-white font-bold">
                        Add
                      </StyledText>
                    </StyledTouchableOpacity>
                  </StyledView>
                </StyledView>
              )}
              {suggestions.map((supp) => {
                const isExpanded = expandedName === supp.name
                const schedule = supp.schedule ?? 'none'
                const scheduled = schedule !== 'none'
                const scheduleLabel =
                  schedule === 'interval'
                    ? supp.scheduleIntervalDays === 1
                      ? 'Every day'
                      : `Every ${supp.scheduleIntervalDays} days`
                    : schedule === 'specific_days'
                      ? supp.scheduleDays
                          ?.map((d) => DAY_LABELS[d])
                          .join(', ') || 'Select days'
                      : SCHEDULE_OPTIONS.find(
                          (option) => option.value === schedule,
                        )?.label

                return (
                  <StyledView key={supp.name} className="mb-2">
                    <StyledView
                      className={`flex-row items-center justify-between rounded-2xl border ${
                        isExpanded
                          ? 'bg-indigo-500/10 border-indigo-500/25'
                          : 'bg-zinc-950 border-zinc-800'
                      }`}>
                      <StyledTouchableOpacity
                        testID={`manage-supplement-${supp.name}`}
                        accessibilityRole="button"
                        accessibilityState={{ expanded: isExpanded }}
                        onPress={() =>
                          setExpandedName(isExpanded ? null : supp.name)
                        }
                        activeOpacity={0.7}
                        className="flex-1 p-3.5">
                        <StyledText className="text-white text-sm font-bold">
                          {supp.name}
                        </StyledText>
                        <StyledView className="flex-row flex-wrap items-center gap-2 mt-0.5">
                          {supp.important && (
                            <StyledText className="text-amber-400 text-[11px] font-bold">
                              ★ Important
                            </StyledText>
                          )}
                          {supp.defaultDosage ? (
                            <StyledText className="text-zinc-400 text-[11px] font-medium">
                              {supp.defaultDosage}
                            </StyledText>
                          ) : null}
                          <StyledView
                            className={`flex-row items-center gap-1 px-1.5 py-0.5 rounded ${
                              scheduled ? 'bg-indigo-500/15' : 'bg-zinc-800'
                            }`}>
                            <Calendar
                              color={scheduled ? '#818cf8' : '#52525b'}
                              size={8}
                            />
                            <StyledText
                              className={`text-[11px] font-bold ${
                                scheduled ? 'text-indigo-400' : 'text-zinc-400'
                              }`}>
                              {scheduleLabel}
                            </StyledText>
                          </StyledView>
                        </StyledView>
                      </StyledTouchableOpacity>
                      <StyledTouchableOpacity
                        testID={`remove-manage-${supp.name}`}
                        accessibilityRole="button"
                        accessibilityLabel={`Remove ${supp.name}`}
                        onPress={() => {
                          confirmRemoveSupplement(
                            supp.name,
                            suggestions,
                            onChange,
                          )
                        }}
                        className="p-3.5">
                        <Trash2 color="#a1a1aa" size={16} />
                      </StyledTouchableOpacity>
                    </StyledView>

                    {/* Expanded schedule config */}
                    {isExpanded && (
                      <StyledView className="bg-zinc-950 border border-zinc-800 border-t-0 rounded-b-2xl -mt-1 pt-3 px-3.5 pb-3">
                        <StyledView className="flex-row items-center justify-between mb-3">
                          <StyledView className="flex-1 pr-4">
                            <StyledText className="text-sm text-white font-bold">
                              Important
                            </StyledText>
                            <StyledText className="text-xs text-zinc-400 mt-1">
                              {scheduled
                                ? 'Show its name in a separate notification while it’s due.'
                                : 'Choose a schedule below to receive individual reminders.'}
                            </StyledText>
                          </StyledView>
                          <Switch
                            testID={`important-supplement-${supp.name}`}
                            accessibilityLabel={`Mark ${supp.name} as important`}
                            value={supp.important ?? false}
                            onValueChange={(important) =>
                              onChange(
                                suggestions.map((s) =>
                                  s === supp ? { ...s, important } : s,
                                ),
                              )
                            }
                            trackColor={{ false: '#27272a', true: '#6366f1' }}
                            thumbColor={supp.important ? '#a5b4fc' : '#71717a'}
                          />
                        </StyledView>
                        <StyledView className="gap-1.5 mb-3">
                          {SCHEDULE_OPTIONS.map((opt) => {
                            const isActive = schedule === opt.value
                            return (
                              <StyledTouchableOpacity
                                key={opt.value}
                                testID={`schedule-option-${opt.value}`}
                                accessibilityRole="radio"
                                accessibilityState={{ checked: isActive }}
                                onPress={() => {
                                  if (!isActive)
                                    handleUpdateSchedule(supp, opt.value)
                                }}
                                activeOpacity={0.7}
                                className={`flex-row items-center justify-between py-2.5 px-3 rounded-xl border ${
                                  isActive
                                    ? 'bg-indigo-500/15 border-indigo-500/30'
                                    : 'bg-zinc-900 border-zinc-800/50'
                                }`}>
                                <StyledText
                                  className={`text-xs font-bold ${
                                    isActive
                                      ? 'text-indigo-400'
                                      : 'text-zinc-400'
                                  }`}>
                                  {opt.label}
                                </StyledText>
                                {isActive && (
                                  <Check color="#818cf8" size={14} />
                                )}
                              </StyledTouchableOpacity>
                            )
                          })}
                        </StyledView>

                        {schedule === 'interval' && (
                          <IntervalInput
                            days={supp.scheduleIntervalDays ?? 3}
                            start={journalDayKeyToDate(
                              supp.scheduleStartDate ??
                                getJournalDateKey(new Date(), dayRolloverHour),
                              dayRolloverHour,
                            )}
                            onChange={(days, start) =>
                              onChange(
                                suggestions.map((s) =>
                                  s === supp
                                    ? {
                                        ...s,
                                        scheduleIntervalDays: days,
                                        scheduleStartDate:
                                          getLocalDateKey(start),
                                      }
                                    : s,
                                ),
                              )
                            }
                          />
                        )}

                        {/* Day picker for specific_days */}
                        {schedule === 'specific_days' && (
                          <StyledView>
                            <StyledText className="text-zinc-400 text-[11px] font-black tracking-wider uppercase mb-2">
                              Select Days
                            </StyledText>
                            <StyledView className="flex-row justify-between gap-1.5">
                              {DAY_LABELS.map((label, dayIndex) => {
                                const isSelected = (
                                  supp.scheduleDays || []
                                ).includes(dayIndex)
                                return (
                                  <StyledTouchableOpacity
                                    key={dayIndex}
                                    testID={`schedule-day-${dayIndex}`}
                                    accessibilityRole="checkbox"
                                    accessibilityLabel={label}
                                    accessibilityState={{ checked: isSelected }}
                                    onPress={() => {
                                      const currentDays =
                                        supp.scheduleDays || []
                                      const newDays = isSelected
                                        ? currentDays.filter(
                                            (d) => d !== dayIndex,
                                          )
                                        : [...currentDays, dayIndex].sort()
                                      handleUpdateSchedule(
                                        supp,
                                        'specific_days',
                                        newDays,
                                      )
                                    }}
                                    activeOpacity={0.7}
                                    className={`flex-1 items-center py-2 rounded-lg border ${
                                      isSelected
                                        ? 'bg-indigo-500/20 border-indigo-500/30'
                                        : 'bg-zinc-900 border-zinc-800'
                                    }`}>
                                    <StyledText
                                      className={`text-xs font-black ${
                                        isSelected
                                          ? 'text-indigo-400'
                                          : 'text-zinc-400'
                                      }`}>
                                      {label}
                                    </StyledText>
                                  </StyledTouchableOpacity>
                                )
                              })}
                            </StyledView>
                          </StyledView>
                        )}
                      </StyledView>
                    )}
                  </StyledView>
                )
              })}
            </StyledScrollView>
          </StyledView>
        </StyledBlurView>
      </KeyboardAvoidingView>
    </Modal>
  )
}
