import React, { useState, useEffect } from 'react'
import { Text, View, TouchableOpacity } from 'react-native'
import { styled } from 'nativewind'
import { disablePush, enablePush, optedIn, pushSupport } from '../utils/webPush'

const Box = styled(View)
const Label = styled(Text)
const Button = styled(TouchableOpacity)

export default function WebPushSettings({ uid }: { uid?: string }) {
  const [enabled, setEnabled] = useState(optedIn(uid))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [ready, setReady] = useState(false)
  const reason = pushSupport()
  useEffect(() => {
    if (!reason) navigator.serviceWorker.ready.then(() => setReady(true))
  }, [reason])
  async function toggle() {
    if (!uid || busy) return
    setBusy(true)
    setError('')
    try {
      if (enabled) await disablePush()
      else await enablePush(uid)
      setEnabled(!enabled)
    } catch {
      setError(
        'Could not update notifications. Check permissions and your connection, then try again.',
      )
    } finally {
      setBusy(false)
    }
  }
  const hint =
    reason ||
    (!uid
      ? 'Sign in with Google to enable push notifications.'
      : !ready
        ? 'Open the installed app or deployed site to enable notifications.'
        : 'Get rest, daily stats, supplement and journal alerts on this device. Enabling sends a test notification.')
  return (
    <Box className="mb-4" testID="web-push">
      <Label className="text-sm font-bold text-zinc-300">
        Push notifications
      </Label>
      <Label className="text-xs text-zinc-400 mt-1">{hint}</Label>
      {uid && (enabled || (!reason && ready)) && (
        <Button
          testID="toggle-web-push"
          accessibilityRole="button"
          disabled={busy}
          onPress={toggle}
          className="py-2.5">
          <Label className="text-sm font-bold text-indigo-400">
            {busy
              ? 'Updating…'
              : enabled
                ? 'Disable notifications'
                : 'Enable notifications'}
          </Label>
        </Button>
      )}
      {error && (
        <Label accessibilityRole="alert" className="text-xs text-red-400">
          {error}
        </Label>
      )}
    </Box>
  )
}
