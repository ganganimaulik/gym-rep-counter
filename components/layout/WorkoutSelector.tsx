import React from 'react'
import { View, Text, TouchableOpacity } from 'react-native'
import { styled } from 'nativewind'
import Toast from 'react-native-toast-message'
import { ChevronLeft, ChevronRight, Check, Plus } from 'lucide-react-native'
import WorkoutPicker from '../WorkoutPicker'
import { Workout, Settings } from '../../hooks/useData'

const StyledView = styled(View)
const StyledText = styled(Text)
const StyledTouchableOpacity = styled(TouchableOpacity)

interface SetTrackerProps {
  totalSets: number
  isSetCompleted: (setNumber: number) => boolean
  onSetPress: (setNumber: number) => void
  onSetLongPress: (setNumber: number) => void
  onAddSetPress: () => void
}

const SetTracker: React.FC<SetTrackerProps> = ({
  totalSets,
  isSetCompleted,
  onSetPress,
  onSetLongPress,
  onAddSetPress,
}) => (
  <StyledView className="flex-row justify-end items-center flex-wrap gap-1 max-w-[68%]">
    {Array.from({ length: totalSets }, (_, i) => i + 1).map((setNumber) => {
      const completed = isSetCompleted(setNumber)
      return (
        <StyledTouchableOpacity
          key={setNumber}
          accessibilityRole="button"
          accessibilityLabel={`Set ${setNumber}${completed ? ', completed' : ''}`}
          accessibilityHint="Hold to remove set"
          testID={`set-tracker-button-${setNumber}`}
          onPress={() => onSetPress(setNumber)}
          onLongPress={() => onSetLongPress(setNumber)}
          activeOpacity={0.7}
          className={`w-9 h-9 rounded-full justify-center items-center ${
            completed
              ? 'bg-emerald-500 shadow-md shadow-emerald-500/20'
              : 'bg-zinc-800 border border-zinc-700'
          }`}>
          {completed ? (
            <Check color="white" size={16} strokeWidth={3} />
          ) : (
            <StyledText className="text-zinc-400 text-xs font-black">
              {setNumber}
            </StyledText>
          )}
        </StyledTouchableOpacity>
      )
    })}
    <StyledTouchableOpacity
      accessibilityRole="button"
      accessibilityLabel="Add set"
      testID="add-set-button"
      onPress={onAddSetPress}
      activeOpacity={0.7}
      className="w-9 h-9 rounded-full justify-center items-center bg-zinc-900 border border-dashed border-zinc-600">
      <Plus color="#a1a1aa" size={16} strokeWidth={3} />
    </StyledTouchableOpacity>
  </StyledView>
)

interface WorkoutSelectorProps {
  workouts: Workout[]
  currentWorkout: Workout | null
  currentExerciseIndex: number
  settings: Settings
  selectWorkout: (workoutId: string | null) => void
  prevExercise: () => void
  nextExercise: () => void
  isSetCompleted: (exerciseId: string, setNumber: number) => boolean
  activeExerciseId: string | undefined
  totalSets: number
  onAddSet: () => void
  onSetLongPress: (setNumber: number) => void
  jumpToSet: (set: number) => void
  resetSetsFrom: (exerciseId: string, setNumber: number) => void
  arePreviousSetsCompleted: (exerciseId: string, setNumber: number) => boolean
}

const WorkoutSelector: React.FC<WorkoutSelectorProps> = ({
  workouts,
  currentWorkout,
  currentExerciseIndex,
  settings,
  selectWorkout,
  prevExercise,
  nextExercise,
  isSetCompleted,
  activeExerciseId,
  totalSets,
  onAddSet,
  onSetLongPress,
  jumpToSet,
  resetSetsFrom,
  arePreviousSetsCompleted,
}) => {
  return (
    <StyledView className="bg-zinc-900/90 border border-zinc-800/80 rounded-2xl p-2 gap-2">
      <WorkoutPicker
        selectedValue={currentWorkout?.id || null}
        onValueChange={(itemValue) => selectWorkout(itemValue)}
        workouts={workouts}
      />

      {currentWorkout && (
        <StyledView className="px-1">
          <StyledView className="flex-row justify-between items-center">
            <StyledView className="flex-1 mr-2">
              <StyledText className="text-base font-black text-white leading-tight">
                {currentWorkout.exercises[currentExerciseIndex]?.name}
              </StyledText>
            </StyledView>
            <SetTracker
              totalSets={totalSets}
              onAddSetPress={onAddSet}
              onSetLongPress={onSetLongPress}
              isSetCompleted={(setNumber) =>
                isSetCompleted(activeExerciseId ?? '', setNumber)
              }
              onSetPress={(setNumber) => {
                if (activeExerciseId) {
                  if (arePreviousSetsCompleted(activeExerciseId, setNumber)) {
                    resetSetsFrom(activeExerciseId, setNumber)
                    jumpToSet(setNumber)
                  } else {
                    Toast.show({
                      type: 'error',
                      text1: 'Cannot Skip Sets',
                      text2: 'Please complete the previous sets first.',
                    })
                  }
                }
              }}
            />
          </StyledView>

          <StyledView className="flex-row justify-between items-center mt-1">
            <StyledText className="text-xs font-bold text-zinc-400">
              Exercise {currentExerciseIndex + 1} of{' '}
              {currentWorkout.exercises.length}
            </StyledText>
            <StyledText className="text-xs font-black text-indigo-400">
              Target:{' '}
              {currentWorkout.exercises[currentExerciseIndex]?.reps ??
                settings.maxReps}{' '}
              Reps
            </StyledText>
          </StyledView>
        </StyledView>
      )}

      {currentWorkout && (
        <StyledView className="flex-row justify-between gap-x-3">
          <StyledTouchableOpacity
            onPress={prevExercise}
            disabled={currentExerciseIndex === 0}
            activeOpacity={0.7}
            className={`min-h-[44px] rounded-xl flex-1 items-center justify-center flex-row ${
              currentExerciseIndex === 0
                ? 'bg-zinc-950/40 opacity-40'
                : 'bg-zinc-800 border border-zinc-700'
            }`}>
            <ChevronLeft
              color={currentExerciseIndex === 0 ? '#52525b' : 'white'}
              size={18}
            />
            <StyledText
              className={`text-xs font-bold ml-1 ${currentExerciseIndex === 0 ? 'text-zinc-600' : 'text-white'}`}>
              Previous
            </StyledText>
          </StyledTouchableOpacity>
          <StyledTouchableOpacity
            onPress={nextExercise}
            disabled={
              currentExerciseIndex >= currentWorkout.exercises.length - 1
            }
            activeOpacity={0.7}
            className={`min-h-[44px] rounded-xl flex-1 items-center justify-center flex-row ${
              currentExerciseIndex >= currentWorkout.exercises.length - 1
                ? 'bg-zinc-950/40 opacity-40'
                : 'bg-zinc-800 border border-zinc-700'
            }`}>
            <StyledText
              className={`text-xs font-bold mr-1 ${
                currentExerciseIndex >= currentWorkout.exercises.length - 1
                  ? 'text-zinc-600'
                  : 'text-white'
              }`}>
              Next
            </StyledText>
            <ChevronRight
              color={
                currentExerciseIndex >= currentWorkout.exercises.length - 1
                  ? '#52525b'
                  : 'white'
              }
              size={18}
            />
          </StyledTouchableOpacity>
        </StyledView>
      )}
    </StyledView>
  )
}

export default React.memo(WorkoutSelector)
