import React from 'react'
import { Text, TouchableOpacity, View } from 'react-native'
import { styled } from 'nativewind'
import { ChevronRight } from 'lucide-react-native'
import MainDisplay from './MainDisplay'
const Button = styled(TouchableOpacity)
const Label = styled(Text)
const Box = styled(View)

type Props = React.ComponentProps<typeof MainDisplay> & {
  name: string
  paused: boolean
  resting: boolean
  open: () => void
}
export default function SessionBar({
  name,
  paused,
  resting,
  open,
  ...timer
}: Props) {
  return (
    <Box className="max-w-md mx-auto w-full px-4 pb-2">
      <Button
        testID="return-to-workout"
        accessibilityRole="button"
        onPress={open}
        className="flex-row items-center bg-indigo-950 rounded-xl px-3 py-2 gap-2">
        <Box className="flex-1">
          <Label numberOfLines={1} className="font-bold text-white">
            {name}
          </Label>
          <Label className="text-indigo-200 text-xs">Return to workout</Label>
        </Box>
        {paused ? (
          <Label className="text-amber-400 font-bold">Paused</Label>
        ) : resting || timer.phase === 'Get Ready' ? (
          <MainDisplay {...timer} compact />
        ) : (
          <Label className="text-indigo-200 font-bold">{timer.phase}</Label>
        )}
        <ChevronRight size={18} color="#a5b4fc" />
      </Button>
    </Box>
  )
}
