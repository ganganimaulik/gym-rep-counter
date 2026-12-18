import React, { useState } from 'react'
import { render, fireEvent } from '@testing-library/react-native'
import EquipmentPicker from '../EquipmentPicker'
import { emptyEquipment, selection } from '../../../utils/equipment'

function Workout() {
  const [equipment, save] = useState(emptyEquipment)
  const [variants, update] = useState<string[]>([])
  const exercise = {
    id: 'press',
    name: 'Chest press',
    sets: 3,
    reps: 10,
    variants,
  }
  return (
    <EquipmentPicker
      equipment={equipment}
      save={save}
      exercise={exercise}
      current={selection(equipment, exercise)}
      addVariant={(name) => update([...variants, name])}
      disabled={false}
    />
  )
}
it('restores the last variation and machine for each gym and keeps sharing per variation', () => {
  const ui = render(<Workout />)
  function add(type: string, name: string) {
    fireEvent.press(ui.getByText(type + ' ▾'))
    fireEvent.changeText(ui.getByLabelText('New ' + type.toLowerCase()), name)
    fireEvent.press(ui.getByText('Add'))
  }
  add('Gym', 'West')
  add('Variation', 'Machine press')
  add('Machine', 'Blue')
  add('Gym', 'East')
  expect(ui.getByText('Standard')).toBeTruthy()
  add('Variation', 'Dumbbell press')
  fireEvent.press(ui.getByText('Variation ▾'))
  const toggle = () => ui.getByLabelText('Share history across gyms')
  expect(toggle().props.value).toBe(true)
  fireEvent(toggle(), 'valueChange', false)
  expect(toggle().props.value).toBe(false)
  fireEvent.press(ui.getByText('Gym ▾'))
  fireEvent.press(ui.getByText('West'))
  expect(ui.getByText('Blue')).toBeTruthy()
  expect(ui.getByText('Machine press')).toBeTruthy()
  fireEvent.press(ui.getByText('Variation ▾'))
  fireEvent.press(ui.getByText('Dumbbell press'))
  expect(ui.queryByText('Blue')).toBeNull()
  fireEvent.press(ui.getByText('Variation ▾'))
  expect(toggle().props.value).toBe(false)
})
