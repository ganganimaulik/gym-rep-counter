import React from 'react'
import { render, fireEvent } from '@testing-library/react-native'
import type { WorkoutSet } from '../../../declarations'
import QuickLog from '../QuickLog'

const previous = {
  id: 'previous',
  workoutId: 'w',
  exerciseId: 'press',
  exerciseName: 'Press',
  weight: 60,
  reps: 9,
  set: 1,
  weightUnit: 'kg',
  date: { toDate: () => new Date(2026, 5, 1, 12) },
} as WorkoutSet
const props = {
  exercise: {
    id: 'press',
    name: 'Press',
    sets: 3,
    reps: 12,
    variants: ['Wide'],
  },
  set: 1,
  today: '2026-06-10',
  completions: [],
  recent: [previous],
  onLog: jest.fn(),
  busy: false,
  final: false,
}
beforeEach(() => jest.clearAllMocks())

it('suggests the matching set, keeping units and variants separate', () => {
  const recent: WorkoutSet[] = [
    previous,
    { ...previous, weight: 62.5, set: 2 },
    { ...previous, variant: 'Wide', weight: 50 },
    { ...previous, weightUnit: 'plates', weight: 3 },
  ]
  const screen = render(<QuickLog {...props} recent={recent} set={2} />)
  const weight = () => screen.getByTestId('quick-weight').props.value
  expect(weight()).toBe('62.5')
  fireEvent.press(screen.getByText('Wide'))
  expect(weight()).toBe('50')
  fireEvent.press(screen.getByText('plates'))
  expect(weight()).toBe('')
  fireEvent.press(screen.getByText('Wide'))
  expect(weight()).toBe('3')
  fireEvent.press(screen.getByLabelText('Increase Weight'))
  fireEvent.press(screen.getByTestId('quick-log'))
  expect(props.onLog).toHaveBeenCalledWith({
    weight: 4,
    reps: 9,
    weightUnit: 'plates',
    variant: undefined,
  })
})

it('prefers today and allows bodyweight and decimal edits while rejecting invalid reps', () => {
  const screen = render(
    <QuickLog
      {...props}
      set={2}
      completions={[{ ...previous, weight: 0, reps: 7 }]}
    />,
  )
  expect(screen.getByTestId('quick-weight').props.value).toBe('0')
  expect(screen.getByTestId('quick-reps').props.value).toBe('7')
  fireEvent.changeText(screen.getByTestId('quick-reps'), '1.5')
  fireEvent.press(screen.getByTestId('quick-log'))
  expect(props.onLog).not.toHaveBeenCalled()
  fireEvent.changeText(screen.getByTestId('quick-reps'), '8')
  fireEvent.changeText(screen.getByTestId('quick-weight'), '2,5')
  fireEvent.press(screen.getByTestId('quick-log'))
  expect(props.onLog).toHaveBeenCalledWith(
    expect.objectContaining({ weight: 2.5, reps: 8 }),
  )
})

it('fills untouched fields when history loads without overwriting typed values', () => {
  const screen = render(<QuickLog {...props} recent={[]} />)
  fireEvent.changeText(screen.getByTestId('quick-weight'), '40')
  screen.rerender(<QuickLog {...props} />)
  expect(screen.getByTestId('quick-weight').props.value).toBe('40')
  expect(screen.getByTestId('quick-reps').props.value).toBe('9')
})

it('dismisses the rep suggestion without changing a draft or logging a set', () => {
  const screen = render(
    <QuickLog {...props} exercise={{ ...props.exercise, sets: 1 }} />,
  )
  expect(screen.getByText('Add one rep')).toBeTruthy()
  fireEvent.changeText(screen.getByTestId('quick-weight'), '45')
  fireEvent.press(screen.getByTestId('progression-dismiss'))
  expect(screen.queryByTestId('progression')).toBeNull()
  expect(screen.getByTestId('quick-weight').props.value).toBe('45')
  expect(screen.getByTestId('quick-reps').props.value).toBe('9')
  expect(props.onLog).not.toHaveBeenCalled()
})

it('recalculates on variant changes and clears the applied values on a unit change', () => {
  const screen = render(
    <QuickLog {...props} exercise={{ ...props.exercise, sets: 1 }} />,
  )
  fireEvent.press(screen.getByText('Wide'))
  expect(screen.queryByTestId('progression')).toBeNull()
  fireEvent.press(screen.getByText('Wide'))
  fireEvent.press(screen.getByTestId('progression-apply'))
  expect(screen.getByTestId('quick-reps').props.value).toBe('10')
  fireEvent.press(screen.getByText('plates'))
  expect(screen.queryByTestId('progression')).toBeNull()
  expect(screen.getByTestId('quick-weight').props.value).toBe('')
  expect(screen.getByTestId('quick-reps').props.value).toBe('12')
  expect(props.onLog).not.toHaveBeenCalled()
})
