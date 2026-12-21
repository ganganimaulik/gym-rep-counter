import React, { useState } from 'react'
import { Text, TouchableOpacity, View } from 'react-native'
import { styled } from 'nativewind'
import { ChevronDown, ChevronUp } from 'lucide-react-native'
const Button = styled(TouchableOpacity)
const Label = styled(Text)
const Box = styled(View)

export default function Disclosure({
  title,
  expandedTitle,
  detail,
  children,
  testID,
}: {
  title: string
  expandedTitle?: string
  detail?: string
  children: React.ReactNode
  testID: string
}) {
  const [expanded, toggle] = useState(false)
  const Icon = expanded ? ChevronUp : ChevronDown
  return (
    <Box className="gap-2">
      <Button
        testID={testID}
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={() => toggle(!expanded)}
        className="flex-row items-center bg-zinc-900 rounded-xl px-3 min-h-[44px] py-2 gap-2">
        <Label
          numberOfLines={2}
          className="max-w-[55%] text-zinc-200 font-semibold">
          {expanded && expandedTitle ? expandedTitle : title}
        </Label>
        <Label
          numberOfLines={1}
          className="flex-1 text-right text-indigo-300 font-semibold">
          {detail}
        </Label>
        <Icon size={16} color="#a1a1aa" />
      </Button>
      {expanded && children}
    </Box>
  )
}
