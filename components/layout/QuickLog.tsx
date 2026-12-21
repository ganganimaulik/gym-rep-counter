import React, { useState } from 'react'
import { Keyboard, Text, TextInput, TouchableOpacity, View } from 'react-native'
import { styled } from 'nativewind'
import type { Exercise } from '../../hooks/useData'
import type { WeightUnit, WorkoutSet } from '../../declarations'
import type { SetPreference } from '../../utils/exerciseSetPreference'
import { loadStep, recommendProgression } from '../../utils/progression'
import { getSetUnit } from '../../utils/analyticsUtils'
import { resolveSetForNumber, selectLastSession } from '../../utils/lastSession'

const Row = styled(View)
const Label = styled(Text)
const Button = styled(TouchableOpacity)
const Input = styled(TextInput)

export interface QuickSet {
  weight: number
  reps: number
  weightUnit: WeightUnit
  variant?: string
}

interface Props {
  exercise: Exercise
  set: number
  today: string
  completions: WorkoutSet[]
  recent: WorkoutSet[]
  selectedVariation?: string | null
  preference?: SetPreference
  onLog: (data: QuickSet) => void
  busy: boolean
  final: boolean
}

function Stepper({
  label,
  value,
  step,
  onChange,
}: {
  label: string
  value: string
  step: number
  onChange: (value: string) => void
}) {
  const adjust = (direction: number) => {
    const next = (Number(value.replace(',', '.')) || 0) + direction * step
    onChange(
      String(Math.max(label === 'Reps' ? 1 : 0, Number(next.toFixed(3)))),
    )
  }
  return (
    <Row className="flex-row items-center gap-2">
      <Label className="text-zinc-300 font-semibold w-16">{label}</Label>
      <Button
        accessibilityRole="button"
        accessibilityLabel={'Decrease ' + label}
        onPress={() => adjust(-1)}
        className="bg-zinc-800 rounded-xl w-12 h-12 shrink-0 items-center justify-center">
        <Label className="text-white text-2xl">−</Label>
      </Button>
      <Input
        accessibilityLabel={label}
        testID={'quick-' + label.toLowerCase()}
        value={value}
        selectTextOnFocus
        keyboardType={label === 'Reps' ? 'number-pad' : 'decimal-pad'}
        onChangeText={onChange}
        placeholder="0"
        placeholderTextColor="#71717a"
        className="min-w-0 flex-1 text-center text-white font-bold text-2xl h-12 bg-zinc-950 rounded-xl"
      />
      <Button
        accessibilityRole="button"
        accessibilityLabel={'Increase ' + label}
        onPress={() => adjust(1)}
        className="bg-zinc-800 rounded-xl w-12 h-12 shrink-0 items-center justify-center">
        <Label className="text-white text-2xl">+</Label>
      </Button>
    </Row>
  )
}

// Keyed by exercise and set in App. Only explicit edits override suggestions,
// so a late history fetch can fill untouched fields without erasing typed data.
export default function QuickLog({
  exercise,
  set,
  today,
  completions,
  recent,
  selectedVariation,
  preference,
  onLog,
  busy,
  final,
}: Props) {
  const earlier = completions
    .filter((s) => s.exerciseId === exercise.id && s.set < set)
    .sort((a, b) => b.set - a.set)
  const last = earlier[0] ?? recent.find((s) => s.exerciseId === exercise.id)
  const remembered = earlier.length
    ? last.variant
    : preference
      ? preference.variant
      : last?.variant
  const [choice, setChoice] = useState<string | null>()
  const variant =
    selectedVariation !== undefined
      ? (selectedVariation ?? undefined)
      : choice === undefined
        ? remembered && exercise.variants?.includes(remembered)
          ? remembered
          : undefined
        : (choice ?? undefined)
  const [unit, setUnit] = useState<WeightUnit>()
  const weightUnit =
    unit ??
    earlier[0]?.weightUnit ??
    preference?.weightUnit ??
    last?.weightUnit ??
    exercise.weightUnit ??
    'kg'
  const matches = (s: WorkoutSet) =>
    s.exerciseId === exercise.id &&
    getSetUnit(s) === weightUnit &&
    (s.variant || undefined) === variant
  const session = selectLastSession(recent.filter(matches), today)
  const suggestion =
    earlier.find(matches) ?? (session && resolveSetForNumber(session, set))
  const [weightEdit, setWeight] = useState<string>()
  const [repEdit, setReps] = useState<string>()
  const [dismissed, setDismissed] = useState(false)
  const plan = dismissed
    ? null
    : recommendProgression(
        exercise,
        set,
        weightUnit,
        variant,
        today,
        recent,
        earlier,
      )
  const weight = weightEdit ?? String(suggestion?.weight ?? '')
  const reps = repEdit ?? String(suggestion?.reps || exercise.reps)
  const load = Number(weight.replace(',', '.'))
  const valid =
    /^\d+$/.test(reps) &&
    Number.isSafeInteger(Number(reps)) &&
    Number(reps) > 0 &&
    (weight === '' || (/^\d*[.,]?\d+$/.test(weight) && Number.isFinite(load)))
  return (
    <Row className="rounded-2xl bg-zinc-900 border border-zinc-800 p-3 gap-2">
      <Row className="flex-row items-center justify-between">
        <Label className="text-white font-bold text-base">
          Set {set} of {exercise.sets}
        </Label>
        <Row className="flex-row gap-1">
          {(['kg', 'plates'] as const).map((u) => (
            <Button
              key={u}
              accessibilityRole="button"
              accessibilityState={{ selected: u === weightUnit }}
              onPress={() => {
                if (u !== weightUnit) {
                  setUnit(u)
                  setDismissed(false)
                  setReps(undefined)
                  setWeight(undefined)
                }
              }}
              className={`rounded-lg px-3 py-2 ${u === weightUnit ? 'bg-indigo-600' : 'bg-zinc-800'}`}>
              <Label className="text-white text-xs font-bold">{u}</Label>
            </Button>
          ))}
        </Row>
      </Row>
      {selectedVariation === undefined && !!exercise.variants?.length && (
        <Row className="flex-row flex-wrap gap-2">
          {exercise.variants.map((v) => (
            <Button
              key={v}
              accessibilityRole="button"
              accessibilityState={{ selected: v === variant }}
              onPress={() => {
                setDismissed(false)
                setChoice(v === variant ? null : v)
                setWeight(undefined)
                setReps(undefined)
              }}
              className={`rounded-lg px-3 py-2 ${v === variant ? 'bg-indigo-600' : 'bg-zinc-800'}`}>
              <Label className="text-white text-xs font-bold">{v}</Label>
            </Button>
          ))}
        </Row>
      )}
      {plan && (
        <Row
          testID="progression"
          className="bg-indigo-950 rounded-xl px-3 py-2 gap-1">
          <Row className="flex-row items-center justify-between gap-2">
            <Label className="text-indigo-200 text-xs font-bold uppercase tracking-wide">
              {plan.kind === 'weight' ? 'Increase weight' : 'Add one rep'}
            </Label>
            <Button
              accessibilityRole="button"
              accessibilityLabel="Dismiss recommendation"
              testID="progression-dismiss"
              onPress={() => setDismissed(true)}
              className="py-2 px-1">
              <Label className="text-indigo-200 text-xs font-semibold">
                Dismiss
              </Label>
            </Button>
          </Row>
          <Row className="flex-row items-center justify-between gap-2">
            <Label className="flex-1 text-white font-bold text-lg">
              {plan.weight} {weightUnit} × {plan.reps}{' '}
              {plan.reps === 1 ? 'rep' : 'reps'}
            </Label>
            <Button
              accessibilityRole="button"
              testID="progression-apply"
              onPress={() => {
                setWeight(String(plan.weight))
                setReps(String(plan.reps))
                setDismissed(true)
              }}
              className="bg-indigo-600 px-4 py-2 rounded-lg">
              <Label className="text-white font-bold text-sm">Apply</Label>
            </Button>
          </Row>
          <Label className="text-indigo-200 text-xs leading-snug">
            {plan.reason}
          </Label>
        </Row>
      )}
      <Stepper
        label="Weight"
        value={weight}
        step={loadStep(exercise, weightUnit)}
        onChange={setWeight}
      />
      <Stepper label="Reps" value={reps} step={1} onChange={setReps} />
      {!valid && (
        <Label className="text-amber-400">
          Enter whole reps above zero and a nonnegative weight.
        </Label>
      )}
      <Button
        accessibilityRole="button"
        testID="quick-log"
        disabled={!valid || busy}
        onPress={() => {
          Keyboard.dismiss()
          onLog({ weight: load, reps: Number(reps), weightUnit, variant })
        }}
        className={`rounded-xl items-center py-3 ${valid && !busy ? 'bg-emerald-600' : 'bg-zinc-700'}`}>
        <Label className="text-base text-white font-bold">
          {final ? 'Log Set & Finish' : 'Log Set & Rest'}
        </Label>
      </Button>
    </Row>
  )
}
