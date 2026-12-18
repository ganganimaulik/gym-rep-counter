import React from 'react'
import { render, waitFor } from '@testing-library/react-native'
import { WorkoutSummary } from '../FitnessReports'
import type { DataHook } from '../../hooks/useData'

jest.mock('lucide-react-native', () => ({ CheckCircle2: () => null }))

it('groups cleared and missing machines together while keeping named machines separate', async () => {
  const set = {
    workoutId: 'push',
    exerciseId: 'press',
    exerciseName: 'Press',
    gym: 'East',
    date: { toDate: () => new Date(2026, 5, 2, 12) },
    reps: 8,
    weight: 25,
  }
  const data = {
    todaysCompletions: [],
    fetchFullHistory: jest.fn().mockResolvedValue([
      { ...set, id: 'a', set: 1 },
      { ...set, id: 'b', set: 2, machine: '' },
      { ...set, id: 'c', set: 3, machine: 'Blue' },
    ]),
  } as unknown as DataHook
  const screen = render(
    <WorkoutSummary
      data={data}
      user={null}
      today="2026-06-02"
      workout={{ id: 'push', name: 'Push', exercises: [] }}
      openWeekly={jest.fn()}
    />,
  )
  await waitFor(() =>
    expect(screen.getByText('Press · East · Blue')).toBeTruthy(),
  )
  expect(screen.getAllByText('Press · East')).toHaveLength(1)
  expect(screen.getByText(/25 kg × 8\s+·\s+25 kg × 8/)).toBeTruthy()
})
