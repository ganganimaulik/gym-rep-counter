import React from 'react'
import {
  Text,
  TouchableOpacity,
  type TouchableOpacityProps,
} from 'react-native'
import { styled } from 'nativewind'
const Button = styled(TouchableOpacity)
const Label = styled(Text)

export default function Action({
  children,
  secondary,
  ...props
}: TouchableOpacityProps & { children: string; secondary?: boolean }) {
  return (
    <Button
      accessibilityRole="button"
      {...props}
      className={`min-h-[44px] justify-center items-center rounded-xl px-4 py-3 ${secondary ? 'bg-zinc-800' : 'bg-indigo-600'} ${props.disabled ? 'opacity-50' : ''}`}>
      <Label className="text-white font-bold text-base">{children}</Label>
    </Button>
  )
}
