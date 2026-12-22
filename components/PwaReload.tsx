import React, { useEffect, useState } from 'react'
import { Text, View } from 'react-native'
import { styled } from 'nativewind'
import { updatePwa } from '../utils/updatePwa'
import Action from './Action'

const Box = styled(View)
const Label = styled(Text)

export default function PwaReload({ blocked }: { blocked?: string }) {
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!checking) return
    if (blocked) {
      setChecking(false)
      return
    }
    // Leaving Settings or editing a field cancels the pending page reload.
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

  return (
    <Box className="flex-row items-center bg-zinc-900 border border-zinc-800 rounded-2xl p-4 mb-2">
      <Box className="flex-1 pr-4">
        <Label className="text-sm font-bold text-zinc-300">App updates</Label>
        <Label
          className="text-xs text-zinc-400 mt-1"
          accessibilityLiveRegion="polite">
          {blocked || error || 'Reload to get the latest version.'}
        </Label>
      </Box>
      <Action
        secondary
        testID="pwa-reload"
        disabled={checking || !!blocked}
        onPress={() => {
          if (!navigator.onLine) {
            setError('Could not check for updates. Reconnect and try again.')
            return
          }
          setError('')
          setChecking(true)
        }}>
        {checking ? 'Checking…' : 'Reload'}
      </Action>
    </Box>
  )
}
