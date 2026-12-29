import React from 'react'
import { render, fireEvent, waitFor, act } from '@testing-library/react-native'
import { getPermissionsAsync } from 'expo-notifications'
import { Linking, Platform } from 'react-native'
import SettingsModal from '../SettingsModal'

const mockSignInWithEmailAndPassword = jest.fn()
const mockCreateUserWithEmailAndPassword = jest.fn()

// Overrides the global firebase/auth mock so the emulator "Mock Sign In" flow,
// which dynamically imports these two functions, is observable.
jest.mock('firebase/auth', () => ({
  getReactNativePersistence: jest.fn(),
  initializeAuth: jest.fn(),
  getAuth: jest.fn(),
  signInWithEmailAndPassword: (...args: unknown[]) =>
    mockSignInWithEmailAndPassword(...args),
  createUserWithEmailAndPassword: (...args: unknown[]) =>
    mockCreateUserWithEmailAndPassword(...args),
}))

jest.mock('@react-native-community/datetimepicker', () => 'DateTimePicker')

// Mock dependencies
jest.mock('lucide-react-native', () => {
  return new Proxy(
    {},
    {
      get: () => () => null,
    },
  )
})

jest.mock('expo-blur', () => ({
  BlurView: ({ children }: any) => children,
}))

jest.mock('@react-native-community/slider', () => {
  const { View } = require('react-native')
  return View
})

jest.mock('react-native-toast-message', () => {
  const mockToast = () => null
  mockToast.show = jest.fn()
  mockToast.hide = jest.fn()
  return mockToast
})

describe('SettingsModal', () => {
  const defaultSettings = {
    volume: 0.8,
    countdownSeconds: 5,
    restSeconds: 90,
    maxReps: 12,
    maxSets: 4,
    concentricSeconds: 2,
    eccentricSeconds: 3,
    eccentricCountdownEnabled: true,
    countdownAnnouncementThreshold: 15,
  }

  const mockOnSave = jest.fn()
  const mockOnGoogleButtonPress = jest.fn()
  const mockDisconnectAccount = jest.fn()

  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('reports unsaved edits and clears the warning when the original value returns', () => {
    const dirty = jest.fn()
    const ui = render(
      <SettingsModal
        visible
        settings={defaultSettings}
        onClose={jest.fn()}
        onDirtyChange={dirty}
        onSave={mockOnSave}
        onGoogleButtonPress={mockOnGoogleButtonPress}
        user={null}
        disconnectAccount={mockDisconnectAccount}
        isSigningIn={false}
      />,
    )
    const input = ui.getByTestId('setting-rest')
    fireEvent.changeText(input, '55')
    expect(dirty).toHaveBeenLastCalledWith(true)
    expect(ui.getByText('Unsaved changes')).toBeTruthy()
    fireEvent.changeText(input, '90')
    expect(dirty).toHaveBeenLastCalledWith(false)
    expect(ui.queryByText('Unsaved changes')).toBeNull()
  })

  it('renders pre-filled settings values', () => {
    const { getByTestId } = render(
      <SettingsModal
        visible={true}
        onClose={jest.fn()}
        settings={defaultSettings}
        onSave={mockOnSave}
        onGoogleButtonPress={mockOnGoogleButtonPress}
        user={null}
        disconnectAccount={mockDisconnectAccount}
        isSigningIn={false}
      />,
    )

    // Inputs should be prefilled
    expect(getByTestId('setting-countdown').props.value).toBe('5')
    expect(getByTestId('setting-rest').props.value).toBe('90')
    expect(getByTestId('setting-concentric').props.value).toBe('2')
    expect(getByTestId('setting-eccentric').props.value).toBe('3')
  })

  it('validates settings and saves correct values on save press', async () => {
    const { getByText, getByTestId } = render(
      <SettingsModal
        visible={true}
        onClose={jest.fn()}
        settings={defaultSettings}
        onSave={mockOnSave}
        onGoogleButtonPress={mockOnGoogleButtonPress}
        user={null}
        disconnectAccount={mockDisconnectAccount}
        isSigningIn={false}
      />,
    )

    // Modify rest seconds and concentric duration
    fireEvent.changeText(getByTestId('setting-rest'), '60')
    fireEvent.changeText(getByTestId('setting-concentric'), '1')

    // Save settings
    fireEvent.press(getByText('Save Changes'))

    await waitFor(() => {
      expect(mockOnSave).toHaveBeenCalledWith({
        ...defaultSettings,
        restSeconds: 60,
        concentricSeconds: 1,
      })
    })
  })

  it('shows error toast and rejects saving when inputs are invalid/non-numeric', async () => {
    const Toast = require('react-native-toast-message')
    const { getByText, getByTestId } = render(
      <SettingsModal
        visible={true}
        onClose={jest.fn()}
        settings={defaultSettings}
        onSave={mockOnSave}
        onGoogleButtonPress={mockOnGoogleButtonPress}
        user={null}
        disconnectAccount={mockDisconnectAccount}
        isSigningIn={false}
      />,
    )

    // Input invalid string
    fireEvent.changeText(getByTestId('setting-rest'), 'abc')
    fireEvent.press(getByText('Save Changes'))

    expect(mockOnSave).not.toHaveBeenCalled()
    expect(Toast.show).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'error',
        text1: 'Invalid Inputs',
      }),
    )
  })

  it('calls auth callbacks correctly when user is not logged in', () => {
    const { getByTestId } = render(
      <SettingsModal
        visible={true}
        onClose={jest.fn()}
        settings={defaultSettings}
        onSave={mockOnSave}
        onGoogleButtonPress={mockOnGoogleButtonPress}
        user={null} // not logged in
        disconnectAccount={mockDisconnectAccount}
        isSigningIn={false}
      />,
    )

    // Press Sign In button
    const googleButton = getByTestId('google-signin-btn')
    fireEvent.press(googleButton)

    expect(mockOnGoogleButtonPress).toHaveBeenCalled()
  })

  it('calls disconnect account callback when user is logged in', () => {
    const { getByTestId } = render(
      <SettingsModal
        visible={true}
        onClose={jest.fn()}
        settings={defaultSettings}
        onSave={mockOnSave}
        onGoogleButtonPress={mockOnGoogleButtonPress}
        user={{ uid: 'test-user', email: 'user@test.com' } as any} // logged in
        disconnectAccount={mockDisconnectAccount}
        isSigningIn={false}
      />,
    )

    // Press Disconnect button
    const disconnectButton = getByTestId('disconnect-button')
    fireEvent.press(disconnectButton)

    expect(mockDisconnectAccount).toHaveBeenCalled()
  })

  // Renders with defaultSettings plus any overrides, returning the RNTL result.
  const renderModal = (
    overrides: Record<string, unknown> = {},
    props: Record<string, unknown> = {},
  ) =>
    render(
      <SettingsModal
        visible={true}
        onClose={jest.fn()}
        settings={{ ...defaultSettings, ...overrides } as any}
        onSave={mockOnSave}
        onGoogleButtonPress={mockOnGoogleButtonPress}
        user={null}
        disconnectAccount={mockDisconnectAccount}
        isSigningIn={false}
        {...props}
      />,
    )

  it('keeps a trailing decimal while typing and validates phase limits at save', () => {
    const { getByText, getByTestId } = renderModal()
    const phase = getByTestId('setting-concentric')
    fireEvent.changeText(phase, '1.')
    expect(phase.props.value).toBe('1.')
    fireEvent.changeText(phase, '1.5')
    fireEvent.changeText(getByTestId('setting-eccentric'), '0,1')
    fireEvent.press(getByText('Save Changes'))
    expect(mockOnSave).toHaveBeenCalledWith({
      ...defaultSettings,
      concentricSeconds: 1.5,
      eccentricSeconds: 0.1,
    })
    for (const invalid of ['0.09', '61', 'Infinity', '']) {
      fireEvent.changeText(phase, invalid)
      fireEvent.press(getByText('Save Changes'))
    }
    expect(mockOnSave).toHaveBeenCalledTimes(1)
  })

  describe('visibility', () => {
    it('renders nothing when visible is false', () => {
      const { toJSON, queryByText } = render(
        <SettingsModal
          visible={false}
          onClose={jest.fn()}
          settings={defaultSettings}
          onSave={mockOnSave}
          onGoogleButtonPress={mockOnGoogleButtonPress}
          user={null}
          disconnectAccount={mockDisconnectAccount}
          isSigningIn={false}
        />,
      )

      expect(toJSON()).toBeNull()
      expect(queryByText('SETTINGS')).toBeNull()
    })
  })

  describe('syncing with the settings prop', () => {
    it('adopts a newly supplied settings object', () => {
      const { getByTestId, rerender } = renderModal()
      expect(getByTestId('setting-rest').props.value).toBe('90')

      rerender(
        <SettingsModal
          visible={true}
          onClose={jest.fn()}
          settings={{ ...defaultSettings, restSeconds: 120, maxReps: 20 }}
          onSave={mockOnSave}
          onGoogleButtonPress={mockOnGoogleButtonPress}
          user={null}
          disconnectAccount={mockDisconnectAccount}
          isSigningIn={false}
        />,
      )

      expect(getByTestId('setting-rest').props.value).toBe('120')
      expect(getByTestId('setting-max-reps').props.value).toBe('20')
    })

    it('discards unsaved local edits when the settings prop changes', () => {
      const { getByTestId, rerender } = renderModal()

      fireEvent.changeText(getByTestId('setting-rest'), '45')
      expect(getByTestId('setting-rest').props.value).toBe('45')

      // An external save/sync pushes a fresh object down.
      rerender(
        <SettingsModal
          visible={true}
          onClose={jest.fn()}
          settings={{ ...defaultSettings }}
          onSave={mockOnSave}
          onGoogleButtonPress={mockOnGoogleButtonPress}
          user={null}
          disconnectAccount={mockDisconnectAccount}
          isSigningIn={false}
        />,
      )

      expect(getByTestId('setting-rest').props.value).toBe('90')
    })
  })

  describe('numeric validation', () => {
    const numericFields: [string, string][] = [
      ['setting-countdown', 'countdownSeconds'],
      ['setting-announcement', 'countdownAnnouncementThreshold'],
      ['setting-rest', 'restSeconds'],
      ['setting-max-reps', 'maxReps'],
      ['setting-max-sets', 'maxSets'],
      ['setting-concentric', 'concentricSeconds'],
      ['setting-eccentric', 'eccentricSeconds'],
    ]

    it.each(numericFields)('rejects zero for %s', (testID) => {
      const Toast = require('react-native-toast-message')
      const { getByText, getByTestId } = renderModal()

      fireEvent.changeText(getByTestId(testID), '0')
      fireEvent.press(getByText('Save Changes'))

      expect(mockOnSave).not.toHaveBeenCalled()
      expect(Toast.show).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'error', text1: 'Invalid Inputs' }),
      )
    })

    it.each(numericFields)('rejects a negative value for %s', (testID) => {
      const { getByText, getByTestId } = renderModal()

      fireEvent.changeText(getByTestId(testID), '-5')
      fireEvent.press(getByText('Save Changes'))

      expect(mockOnSave).not.toHaveBeenCalled()
    })

    it('accepts fractional tempo durations', async () => {
      const { getByText, getByTestId } = renderModal()

      fireEvent.changeText(getByTestId('setting-concentric'), '1.5')
      fireEvent.changeText(getByTestId('setting-eccentric'), '2.5')
      fireEvent.press(getByText('Save Changes'))

      await waitFor(() => {
        expect(mockOnSave).toHaveBeenCalledWith(
          expect.objectContaining({
            concentricSeconds: 1.5,
            eccentricSeconds: 2.5,
          }),
        )
      })
    })

    it('reports only once and stops at the first invalid field', () => {
      const Toast = require('react-native-toast-message')
      const { getByText, getByTestId } = renderModal()

      fireEvent.changeText(getByTestId('setting-countdown'), '0')
      fireEvent.changeText(getByTestId('setting-rest'), '0')
      fireEvent.press(getByText('Save Changes'))

      expect(Toast.show).toHaveBeenCalledTimes(1)
    })
  })

  describe('volume', () => {
    it('renders the volume as a whole percentage', () => {
      const { getByText } = renderModal({ volume: 0.8 })

      expect(getByText('80%')).toBeTruthy()
    })

    it('rounds fractional volumes to the nearest percent', () => {
      const { getByText } = renderModal({ volume: 0.756 })

      expect(getByText('76%')).toBeTruthy()
    })

    it('renders muted and full volume ends of the range', () => {
      expect(renderModal({ volume: 0 }).getByText('0%')).toBeTruthy()
      expect(renderModal({ volume: 1 }).getByText('100%')).toBeTruthy()
    })
  })

  describe('eccentric voice countdown toggle', () => {
    it('saves the toggled-off value', async () => {
      const { getByText, getByTestId } = renderModal({
        eccentricCountdownEnabled: true,
      })

      fireEvent(getByTestId('toggle-eccentric-voice'), 'valueChange', false)
      fireEvent.press(getByText('Save Changes'))

      await waitFor(() => {
        expect(mockOnSave).toHaveBeenCalledWith(
          expect.objectContaining({ eccentricCountdownEnabled: false }),
        )
      })
    })

    it('reflects the incoming value', () => {
      const { getByTestId } = renderModal({ eccentricCountdownEnabled: false })

      expect(getByTestId('toggle-eccentric-voice').props.value).toBe(false)
    })
  })

  describe('Manage Supplements', () => {
    const creatine = { name: 'Creatine', defaultDosage: '5g' }

    it('marks just one supplement important without activating or changing its schedule', () => {
      const other = { name: 'Zinc', defaultDosage: '1', schedule: 'daily' }
      const { getByTestId, getByText } = renderModal({
        supplementSuggestions: [creatine, other],
      })
      const press = (id: string) => fireEvent.press(getByTestId(id))
      press('settings-manage-supplements')
      press('manage-supplement-Creatine')
      const toggle = getByTestId('important-supplement-Creatine')
      expect(toggle.props.value).toBe(false)
      fireEvent(toggle, 'valueChange', true)
      expect(getByTestId('manage-supplement-Creatine')).toHaveTextContent(
        /★ Important.*Not Scheduled/,
      )
      press('schedule-option-twice_daily')
      press('close-manage-modal')
      expect(mockOnSave).not.toHaveBeenCalled()
      fireEvent.press(getByText('Save Changes'))
      expect(mockOnSave.mock.calls[0][0].supplementSuggestions).toEqual([
        expect.objectContaining({
          ...creatine,
          schedule: 'twice_daily',
          important: true,
        }),
        other,
      ])
      expect(creatine).not.toHaveProperty('important')
    })

    it('saves a custom interval and ignores invalid edits', () => {
      const { getByTestId, getByText } = renderModal({
        supplementSuggestions: [creatine],
      })
      const press = (id: string) => fireEvent.press(getByTestId(id))
      press('settings-manage-supplements')
      press('manage-supplement-Creatine')
      press('schedule-option-interval')
      expect(getByText('Every 3 days')).toBeTruthy()
      fireEvent(
        getByTestId('schedule-start-date'),
        'change',
        { type: 'set' },
        new Date(2033, 2, 5, 0),
      )
      const input = getByTestId('schedule-interval-days')
      fireEvent.changeText(input, '12')
      for (const invalid of ['', '0', '-2', '1.5', 'abc', '9007199254740992']) {
        fireEvent.changeText(input, invalid)
        expect(getByText('Every 12 days')).toBeTruthy()
      }
      fireEvent(input, 'blur')
      expect(input.props.value).toBe('12')
      press('close-manage-modal')
      fireEvent.press(getByText('Save Changes'))
      expect(mockOnSave.mock.calls[0][0].supplementSuggestions).toEqual([
        {
          ...creatine,
          schedule: 'interval',
          scheduleIntervalDays: 12,
          scheduleStartDate: '2033-03-05',
          scheduleActivatedDate: expect.any(String),
        },
      ])
    })

    it('keeps schedule edits in the settings draft alongside other changes', () => {
      const { getByTestId, getByText } = renderModal({
        notifications: { enabled: false },
        supplementSuggestions: [creatine],
      })
      const press = (id: string) => fireEvent.press(getByTestId(id))
      fireEvent.changeText(getByTestId('setting-rest'), '45')
      press('settings-manage-supplements')
      press('manage-supplement-Creatine')
      press('schedule-option-every_other_day')
      press('schedule-option-interval')
      press('schedule-option-specific_days')
      press('schedule-day-5')
      press('schedule-day-3')
      press('schedule-day-1')
      press('schedule-day-3')
      press('close-manage-modal')
      expect(mockOnSave).not.toHaveBeenCalled()
      expect(getByText('1 on list · 1 scheduled')).toBeTruthy()
      press('settings-manage-supplements')
      expect(getByText('Mon, Fri')).toBeTruthy()
      press('close-manage-modal')
      fireEvent.press(getByText('Save Changes'))
      expect(mockOnSave).toHaveBeenCalledWith({
        ...defaultSettings,
        restSeconds: 45,
        notifications: { enabled: false },
        supplementSuggestions: [
          {
            ...creatine,
            schedule: 'specific_days',
            scheduleDays: [1, 5],
            scheduleActivatedDate: expect.any(String),
          },
        ],
      })
      expect(creatine).not.toHaveProperty('schedule')
    })

    it('can start an empty list and rejects blank or duplicate names', () => {
      const { getByTestId, getByText } = renderModal()
      const press = (id: string) => fireEvent.press(getByTestId(id))
      press('settings-manage-supplements')
      const enterName = (value: string) =>
        fireEvent.changeText(getByTestId('manage-supplement-name'), value)
      enterName('  ')
      expect(getByTestId('manage-confirm-add')).toBeDisabled()
      enterName('  Creatine  ')
      fireEvent.changeText(getByTestId('manage-supplement-dosage'), ' 5g ')
      press('manage-confirm-add')
      press('manage-add-supplement')
      enterName(' CREATINE ')
      expect(getByTestId('manage-confirm-add')).toBeDisabled()
      press('close-manage-modal')
      expect(getByText('Unsaved changes')).toBeTruthy()
      fireEvent.press(getByText('Save Changes'))
      expect(mockOnSave).toHaveBeenCalledWith({
        ...defaultSettings,
        supplementSuggestions: [creatine],
      })
    })

    it('uses the draft wake-up hour for new schedules and clears inactive dates', () => {
      jest.useFakeTimers().setSystemTime(new Date(2026, 5, 15, 7, 30))
      try {
        const { getByTestId, getByText } = renderModal({
          statRemindersSleepEnd: 7,
          supplementSuggestions: [
            creatine,
            {
              name: 'Zinc',
              defaultDosage: '',
              schedule: 'every_other_day',
              scheduleStartDate: '2026-01-01',
              scheduleActivatedDate: '2026-01-01',
            },
          ],
        })
        const press = (id: string) => fireEvent.press(getByTestId(id))
        press('sleep-end-plus')
        press('settings-manage-supplements')
        press('manage-supplement-Creatine')
        press('schedule-option-every_other_day')
        press('manage-supplement-Zinc')
        press('schedule-option-none')
        press('close-manage-modal')
        fireEvent.press(getByText('Save Changes'))
        expect(mockOnSave.mock.calls[0][0].supplementSuggestions).toStrictEqual(
          [
            {
              ...creatine,
              schedule: 'every_other_day',
              scheduleStartDate: '2026-06-14',
              scheduleActivatedDate: '2026-06-14',
            },
            { name: 'Zinc', defaultDosage: '', schedule: 'none' },
          ],
        )
      } finally {
        jest.useRealTimers()
      }
    })
  })

  it('previews supplement times across midnight while editing quiet hours', () => {
    const { getByTestId } = renderModal({
      statRemindersSleepStart: 6,
      statRemindersSleepEnd: 16,
    })
    const times = () => getByTestId('supplement-reminder-times').props.children
    expect(times()).toBe('6:30 PM · 9:00 PM · 11:30 PM · 2:00 AM')
    fireEvent.press(getByTestId('sleep-end-plus'))
    expect(times()).toBe('7:15 PM · 9:30 PM · 11:45 PM · 2:00 AM')
  })

  it('links to device settings if notification permission is blocked', async () => {
    ;(getPermissionsAsync as jest.Mock).mockResolvedValueOnce({
      status: 'denied',
    })
    const open = jest.spyOn(Linking, 'openSettings').mockResolvedValueOnce()
    const { findByTestId } = renderModal()
    fireEvent.press(await findByTestId('open-notification-permissions'))
    expect(open).toHaveBeenCalled()
    open.mockRestore()
  })

  it('keeps individual choices across a master pause and saves them together', () => {
    const { getByTestId, queryByTestId, getByText } = renderModal()
    for (const id of ['supplement', 'journal', 'rest']) {
      fireEvent(getByTestId(`toggle-${id}-reminders`), 'valueChange', false)
    }
    fireEvent(getByTestId('toggle-notifications'), 'valueChange', false)
    expect(queryByTestId('toggle-rest-reminders')).toBeNull()
    fireEvent(getByTestId('toggle-notifications'), 'valueChange', true)
    expect(getByTestId('toggle-rest-reminders').props.value).toBe(false)
    expect(getByTestId('toggle-stat-reminders').props.value).toBe(true)
    fireEvent.press(getByText('Save Changes'))
    expect(mockOnSave).toHaveBeenCalledWith(
      expect.objectContaining({
        notifications: {
          enabled: true,
          supplements: false,
          rest: false,
          journal: false,
        },
      }),
    )
  })

  it('edits and resets individual times without restoring disabled slots', () => {
    const { getByTestId, getByText } = renderModal()
    fireEvent.press(getByTestId('edit-supplement-reminders'))
    fireEvent(getByTestId('toggle-dose2'), 'valueChange', false)
    fireEvent(
      getByTestId('picker-dose1'),
      'change',
      { type: 'set' },
      new Date(2026, 1, 1, 9, 25),
    )
    expect(getByTestId('supplement-reminder-times').props.children).toBe(
      '9:25 AM · 4:00 PM · 7:00 PM',
    )
    fireEvent.press(getByTestId('reset-dose1'))
    expect(getByTestId('supplement-reminder-times').props.children).toBe(
      '10:00 AM · 4:00 PM · 7:00 PM',
    )
    fireEvent.press(getByText('Save Changes'))
    expect(mockOnSave.mock.calls[0][0].notifications.slots).toMatchObject({
      dose1: { minute: null },
      dose2: { enabled: false },
    })
  })

  it('keeps the previous time when an Android time dialog is dismissed', () => {
    const os = Platform.OS
    Platform.OS = 'android'
    try {
      const { getByTestId, queryByTestId } = renderModal()
      fireEvent.press(getByTestId('edit-journal-reminders'))
      fireEvent.press(getByTestId('time-journal'))
      fireEvent(getByTestId('picker-journal'), 'change', { type: 'dismissed' })
      expect(queryByTestId('picker-journal')).toBeNull()
      expect(getByTestId('journal-reminders-times').props.children).toBe(
        '7:00 PM',
      )
    } finally {
      Platform.OS = os
    }
  })

  describe('stat reminders', () => {
    it('defaults to enabled when the setting is absent', () => {
      const { getByTestId } = renderModal()

      expect(getByTestId('toggle-stat-reminders').props.value).toBe(true)
    })

    it('always shows the manual quiet-window controls while reminders are on', () => {
      // The quiet window is user-set only: auto-detection was removed because
      // app-activity timestamps cannot locate a sleep window.
      const { getByTestId, getByText } = renderModal()

      expect(getByText('Manual Sleep Settings')).toBeTruthy()
      expect(getByTestId('sleep-start-text')).toBeTruthy()
      expect(getByTestId('sleep-end-text')).toBeTruthy()
    })

    it('keeps the shared quiet hours accessible with stats off', () => {
      const { getByTestId, queryByTestId } = renderModal()

      fireEvent(getByTestId('toggle-stat-reminders'), 'valueChange', false)

      expect(queryByTestId('sleep-start-text')).toBeTruthy()
      expect(queryByTestId('sleep-end-text')).toBeTruthy()
    })

    it('saves the disabled reminder preference', async () => {
      const { getByText, getByTestId } = renderModal()

      fireEvent(getByTestId('toggle-stat-reminders'), 'valueChange', false)
      fireEvent.press(getByText('Save Changes'))

      await waitFor(() => {
        expect(mockOnSave).toHaveBeenCalledWith(
          expect.objectContaining({ statRemindersEnabled: false }),
        )
      })
    })
  })

  describe('manual sleep window', () => {
    const manual = {}

    it('formats the default bedtime and wake-up hours', () => {
      const { getByTestId } = renderModal(manual)

      expect(getByTestId('sleep-start-text').props.children).toBe('11:00 PM')
      expect(getByTestId('sleep-end-text').props.children).toBe('7:00 AM')
    })

    it('formats midnight as 12:00 AM and noon as 12:00 PM', () => {
      const { getByTestId } = renderModal({
        ...manual,
        statRemindersSleepStart: 0,
        statRemindersSleepEnd: 12,
      })

      expect(getByTestId('sleep-start-text').props.children).toBe('12:00 AM')
      expect(getByTestId('sleep-end-text').props.children).toBe('12:00 PM')
    })

    it('wraps bedtime forward past midnight', () => {
      const { getByTestId } = renderModal({
        ...manual,
        statRemindersSleepStart: 23,
      })

      fireEvent.press(getByTestId('sleep-start-plus'))

      expect(getByTestId('sleep-start-text').props.children).toBe('12:00 AM')
    })

    it('wraps bedtime backward past midnight', () => {
      const { getByTestId } = renderModal({
        ...manual,
        statRemindersSleepStart: 0,
      })

      fireEvent.press(getByTestId('sleep-start-minus'))

      expect(getByTestId('sleep-start-text').props.children).toBe('11:00 PM')
    })

    it('wraps the wake-up hour in both directions', () => {
      const { getByTestId } = renderModal({
        ...manual,
        statRemindersSleepEnd: 0,
      })

      fireEvent.press(getByTestId('sleep-end-minus'))
      expect(getByTestId('sleep-end-text').props.children).toBe('11:00 PM')

      fireEvent.press(getByTestId('sleep-end-plus'))
      expect(getByTestId('sleep-end-text').props.children).toBe('12:00 AM')
    })

    it('saves the adjusted sleep hours', async () => {
      const { getByText, getByTestId } = renderModal({
        ...manual,
        statRemindersSleepStart: 22,
        statRemindersSleepEnd: 6,
      })

      fireEvent.press(getByTestId('sleep-start-plus'))
      fireEvent.press(getByTestId('sleep-end-plus'))
      fireEvent.press(getByText('Save Changes'))

      await waitFor(() => {
        expect(mockOnSave).toHaveBeenCalledWith(
          expect.objectContaining({
            statRemindersSleepStart: 23,
            statRemindersSleepEnd: 7,
          }),
        )
      })
    })
  })

  describe('web sign-in', () => {
    const originalOS = Platform.OS
    const originalEmulator = process.env.EXPO_PUBLIC_USE_FIREBASE_EMULATOR
    const originalPlaywright = process.env.EXPO_PUBLIC_PLAYWRIGHT

    beforeEach(() => {
      Platform.OS = 'web'
    })

    afterEach(() => {
      Platform.OS = originalOS
      process.env.EXPO_PUBLIC_USE_FIREBASE_EMULATOR = originalEmulator
      process.env.EXPO_PUBLIC_PLAYWRIGHT = originalPlaywright
    })

    it('renders a plain web sign-in button instead of the native Google button', () => {
      const { getByText, queryByTestId } = renderModal()

      expect(getByText('Sign in with Google')).toBeTruthy()
      expect(queryByTestId('google-signin-btn')).toBeNull()
    })

    it('triggers the Google sign-in callback', () => {
      const { getByText } = renderModal()

      fireEvent.press(getByText('Sign in with Google'))

      expect(mockOnGoogleButtonPress).toHaveBeenCalled()
    })

    it('shows in-progress copy while signing in', () => {
      const { getByText, queryByText } = renderModal({}, { isSigningIn: true })

      expect(getByText('Signing in...')).toBeTruthy()
      expect(queryByText('Sign in with Google')).toBeNull()
    })

    it('hides the mock sign-in button when the emulator is not enabled', () => {
      process.env.EXPO_PUBLIC_USE_FIREBASE_EMULATOR = 'false'

      const { queryByTestId } = renderModal()

      expect(queryByTestId('mock-login-button')).toBeNull()
    })

    it('shows the mock sign-in button when the emulator is enabled', () => {
      process.env.EXPO_PUBLIC_USE_FIREBASE_EMULATOR = 'true'

      const { getByTestId, getByText } = renderModal()

      expect(getByTestId('mock-login-button')).toBeTruthy()
      expect(getByText('Mock Sign In')).toBeTruthy()
    })

    it('uses the injected Playwright mock user instead of hitting firebase', async () => {
      process.env.EXPO_PUBLIC_USE_FIREBASE_EMULATOR = 'true'
      process.env.EXPO_PUBLIC_PLAYWRIGHT = '1'
      const setMockUser = jest.fn()
      ;(window as unknown as { setMockUser?: unknown }).setMockUser =
        setMockUser

      const { getByTestId } = renderModal()

      await act(async () => {
        fireEvent.press(getByTestId('mock-login-button'))
      })

      expect(setMockUser).toHaveBeenCalledWith({
        uid: 'test-user',
        email: 'test@example.com',
        displayName: 'Test User',
      })
      expect(mockSignInWithEmailAndPassword).not.toHaveBeenCalled()

      delete (window as unknown as { setMockUser?: unknown }).setMockUser
    })

    // The remaining "Mock Sign In" branch (no EXPO_PUBLIC_PLAYWRIGHT set) reaches
    // `await import('firebase/auth')`, which Jest's CJS VM cannot execute without
    // --experimental-vm-modules. That emulator path is covered end-to-end in a real
    // browser instead — see e2e/app.spec.ts ("mock-login-button").
  })
})
