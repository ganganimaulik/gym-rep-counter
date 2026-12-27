import React, { useState, useEffect } from 'react'
import {
  View,
  Text,
  TextInput,
  Switch,
  TouchableOpacity,
  ScrollView,
  Keyboard,
  Platform,
} from 'react-native'
import { styled } from 'nativewind'
import Slider from '@react-native-community/slider'
import { GoogleSigninButton } from '@react-native-google-signin/google-signin'
import PwaReload from './PwaReload'
import WebPushSettings from './WebPushSettings'
import Action from './Action'
import { Bell, ChevronRight, Pill } from 'lucide-react-native'
import ManageSupplementsModal from './ManageSupplementsModal'
import SyncStatus from './SyncStatus'
import UserProfile from './layout/UserProfile'
import { Settings } from '../hooks/useData'
import type { User as FirebaseUser } from 'firebase/auth'
import Toast from 'react-native-toast-message'
import { isValidTimingValue } from '../utils/exerciseTiming'
import NotificationSettings from './NotificationSettings'
import { DEMO_MODE } from '../utils/demoMode'

const StyledView = styled(View)
const StyledText = styled(Text)
const StyledTextInput = styled(TextInput)
const StyledSwitch = styled(Switch)
const StyledTouchableOpacity = styled(TouchableOpacity)
const StyledScrollView = styled(ScrollView)

interface SettingsModalProps {
  timerActive?: boolean
  visible: boolean
  onClose: () => void
  onDirtyChange?: (dirty: boolean) => void
  settings: Settings
  onSave: (settings: Settings) => void
  onGoogleButtonPress: () => void
  user: FirebaseUser | null
  disconnectAccount: () => void
  isSigningIn: boolean
}

const SettingsModal: React.FC<SettingsModalProps> = ({
  timerActive,
  visible,
  onClose,
  onDirtyChange,
  settings,
  onSave,
  onGoogleButtonPress,
  user,
  disconnectAccount,
  isSigningIn,
}) => {
  const [localSettings, setLocalSettings] = useState<Settings>(settings)
  const [managingSupplements, setManagingSupplements] = useState(false)
  const suggestions = localSettings.supplementSuggestions ?? []
  const scheduledCount = suggestions.filter(
    (s) => s.schedule && s.schedule !== 'none',
  ).length

  // Preserve incomplete input such as "1." until the user saves.
  const [concentric, setConcentric] = useState(
    String(settings.concentricSeconds),
  )
  const [eccentric, setEccentric] = useState(String(settings.eccentricSeconds))
  useEffect(() => {
    setConcentric(String(settings.concentricSeconds))
    setEccentric(String(settings.eccentricSeconds))
    setLocalSettings(settings)
  }, [settings])

  const dirty =
    concentric !== String(settings.concentricSeconds) ||
    eccentric !== String(settings.eccentricSeconds) ||
    (Object.keys(localSettings) as (keyof Settings)[]).some(
      (k) => localSettings[k] !== settings[k],
    )
  useEffect(() => {
    onDirtyChange?.(dirty)
  }, [dirty, onDirtyChange])
  const handleSave = () => {
    const next = {
      ...localSettings,
      concentricSeconds: Number(concentric.replace(',', '.')),
      eccentricSeconds: Number(eccentric.replace(',', '.')),
    }
    const keysToValidate: (keyof Settings)[] = [
      'countdownSeconds',
      'countdownAnnouncementThreshold',
      'restSeconds',
      'maxReps',
      'maxSets',
      'concentricSeconds',
      'eccentricSeconds',
    ]

    for (const key of keysToValidate) {
      const val = Number(next[key])
      const phase = key === 'concentricSeconds' || key === 'eccentricSeconds'
      if (
        phase
          ? !isValidTimingValue(key, val)
          : !Number.isSafeInteger(val) || val <= 0
      ) {
        Toast.show({
          type: 'error',
          text1: 'Invalid Inputs',
          text2: phase
            ? 'Rep phases must be between 0.1 and 60 seconds.'
            : 'Enter positive whole numbers for counts and timers.',
        })
        return
      }
    }

    onSave(next)
  }

  const handleValueChange = (key: keyof Settings, value: number | boolean) => {
    setLocalSettings((prev) => ({ ...prev, [key]: value }))
  }

  const formatHour = (hour: number) => {
    const ampm = hour >= 12 ? 'PM' : 'AM'
    const displayHour = hour % 12 === 0 ? 12 : hour % 12
    return `${displayHour}:00 ${ampm}`
  }

  const adjustSleepStart = (amount: number) => {
    const current = localSettings.statRemindersSleepStart ?? 23
    let next = (current + amount) % 24
    if (next < 0) next += 24
    handleValueChange('statRemindersSleepStart', next)
  }

  const adjustSleepEnd = (amount: number) => {
    const current = localSettings.statRemindersSleepEnd ?? 7
    let next = (current + amount) % 24
    if (next < 0) next += 24
    handleValueChange('statRemindersSleepEnd', next)
  }

  if (!visible) return null

  return (
    <StyledView className="flex-1 bg-zinc-950 p-4 w-full max-w-md mx-auto">
      {/* Header */}
      <StyledView className="flex-row justify-between items-center pb-3 border-b border-zinc-900 mb-4">
        <StyledText className="text-2xl font-black text-white">
          SETTINGS
        </StyledText>
        <StyledTouchableOpacity
          accessibilityRole="button"
          onPress={onClose}
          className="py-3 px-2">
          <StyledText className="font-semibold text-indigo-300">
            Back to Today
          </StyledText>
        </StyledTouchableOpacity>
      </StyledView>

      <StyledScrollView
        className="flex-1"
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: 16 }}>
        <StyledView className="space-y-4">
          {/* User Profile Card */}
          {user ? (
            <StyledView className="mb-2">
              <UserProfile user={user} disconnectAccount={disconnectAccount} />
            </StyledView>
          ) : (
            <StyledView className="bg-zinc-900 border border-zinc-800 p-4 rounded-2xl mb-2 items-center shadow-xl">
              <StyledText className="text-sm font-black text-zinc-400 tracking-wider uppercase mb-3 text-center">
                Sync Account
              </StyledText>
              {DEMO_MODE ? (
                <StyledText className="text-xs text-zinc-400 text-center">
                  Google sign-in is off in this demo. In the app it backs up
                  your workouts and logs and syncs them across your devices.
                </StyledText>
              ) : Platform.OS === 'web' ? (
                <StyledView className="space-y-2 items-center">
                  <StyledTouchableOpacity
                    className="bg-zinc-950 border border-zinc-800 rounded-xl px-6 py-3 flex-row items-center justify-center w-[220px]"
                    onPress={onGoogleButtonPress}
                    disabled={isSigningIn}>
                    <StyledText className="text-white font-bold text-sm">
                      {isSigningIn ? 'Signing in...' : 'Sign in with Google'}
                    </StyledText>
                  </StyledTouchableOpacity>
                  {process.env.EXPO_PUBLIC_USE_FIREBASE_EMULATOR === 'true' && (
                    <StyledTouchableOpacity
                      testID="mock-login-button"
                      className="bg-zinc-950 border border-indigo-900 rounded-xl px-6 py-3 flex-row items-center justify-center w-[220px]"
                      onPress={async () => {
                        if (process.env.EXPO_PUBLIC_PLAYWRIGHT === '1') {
                          const win = window as unknown as {
                            setMockUser?: (user: {
                              uid: string
                              email: string
                              displayName: string
                            }) => void
                          }
                          if (
                            typeof window !== 'undefined' &&
                            win.setMockUser
                          ) {
                            win.setMockUser({
                              uid: 'test-user',
                              email: 'test@example.com',
                              displayName: 'Test User',
                            })
                          }
                          return
                        }
                        const {
                          signInWithEmailAndPassword,
                          createUserWithEmailAndPassword,
                        } = await import('firebase/auth')
                        const { auth } = await import('../utils/firebase')
                        try {
                          await signInWithEmailAndPassword(
                            auth,
                            'test@example.com',
                            'password123',
                          )
                        } catch {
                          try {
                            await createUserWithEmailAndPassword(
                              auth,
                              'test@example.com',
                              'password123',
                            )
                          } catch (createErr) {
                            console.error('Mock Sign In failed', createErr)
                          }
                        }
                      }}>
                      <StyledText className="text-indigo-400 font-bold text-sm">
                        Mock Sign In
                      </StyledText>
                    </StyledTouchableOpacity>
                  )}
                </StyledView>
              ) : (
                <GoogleSigninButton
                  style={{ width: 220, height: 52 }}
                  size={GoogleSigninButton.Size.Wide}
                  color={GoogleSigninButton.Color.Dark}
                  onPress={onGoogleButtonPress}
                  disabled={isSigningIn}
                />
              )}
            </StyledView>
          )}

          {/* Sync Status Info */}
          <SyncStatus user={user} />

          <PwaReload timerActive={timerActive} unsaved={dirty} />

          {/* Interval Settings Grid */}
          <StyledView className="bg-zinc-900 border border-zinc-800 rounded-2xl p-4 shadow-xl">
            <StyledText className="text-xs font-black text-zinc-400 tracking-widest uppercase mb-4">
              Timer Intervals
            </StyledText>

            <StyledText className="text-zinc-400 text-sm mb-3">
              Choose how many final seconds of the Get Ready countdown are
              spoken aloud.
            </StyledText>
            <StyledView className="grid grid-cols-2 gap-4">
              <StyledView>
                <StyledText className="text-xs font-bold text-zinc-400 ">
                  Countdown (s)
                </StyledText>
                <StyledTextInput
                  testID="setting-countdown"
                  className="mt-1.5 w-full bg-zinc-950 border border-zinc-800 rounded-xl p-3 text-white text-sm font-bold"
                  keyboardType="number-pad"
                  returnKeyType="done"
                  onSubmitEditing={Keyboard.dismiss}
                  value={String(localSettings.countdownSeconds)}
                  onChangeText={(text) =>
                    handleValueChange('countdownSeconds', Number(text))
                  }
                />
              </StyledView>

              <StyledView>
                <StyledText className="text-xs font-bold text-zinc-400 ">
                  Speak final (s)
                </StyledText>
                <StyledTextInput
                  testID="setting-announcement"
                  className="mt-1.5 w-full bg-zinc-950 border border-zinc-800 rounded-xl p-3 text-white text-sm font-bold"
                  keyboardType="number-pad"
                  returnKeyType="done"
                  onSubmitEditing={Keyboard.dismiss}
                  value={String(localSettings.countdownAnnouncementThreshold)}
                  onChangeText={(text) =>
                    handleValueChange(
                      'countdownAnnouncementThreshold',
                      Number(text),
                    )
                  }
                />
              </StyledView>

              <StyledView>
                <StyledText className="text-xs font-bold text-zinc-400 ">
                  Rest Timer (s)
                </StyledText>
                <StyledTextInput
                  testID="setting-rest"
                  className="mt-1.5 w-full bg-zinc-950 border border-zinc-800 rounded-xl p-3 text-white text-sm font-bold"
                  keyboardType="number-pad"
                  returnKeyType="done"
                  onSubmitEditing={Keyboard.dismiss}
                  value={String(localSettings.restSeconds)}
                  onChangeText={(text) =>
                    handleValueChange('restSeconds', Number(text))
                  }
                />
              </StyledView>

              <StyledView>
                <StyledText className="text-xs font-bold text-zinc-400 ">
                  Max Reps Limit
                </StyledText>
                <StyledTextInput
                  testID="setting-max-reps"
                  className="mt-1.5 w-full bg-zinc-950 border border-zinc-800 rounded-xl p-3 text-white text-sm font-bold"
                  keyboardType="number-pad"
                  returnKeyType="done"
                  onSubmitEditing={Keyboard.dismiss}
                  value={String(localSettings.maxReps)}
                  onChangeText={(text) =>
                    handleValueChange('maxReps', Number(text))
                  }
                />
              </StyledView>

              <StyledView>
                <StyledText className="text-xs font-bold text-zinc-400 ">
                  Max Sets Limit
                </StyledText>
                <StyledTextInput
                  testID="setting-max-sets"
                  className="mt-1.5 w-full bg-zinc-950 border border-zinc-800 rounded-xl p-3 text-white text-sm font-bold"
                  keyboardType="number-pad"
                  returnKeyType="done"
                  onSubmitEditing={Keyboard.dismiss}
                  value={String(localSettings.maxSets)}
                  onChangeText={(text) =>
                    handleValueChange('maxSets', Number(text))
                  }
                />
              </StyledView>

              <StyledView>
                <StyledText className="text-xs font-bold text-zinc-400 ">
                  Concentric (s)
                </StyledText>
                <StyledTextInput
                  testID="setting-concentric"
                  className="mt-1.5 w-full bg-zinc-950 border border-zinc-800 rounded-xl p-3 text-white text-sm font-bold"
                  keyboardType="decimal-pad"
                  returnKeyType="done"
                  onSubmitEditing={Keyboard.dismiss}
                  value={concentric}
                  onChangeText={setConcentric}
                />
              </StyledView>

              <StyledView className="col-span-2">
                <StyledText className="text-xs font-bold text-zinc-400 ">
                  Eccentric Duration (s)
                </StyledText>
                <StyledTextInput
                  testID="setting-eccentric"
                  className="mt-1.5 w-full bg-zinc-950 border border-zinc-800 rounded-xl p-3 text-white text-sm font-bold"
                  keyboardType="decimal-pad"
                  returnKeyType="done"
                  onSubmitEditing={Keyboard.dismiss}
                  value={eccentric}
                  onChangeText={setEccentric}
                />
              </StyledView>

              <StyledView className="col-span-2 flex-row justify-between items-center py-2.5 border-t border-zinc-800/40 mt-2">
                <StyledText className="text-xs font-bold text-zinc-400 ">
                  Eccentric Voice Count
                </StyledText>
                <StyledSwitch
                  testID="toggle-eccentric-voice"
                  value={localSettings.eccentricCountdownEnabled}
                  onValueChange={(value) =>
                    handleValueChange('eccentricCountdownEnabled', value)
                  }
                  trackColor={{ false: '#27272a', true: '#6366f1' }}
                  thumbColor={
                    localSettings.eccentricCountdownEnabled
                      ? '#a5b4fc'
                      : '#71717a'
                  }
                />
              </StyledView>
            </StyledView>
          </StyledView>

          {/* Sound Preferences Card */}
          <StyledView className="bg-zinc-900 border border-zinc-800 rounded-2xl p-4 shadow-xl">
            <StyledText className="text-xs font-black text-zinc-400 tracking-widest uppercase mb-4">
              Volume Settings
            </StyledText>
            <StyledView className="flex-row items-center space-x-4">
              <Slider
                style={{ flex: 1 }}
                minimumValue={0}
                maximumValue={1}
                step={0.05}
                value={localSettings.volume}
                onValueChange={(value) => handleValueChange('volume', value)}
                minimumTrackTintColor="#6366f1"
                maximumTrackTintColor="#27272a"
                thumbTintColor="#6366f1"
              />
              <StyledText className="text-sm font-black w-12 text-right text-zinc-300">
                {`${Math.round(localSettings.volume * 100)}%`}
              </StyledText>
            </StyledView>
          </StyledView>

          <StyledTouchableOpacity
            testID="settings-manage-supplements"
            accessibilityRole="button"
            accessibilityLabel="Manage Supplements"
            onPress={() => setManagingSupplements(true)}
            className="flex-row items-center gap-3 bg-zinc-900 border border-zinc-800 rounded-2xl p-4 shadow-xl">
            <Pill color="#818cf8" size={20} />
            <StyledView className="flex-1">
              <StyledText className="text-sm font-bold text-white">
                Manage Supplements
              </StyledText>
              <StyledText className="text-xs text-zinc-400 mt-1">
                {suggestions.length} on list · {scheduledCount} scheduled
              </StyledText>
            </StyledView>
            <ChevronRight color="#a1a1aa" size={18} />
          </StyledTouchableOpacity>

          {/* Notification Preferences Card */}
          <StyledView className="bg-zinc-900 border border-zinc-800 rounded-2xl p-4 shadow-xl">
            <StyledView className="flex-row justify-between items-center mb-4">
              <StyledText className="text-xs font-black text-zinc-400 tracking-widest uppercase">
                Notifications
              </StyledText>
              <Bell color="#818cf8" size={14} />
            </StyledView>
            {Platform.OS === 'web' && !DEMO_MODE && (
              <WebPushSettings key={user?.uid} uid={user?.uid} />
            )}
            <NotificationSettings
              settings={localSettings}
              onChange={setLocalSettings}
            />
            <StyledView className="border-t border-zinc-800/40 mt-3 pt-3 space-y-3">
              <StyledText className="text-xs font-black text-zinc-400 tracking-widest uppercase mb-1">
                Manual Sleep Settings
              </StyledText>
              <StyledText className="text-xs text-zinc-400 mb-2">
                Automatic times follow quiet hours. Wake-up starts a new journal
                day.
              </StyledText>

              {/* Bedtime */}
              <StyledView className="flex-row justify-between items-center bg-zinc-950/60 p-3 rounded-xl border border-zinc-800/40">
                <StyledText className="text-sm font-bold text-zinc-400">
                  Quiet Start (Bedtime)
                </StyledText>
                <StyledView className="flex-row items-center">
                  <StyledTouchableOpacity
                    testID="sleep-start-minus"
                    onPress={() => adjustSleepStart(-1)}
                    className="w-8 h-8 rounded-lg bg-zinc-800 border border-zinc-700 items-center justify-center">
                    <StyledText className="text-white font-bold text-lg">
                      -
                    </StyledText>
                  </StyledTouchableOpacity>
                  <StyledText
                    testID="sleep-start-text"
                    className="text-sm font-black text-white w-20 text-center">
                    {formatHour(localSettings.statRemindersSleepStart ?? 23)}
                  </StyledText>
                  <StyledTouchableOpacity
                    testID="sleep-start-plus"
                    onPress={() => adjustSleepStart(1)}
                    className="w-8 h-8 rounded-lg bg-zinc-800 border border-zinc-700 items-center justify-center">
                    <StyledText className="text-white font-bold text-lg">
                      +
                    </StyledText>
                  </StyledTouchableOpacity>
                </StyledView>
              </StyledView>

              {/* Wake up */}
              <StyledView className="flex-row justify-between items-center bg-zinc-950/60 p-3 rounded-xl border border-zinc-800/40">
                <StyledText className="text-sm font-bold text-zinc-400">
                  Quiet End (Wake-up)
                </StyledText>
                <StyledView className="flex-row items-center">
                  <StyledTouchableOpacity
                    testID="sleep-end-minus"
                    onPress={() => adjustSleepEnd(-1)}
                    className="w-8 h-8 rounded-lg bg-zinc-800 border border-zinc-700 items-center justify-center">
                    <StyledText className="text-white font-bold text-lg">
                      -
                    </StyledText>
                  </StyledTouchableOpacity>
                  <StyledText
                    testID="sleep-end-text"
                    className="text-sm font-black text-white w-20 text-center">
                    {formatHour(localSettings.statRemindersSleepEnd ?? 7)}
                  </StyledText>
                  <StyledTouchableOpacity
                    testID="sleep-end-plus"
                    onPress={() => adjustSleepEnd(1)}
                    className="w-8 h-8 rounded-lg bg-zinc-800 border border-zinc-700 items-center justify-center">
                    <StyledText className="text-white font-bold text-lg">
                      +
                    </StyledText>
                  </StyledTouchableOpacity>
                </StyledView>
              </StyledView>
            </StyledView>
          </StyledView>
        </StyledView>
      </StyledScrollView>
      <StyledView className="pt-2 gap-2">
        {dirty && (
          <StyledText className="text-amber-400 text-center text-sm">
            Unsaved changes
          </StyledText>
        )}
        <Action onPress={handleSave}>Save Changes</Action>
      </StyledView>
      {managingSupplements && (
        <ManageSupplementsModal
          suggestions={suggestions}
          dayRolloverHour={localSettings.statRemindersSleepEnd ?? 7}
          onChange={(supplementSuggestions) =>
            setLocalSettings((prev) => ({ ...prev, supplementSuggestions }))
          }
          saveHint="Tap Save Changes in Settings when you’re done."
          onClose={() => setManagingSupplements(false)}
        />
      )}
    </StyledView>
  )
}

export default SettingsModal
