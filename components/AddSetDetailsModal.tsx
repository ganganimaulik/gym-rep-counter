import Action from './Action'
import React, { useMemo, useState } from 'react'
import {
  Modal,
  ScrollView,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  Keyboard,
  Platform,
  KeyboardAvoidingView,
  SafeAreaView,
} from 'react-native'
import { BlurView } from 'expo-blur'
import { styled } from 'nativewind'
import type { WeightUnit } from '../declarations'

const StyledView = styled(View)
const StyledText = styled(Text)
const StyledTextInput = styled(TextInput)
const StyledTouchableOpacity = styled(TouchableOpacity)
const StyledBlurView = styled(BlurView)
const StyledKeyboardAvoidingView = styled(KeyboardAvoidingView)
const StyledSafeAreaView = styled(SafeAreaView)

interface AddSetDetailsModalProps {
  visible: boolean
  onClose: () => void
  onSubmit: (
    reps: number,
    weight: number,
    weightUnit: WeightUnit,
    variant?: string,
  ) => void
  initialReps: number
  exerciseName?: string
  locationForVariant?: (variant?: string) => string
  // Default unit for this exercise (from the routine config); the user can
  // still switch units for an individual set.
  defaultWeightUnit?: WeightUnit
  // Variants configured on the exercise (e.g. ["Standing", "Sitting"]).
  variants?: string[]
  // Variant this exercise's last set was logged with, preselected so a run of
  // sets on the same variant doesn't need re-picking.
  defaultVariant?: string
}

const AddSetDetailsModal: React.FC<AddSetDetailsModalProps> = ({
  visible,
  onClose,
  onSubmit,
  initialReps,
  exerciseName,
  locationForVariant,
  defaultWeightUnit = 'kg',
  variants,
  defaultVariant,
}) => {
  // A remembered variant the exercise no longer offers must not be
  // preselected: no chip would render for it, so it would ride along invisibly
  // onto the saved set. Resolving to a string (not the array) also keeps the
  // reset effect below from re-firing on an identity-only prop change.
  const initialVariant = useMemo(
    () =>
      defaultVariant && variants?.includes(defaultVariant)
        ? defaultVariant
        : undefined,
    [defaultVariant, variants],
  )

  const [reps, setReps] = useState(initialReps.toString())
  const [weight, setWeight] = useState('')
  const [weightUnit, setWeightUnit] = useState<WeightUnit>(defaultWeightUnit)
  const [variant, setVariant] = useState<string | undefined>(initialVariant)
  const [isSubmitting, setIsSubmitting] = useState(false)

  const handleSubmit = () => {
    if (isSubmitting) return
    const repsNum = parseInt(reps, 10)
    const weightNum = parseFloat(weight) || 0 // Default to 0 if weight is not entered
    if (!isNaN(repsNum)) {
      setIsSubmitting(true)
      // The parent hides the modal once the set is saved; calling onClose here
      // as well would trigger the dismiss path and log the set twice.
      onSubmit(repsNum, weightNum, weightUnit, variant)
      setWeight('') // Reset for next time
    }
  }

  // Reset per-set state when the modal opens (or when its defaults change
  // while open). Reps resets here too so a remembered rep count is shown every
  // time and a previous edit doesn't linger across opens.
  React.useEffect(() => {
    if (visible) {
      setIsSubmitting(false)
      setReps(initialReps.toString())
      setWeight('')
      setWeightUnit(defaultWeightUnit)
      setVariant(initialVariant)
    }
  }, [visible, defaultWeightUnit, initialReps, initialVariant])

  return (
    <Modal
      animationType={Platform.OS === 'web' ? 'none' : 'slide'}
      transparent={true}
      visible={visible}
      onRequestClose={onClose}>
      <StyledBlurView intensity={20} tint="dark" className="flex-1">
        <StyledSafeAreaView className="flex-1">
          <StyledKeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
            className="flex-1 justify-end items-center">
            <ScrollView
              style={{ width: '100%', flexGrow: 0 }}
              contentContainerStyle={{ alignItems: 'center' }}
              keyboardShouldPersistTaps="handled">
              <StyledView className="bg-zinc-900 p-5 rounded-t-2xl w-full max-w-md">
                <StyledText
                  className={`text-white text-2xl font-bold text-center ${exerciseName ? 'mb-1' : 'mb-4'}`}>
                  Set Complete
                </StyledText>
                {exerciseName ? (
                  <StyledText
                    className="text-indigo-400 text-lg font-semibold mb-4 text-center"
                    testID="set-complete-exercise-name">
                    {exerciseName}
                  </StyledText>
                ) : null}
                {!!locationForVariant?.(variant) && (
                  <StyledText className="text-center text-zinc-300 mb-3">
                    {locationForVariant(variant)}
                  </StyledText>
                )}
                {variants && variants.length > 0 ? (
                  <>
                    <StyledText className="text-zinc-300 mb-2">
                      Variant
                    </StyledText>
                    <StyledView className="flex-row flex-wrap gap-2 mb-4">
                      {variants.map((v) => (
                        <StyledTouchableOpacity
                          key={v}
                          testID={`variant-option-${v}`}
                          onPress={() =>
                            setVariant((prev) => (prev === v ? undefined : v))
                          }
                          activeOpacity={0.7}
                          className={`px-3 py-2 rounded-xl border ${
                            variant === v
                              ? 'bg-indigo-600 border-indigo-500'
                              : 'bg-zinc-950 border border-zinc-800 border-gray-600'
                          }`}>
                          <StyledText
                            className={`text-sm font-semibold ${
                              variant === v ? 'text-white' : 'text-zinc-300'
                            }`}>
                            {v}
                          </StyledText>
                        </StyledTouchableOpacity>
                      ))}
                    </StyledView>
                  </>
                ) : null}
                <StyledText className="text-zinc-300 mb-2">Reps</StyledText>
                <StyledTextInput
                  className="bg-zinc-950 border border-zinc-800 text-white p-3 rounded-xl mb-4 text-lg"
                  keyboardType="number-pad"
                  value={reps}
                  onChangeText={setReps}
                  returnKeyType="done"
                  onSubmitEditing={Keyboard.dismiss}
                  testID="reps-input"
                />
                <StyledView className="flex-row justify-between items-center mb-2">
                  <StyledText className="text-zinc-300">
                    Weight ({weightUnit})
                  </StyledText>
                  <StyledView className="flex-row bg-zinc-950 border border-zinc-800 rounded-xl overflow-hidden">
                    {(['kg', 'plates'] as WeightUnit[]).map((unit) => (
                      <StyledTouchableOpacity
                        key={unit}
                        testID={`weight-unit-${unit}`}
                        onPress={() => setWeightUnit(unit)}
                        activeOpacity={0.7}
                        className={`px-3 py-3 ${
                          weightUnit === unit ? 'bg-indigo-600' : ''
                        }`}>
                        <StyledText
                          className={`text-xs font-bold uppercase ${
                            weightUnit === unit ? 'text-white' : 'text-gray-400'
                          }`}>
                          {unit}
                        </StyledText>
                      </StyledTouchableOpacity>
                    ))}
                  </StyledView>
                </StyledView>
                <StyledTextInput
                  className="bg-zinc-950 border border-zinc-800 text-white p-3 rounded-xl mb-4 text-lg"
                  keyboardType="decimal-pad"
                  value={weight}
                  onChangeText={setWeight}
                  returnKeyType="done"
                  onSubmitEditing={Keyboard.dismiss}
                  autoFocus={true}
                  testID="weight-input"
                />
                <Action onPress={handleSubmit} disabled={isSubmitting}>
                  {isSubmitting ? 'Saving...' : 'Save'}
                </Action>
              </StyledView>
            </ScrollView>
          </StyledKeyboardAvoidingView>
        </StyledSafeAreaView>
      </StyledBlurView>
    </Modal>
  )
}

export default AddSetDetailsModal
