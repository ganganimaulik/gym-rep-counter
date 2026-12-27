import React from 'react'
import { render, fireEvent, waitFor } from '@testing-library/react-native'
import type { DataHook } from '../../hooks/useData'
import TodaySupplements from '../TodaySupplements'

jest.mock('lucide-react-native', () => ({
  Check: () => null,
  Pill: () => null,
}))

function setup(entries: unknown[] = []) {
  const data = {
    settings: {
      statRemindersSleepEnd: 7,
      supplementSuggestions: [
        {
          name: 'Fish Oil',
          defaultDosage: '1 capsule',
          schedule: 'twice_daily',
          important: true,
        },
      ],
    },
    journalEntries: entries,
    addJournalEntry: jest.fn(),
    updateJournalEntry: jest.fn(),
    saveSettings: jest.fn(),
  }
  return {
    data,
    ...render(
      <TodaySupplements data={data as unknown as DataHook} user={null} ready />,
    ),
  }
}

beforeEach(() => {
  jest.useFakeTimers()
  jest.setSystemTime(new Date(2026, 5, 3, 1))
})
afterEach(() => {
  jest.useRealTimers()
})

test('counts across notes before wake-up and removes only the selected dose', async () => {
  const evening = new Date(2026, 5, 2, 22)
  const other = { name: 'Creatine', dosage: '5g' }
  const { data, getByText, getAllByTestId, queryByTestId } = setup([
    {
      id: 'night',
      note: 'Dinner',
      date: { toDate: () => evening },
      supplements: [other, { name: 'FISH OIL', dosage: '2 capsules' }],
    },
    {
      id: 'day',
      note: 'Lunch',
      date: { toDate: () => new Date(2026, 5, 2, 12) },
      supplements: [{ name: 'fish oil' }],
    },
    {
      id: 'old',
      date: { toDate: () => new Date(2026, 5, 2, 6) },
      supplements: [{ name: 'Iron' }],
    },
  ])
  expect(queryByTestId('today-remove-iron')).toBeNull()
  expect(getByText('All taken')).toBeTruthy()
  fireEvent.press(getAllByTestId('today-remove-fish-oil')[0])
  await waitFor(() =>
    expect(data.updateJournalEntry).toHaveBeenCalledWith(
      'night',
      'Dinner',
      evening,
      null,
      [other],
    ),
  )
})

test('adds the next dose to the existing note without replacing the first', async () => {
  const date = new Date()
  const first = { name: 'Fish Oil', dosage: '2 capsules' }
  const { data, getByTestId } = setup([
    {
      id: 'note',
      note: 'Breakfast',
      date: { toDate: () => date },
      supplements: [first],
    },
  ])
  const log = getByTestId('today-log-fish-oil')
  expect(log).toHaveTextContent(/★/)
  expect(log).toHaveTextContent(/1\/2/)
  fireEvent.press(log)
  fireEvent.press(log)
  await waitFor(() => expect(data.updateJournalEntry).toHaveBeenCalledTimes(1))
  expect(data.updateJournalEntry).toHaveBeenCalledWith(
    'note',
    'Breakfast',
    date,
    null,
    [first, { name: 'Fish Oil', dosage: '1 capsule' }],
  )
})

test('rejects blank names and remembers a new custom supplement', async () => {
  const { data, getByTestId, queryByTestId } = setup()
  fireEvent.press(getByTestId('today-supplement-add'))
  const name = getByTestId('today-supplement-name')
  fireEvent.changeText(name, '  ')
  expect(getByTestId('today-supplement-save')).toBeDisabled()
  fireEvent.changeText(name, ' Iron ')
  fireEvent.press(getByTestId('today-supplement-save'))
  await waitFor(() => expect(queryByTestId('today-supplement-name')).toBeNull())
  expect(data.addJournalEntry).toHaveBeenCalledWith(
    'Logged supplements',
    new Date(),
    null,
    [{ name: 'Iron', dosage: '' }],
  )
  expect(data.saveSettings).toHaveBeenCalledWith(
    {
      ...data.settings,
      supplementSuggestions: [
        ...data.settings.supplementSuggestions,
        { name: 'Iron', defaultDosage: '' },
      ],
    },
    null,
  )
})
