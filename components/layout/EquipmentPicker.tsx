import React, { useState } from 'react'
import { Text, View, TextInput, TouchableOpacity, Switch } from 'react-native'
import { styled } from 'nativewind'
import type { Exercise } from '../../hooks/useData'
import {
  choiceKey,
  machineKey,
  movementKey,
  sharesLoad,
  type Equipment,
  type selection,
} from '../../utils/equipment'

const Row = styled(View)
const Label = styled(Text)
const Button = styled(TouchableOpacity)
const Input = styled(TextInput)

export default function EquipmentPicker({
  equipment: e,
  exercise,
  current,
  save,
  addVariant,
  disabled,
}: {
  equipment: Equipment
  exercise: Exercise
  current: ReturnType<typeof selection>
  save: (next: Equipment) => void
  addVariant: (name: string) => void
  disabled: boolean
}) {
  const [panel, open] = useState<'Gym' | 'Variation' | 'Machine' | null>(null)
  const [draft, setDraft] = useState('')
  const { gym, variant, machine } = current
  const key = machineKey(exercise.id, gym, variant)
  const machines = e.machines[key] ?? []
  const options =
    panel === 'Gym'
      ? e.gyms
      : panel === 'Variation'
        ? (exercise.variants ?? [])
        : machines
  const selected =
    panel === 'Gym' ? gym : panel === 'Variation' ? variant : machine
  const name = draft.trim()
  const valid =
    name.length > 0 &&
    !options.some((o) => o.toLowerCase() === name.toLowerCase())
  function choose(value: string, create = false) {
    if (panel === 'Gym')
      save({ ...e, gym: value, gyms: create ? [...e.gyms, value] : e.gyms })
    if (panel === 'Variation') {
      if (create) addVariant(value)
      save({
        ...e,
        variants: { ...e.variants, [choiceKey(exercise.id, gym)]: value },
      })
    }
    if (panel === 'Machine')
      save({
        ...e,
        selected: { ...e.selected, [key]: value },
        machines: create
          ? { ...e.machines, [key]: [...machines, value] }
          : e.machines,
      })
    open(null)
    setDraft('')
  }
  return (
    <Row className="gap-2">
      <Row className="flex-row gap-2">
        {(['Gym', 'Variation', 'Machine'] as const).map((title) => {
          const value =
            title === 'Gym' ? gym : title === 'Variation' ? variant : machine
          return (
            <Button
              key={title}
              accessibilityRole="button"
              accessibilityLabel={title + ': ' + (value || 'Default')}
              accessibilityState={{ expanded: panel === title }}
              disabled={disabled}
              onPress={() => {
                open(panel === title ? null : title)
                setDraft('')
              }}
              className={`flex-1 rounded-xl px-3 py-2 ${panel === title ? 'bg-indigo-900' : 'bg-zinc-900'}`}>
              <Label className="text-xs font-semibold text-zinc-400">
                {title} ▾
              </Label>
              <Label numberOfLines={1} className="font-bold text-white">
                {value ||
                  (title === 'Gym'
                    ? 'Select gym'
                    : title === 'Variation'
                      ? 'Standard'
                      : 'Default')}
              </Label>
            </Button>
          )
        })}
      </Row>
      {panel && !disabled && (
        <Row className="bg-zinc-900 rounded-xl p-3 gap-3">
          <Row className="flex-row flex-wrap gap-2">
            {['', ...options].map((value) => (
              <Button
                key={value}
                accessibilityRole="button"
                accessibilityState={{ selected: value === (selected || '') }}
                onPress={() => choose(value)}
                className={`px-3 py-2 rounded-lg ${value === (selected || '') ? 'bg-indigo-600' : 'bg-zinc-800'}`}>
                <Label className="font-semibold text-white">
                  {value ||
                    (panel === 'Gym'
                      ? 'No gym'
                      : panel === 'Variation'
                        ? 'Standard'
                        : 'Default')}
                </Label>
              </Button>
            ))}
          </Row>
          <Row className="flex-row gap-2">
            <Input
              accessibilityLabel={'New ' + panel.toLowerCase()}
              placeholder={'New ' + panel.toLowerCase()}
              placeholderTextColor="#a1a1aa"
              value={draft}
              maxLength={48}
              onChangeText={setDraft}
              onSubmitEditing={() => valid && choose(name, true)}
              className="bg-zinc-950 text-white flex-1 rounded-lg p-3"
            />
            <Button
              accessibilityRole="button"
              disabled={!valid}
              onPress={() => choose(name, true)}
              className={`px-4 justify-center rounded-lg ${valid ? 'bg-indigo-600' : 'bg-zinc-800'}`}>
              <Label className="text-white font-bold">Add</Label>
            </Button>
          </Row>
          {panel === 'Variation' && (
            <Row className="flex-row items-center gap-2">
              <Label className="flex-1 text-zinc-300">
                Share {variant || exercise.name} history across gyms (default
                machine only)
              </Label>
              <Switch
                accessibilityLabel="Share history across gyms"
                value={sharesLoad(e, current)}
                onValueChange={(value) =>
                  save({
                    ...e,
                    sharing: {
                      ...e.sharing,
                      [movementKey(exercise.id, variant)]: value,
                    },
                  })
                }
              />
            </Row>
          )}
          {panel === 'Machine' && (
            <Label className="text-zinc-400">
              Named machines keep separate weights for this gym and variation.
            </Label>
          )}
          {panel === 'Gym' && !!gym && (
            <Row className="flex-row items-center gap-2">
              <Label className="text-zinc-300 flex-1">
                Treat all untagged history as {gym}
                {e.legacyGym && e.legacyGym !== gym
                  ? ' (currently ' + e.legacyGym + ')'
                  : ''}
              </Label>
              <Switch
                accessibilityLabel="Assign untagged history"
                value={e.legacyGym === gym}
                onValueChange={(value) =>
                  save({ ...e, legacyGym: value ? gym : '' })
                }
              />
            </Row>
          )}
        </Row>
      )}
    </Row>
  )
}
