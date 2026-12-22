import React, { useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react-native'
import Toast from 'react-native-toast-message'
import { DEMO_MODE } from '../utils/demoMode'
import {
  Platform,
  Text,
  View,
  TouchableOpacity,
  ActivityIndicator,
} from 'react-native'
import { styled } from 'nativewind'
import { updatePwa, watchPwaUpdates } from '../utils/updatePwa'
import Action from './Action'

const Box = styled(View)
const Label = styled(Text)

const Button = styled(TouchableOpacity)

export default function PwaReload({
  compact,
  timerActive,
  unsaved,
}: {
  compact?: boolean
  timerActive?: boolean
  unsaved?: boolean
}) {
  const blocked = timerActive
    ? 'Finish your timer before reloading.'
    : unsaved
      ? compact
        ? 'Save or clear your check-in before reloading.'
        : 'Save or discard changes before reloading.'
      : undefined
  const [available, setAvailable] = useState(false)
  useEffect(() => {
    if (
      Platform.OS !== 'web' ||
      __DEV__ ||
      DEMO_MODE ||
      !('serviceWorker' in navigator)
    )
      return
    const version = document.querySelector<HTMLMetaElement>(
      'meta[name="pwa-version"]',
    )?.content
    if (!version) return
    return watchPwaUpdates(version, setAvailable)
  }, [])

  const [checking, setChecking] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!checking) return
    if (blocked) {
      setChecking(false)
      return
    }
    // Leaving the screen or editing a field cancels the pending page reload.
    let cancelled = false
    updatePwa(navigator.serviceWorker).then(
      () => {
        if (!cancelled) window.location.reload()
      },
      () => {
        if (cancelled) return
        setChecking(false)
        setError(
          'Could not check for updates. Check your connection and try again.',
        )
      },
    )
    return () => {
      cancelled = true
    }
  }, [checking, blocked])

  useEffect(() => {
    if (compact && error) {
      Toast.show({
        type: 'error',
        text1: 'Could not check for updates',
        text2: 'Check your connection and try again.',
      })
      setError('')
    }
  }, [compact, error])

  if (!available) return null

  function reload() {
    if (!navigator.onLine) {
      setError('Could not check for updates. Reconnect and try again.')
      return
    }
    setError('')
    setChecking(true)
  }

  if (compact)
    return (
      <Button
        testID="pwa-reload"
        accessibilityRole="button"
        accessibilityLabel="Reload"
        accessibilityHint={blocked || 'Get the latest app version'}
        disabled={checking || !!blocked}
        onPress={reload}
        className={`w-11 h-11 mr-2 items-center justify-center rounded-full bg-zinc-900 ${blocked ? 'opacity-50' : ''}`}>
        {checking ? (
          <ActivityIndicator size="small" color="#a5b4fc" />
        ) : (
          <RefreshCw size={20} color="#a5b4fc" />
        )}
      </Button>
    )

  return (
    <Box className="flex-row items-center bg-zinc-900 border border-zinc-800 rounded-2xl p-4 mb-2">
      <Box className="flex-1 pr-4">
        <Label className="text-sm font-bold text-zinc-300">App updates</Label>
        <Label
          className="text-xs text-zinc-400 mt-1"
          accessibilityLiveRegion="polite">
          {blocked || error || 'A new version is ready.'}
        </Label>
      </Box>
      <Action
        secondary
        testID="pwa-reload"
        disabled={checking || !!blocked}
        onPress={reload}>
        {checking ? 'Checking…' : 'Reload'}
      </Action>
    </Box>
  )
}
