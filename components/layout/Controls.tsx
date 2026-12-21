import React from 'react'
import { View, Text, TouchableOpacity } from 'react-native'
import { styled } from 'nativewind'
import {
  Play,
  Pause,
  RotateCcw,
  SkipForward,
  CheckCircle2,
} from 'lucide-react-native'

const StyledView = styled(View)
const StyledText = styled(Text)
const StyledTouchableOpacity = styled(TouchableOpacity)

// Keep icons at full size when the row is tight so only labels give up space
const iconStyle = { flexShrink: 0 }

// The 3-button running row is width-constrained on narrow phones, so size each
// button to its content: the primary action absorbs the slack and never shrinks,
// the secondary buttons give up space first.
const primaryFlex = { flexGrow: 1, flexShrink: 0, flexBasis: 'auto' as const }
const secondaryFlex = { flexGrow: 0, flexShrink: 1, flexBasis: 'auto' as const }

interface ControlsProps {
  quickRest?: boolean
  isRunning: boolean
  isResting: boolean
  isRestComplete: boolean
  isPaused: boolean
  runNextSet: () => void
  startWorkout: () => void
  stopWorkout: () => void
  pauseWorkout: () => void
  endSet: () => void
}

const Controls: React.FC<ControlsProps> = ({
  quickRest,
  isRunning,
  isResting,
  isRestComplete,
  isPaused,
  runNextSet,
  startWorkout,
  stopWorkout,
  pauseWorkout,
  endSet,
}) => {
  const timedRest = isResting && !quickRest
  return (
    <StyledView className="flex-row justify-center items-stretch gap-2 w-full py-2">
      {(() => {
        if (!isRunning) {
          return (
            <StyledTouchableOpacity
              accessibilityRole="button"
              key="start"
              onPress={isResting ? runNextSet : startWorkout}
              activeOpacity={0.8}
              className={`flex-row items-center justify-center py-4 px-6 rounded-2xl flex-1 ${
                timedRest
                  ? isRestComplete
                    ? 'bg-emerald-600'
                    : 'bg-amber-700'
                  : 'bg-indigo-600'
              } shadow-lg shadow-indigo-600/20`}>
              {timedRest ? (
                isRestComplete ? (
                  <>
                    <Play
                      color="white"
                      size={20}
                      fill="white"
                      style={iconStyle}
                    />
                    <StyledText
                      numberOfLines={1}
                      className="text-white text-base font-bold ml-2 tracking-wide uppercase">
                      Start Next Set
                    </StyledText>
                  </>
                ) : (
                  <>
                    <SkipForward color="white" size={20} style={iconStyle} />
                    <StyledText
                      numberOfLines={1}
                      className="text-white text-base font-bold ml-2 tracking-wide uppercase">
                      Skip Rest
                    </StyledText>
                  </>
                )
              ) : (
                <>
                  <Play
                    color="white"
                    size={20}
                    fill="white"
                    style={iconStyle}
                  />
                  <StyledText
                    numberOfLines={1}
                    className="text-white text-base font-bold ml-2 tracking-wide uppercase">
                    Start Rep Timer
                  </StyledText>
                </>
              )}
            </StyledTouchableOpacity>
          )
        }
        if (isPaused) {
          return [
            <StyledTouchableOpacity
              accessibilityRole="button"
              key="resume"
              onPress={pauseWorkout}
              activeOpacity={0.8}
              className="flex-row items-center justify-center py-4 px-4 rounded-2xl flex-[2] bg-emerald-600 shadow-lg shadow-indigo-600/20">
              <Play color="white" size={20} fill="white" style={iconStyle} />
              <StyledText
                numberOfLines={1}
                className="text-white text-base font-bold ml-2 tracking-wide uppercase">
                Resume
              </StyledText>
            </StyledTouchableOpacity>,
            <StyledTouchableOpacity
              accessibilityRole="button"
              key="stop-paused"
              onPress={stopWorkout}
              activeOpacity={0.8}
              className="flex-row items-center justify-center py-4 px-3 rounded-2xl flex-1 bg-zinc-800 border border-zinc-700">
              <RotateCcw color="#ef4444" size={18} style={iconStyle} />
              <StyledText
                numberOfLines={1}
                className="text-red-500 text-sm font-bold ml-1.5 uppercase">
                Reset
              </StyledText>
            </StyledTouchableOpacity>,
          ]
        }
        // isRunning && !isPaused
        return [
          <StyledTouchableOpacity
            accessibilityRole="button"
            key="pause"
            onPress={pauseWorkout}
            activeOpacity={0.8}
            style={secondaryFlex}
            className="flex-row items-center justify-center py-4 px-3 rounded-2xl bg-amber-700 shadow-lg shadow-amber-500/20">
            <Pause color="white" size={18} fill="white" style={iconStyle} />
            <StyledText
              numberOfLines={1}
              className="text-white text-sm font-bold ml-1.5 uppercase">
              Pause
            </StyledText>
          </StyledTouchableOpacity>,
          <StyledTouchableOpacity
            accessibilityRole="button"
            key="end-set"
            onPress={endSet}
            activeOpacity={0.8}
            style={primaryFlex}
            className="flex-row items-center justify-center py-4 px-4 rounded-2xl bg-indigo-600 shadow-lg shadow-indigo-600/20">
            <CheckCircle2 color="white" size={20} style={iconStyle} />
            <StyledText
              numberOfLines={1}
              className="text-white text-base font-bold ml-2 tracking-wide uppercase">
              End Set
            </StyledText>
          </StyledTouchableOpacity>,
          <StyledTouchableOpacity
            accessibilityRole="button"
            key="stop-running"
            onPress={stopWorkout}
            activeOpacity={0.8}
            style={secondaryFlex}
            className="flex-row items-center justify-center py-4 px-3 rounded-2xl bg-zinc-950 border border-zinc-800">
            <RotateCcw color="#ef4444" size={16} style={iconStyle} />
            <StyledText
              numberOfLines={1}
              className="text-red-500 text-[11px] font-bold ml-1 uppercase">
              Reset
            </StyledText>
          </StyledTouchableOpacity>,
        ]
      })()}
    </StyledView>
  )
}

export default React.memo(Controls)
