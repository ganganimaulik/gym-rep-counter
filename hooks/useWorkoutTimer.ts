import { useState, useRef, useCallback, useEffect, useMemo } from 'react'
import * as Speech from 'expo-speech'
import {
  bgSetTimeout,
  bgClearTimeout,
  enableBackgroundExecution,
} from '../utils/backgroundTimer'
import { useSharedValue, runOnJS, SharedValue } from 'react-native-reanimated'
import { Settings, Exercise } from './useData'
import { AudioHandler } from './useAudio'
import { restAlertsEnabled } from '../utils/reminderPreferences'
import { Platform } from 'react-native'
import {
  startWorkoutActivity,
  updateWorkoutActivity,
  stopWorkoutActivity,
} from '../utils/workoutActivity'
import {
  scheduleRestEndNotification,
  cancelRestEndNotification,
} from '../utils/restNotification'
import { resolveExerciseTiming } from '../utils/exerciseTiming'

// Constants
const PHASES = {
  STOPPED: 'stopped',
  COUNTDOWN: 'countdown',
  CONCENTRIC: 'concentric',
  ECCENTRIC: 'eccentric',
  REST: 'rest',
} as const

type Phase = (typeof PHASES)[keyof typeof PHASES]

const PHASE_DISPLAY: Record<string, string> = {
  [PHASES.CONCENTRIC]: 'Concentric',
  [PHASES.ECCENTRIC]: 'Eccentric',
  [PHASES.REST]: 'Rest',
}

// Interfaces
interface UIState {
  isExerciseComplete: boolean
  isRunning: boolean
  isPaused: boolean
  phase: string
  isRestComplete: boolean
}

interface WorkoutState {
  rep: number
  set: number
  phase: Phase
  phaseStart: number
  remainingTime: number
  lastSpokenSecond: number
  isJumping: boolean
  setStartTime: number // Timestamp when the current set started (after countdown)
  restTargetAnnounced: boolean // "Rest target reached" fired for the current rest period
  isPostExerciseRest: boolean // Resting after final set of exercise
}

export interface WorkoutTimerHook {
  currentRep: SharedValue<number>
  currentSet: SharedValue<number>
  isRunning: boolean
  isPaused: boolean
  isResting: boolean
  isRestComplete: boolean
  phase: string
  statusText: SharedValue<string>
  isExerciseComplete: boolean
  startWorkout: () => void
  pauseWorkout: () => void
  stopWorkout: () => void
  runNextSet: () => void
  jumpToRep: (rep: number) => void
  jumpToSet: (set: number) => void
  setStatusText: (text: string) => void
  resetExerciseCompleteFlag: () => void
  restAfterQuickSet: (set: number) => void
  continueToNextPhase: () => void
  addCountdownTime: () => void
  endSet: () => void
}

interface OnSetCompleteDetails {
  exerciseId: string
  reps: number
  set: number
  startTime: number // Unix timestamp when the set started
  endTime: number // Unix timestamp when the set ended (rest timer starts)
}

// Hook
export function useWorkoutTimer(
  globalSettings: Settings,
  handlers: AudioHandler,
  activeExercise: Exercise | undefined,
  onSetComplete: (details: OnSetCompleteDetails) => void,
  startingSet: number,
  nextExerciseName: string = '',
  lastSetSummaryFor: (setNumber: number) => string = () => '',
): WorkoutTimerHook {
  const { queueSpeak, speakEccentric } = handlers

  // Every duration below reads from the active exercise's overrides, falling
  // back to the global settings — so switching exercises switches the get
  // ready / rest / rep tempos with it. Identity-stable when the exercise
  // overrides nothing, which keeps the callbacks below from churning.
  const settings = useMemo(
    () => resolveExerciseTiming(globalSettings, activeExercise),
    [globalSettings, activeExercise],
  )

  useEffect(() => {
    enableBackgroundExecution()
  }, [])

  const displayRep = useSharedValue(0)
  const displaySet = useSharedValue(1)
  const statusText = useSharedValue('Press Start')

  const [ui, setUI] = useState<UIState>({
    isExerciseComplete: false,
    isRunning: false,
    isPaused: false,
    phase: '',
    isRestComplete: false,
  })
  const updateUI = useCallback(
    (patch: Partial<UIState>) => setUI((prev) => ({ ...prev, ...patch })),
    [],
  )

  const wState = useRef<WorkoutState>({
    rep: 0,
    set: startingSet,
    phase: PHASES.STOPPED,
    phaseStart: Date.now(),
    remainingTime: 0,
    lastSpokenSecond: -1,
    isJumping: false,
    setStartTime: 0,
    restTargetAnnounced: false,
    isPostExerciseRest: false,
  })

  // Each resume starts a shorter segment. Pause subtracts only the time
  // spent in that segment, even when the same phase is paused repeatedly.
  const segmentDurationMs = useRef(0)
  const timeoutRef = useRef<number | null>(null)
  const audioTimeoutRef = useRef<number | null>(null)
  // Refs to break circular dependency between startConcentric and startEccentric
  const startConcentricRef = useRef<() => void>(() => {})
  const startEccentricRef = useRef<() => void>(() => {})
  // Track previous exercise ID. Initialize to a sentinel value to ensure
  // initial mount triggers the reset (undefined !== activeExercise?.id on first render if exercise exists)
  const prevExerciseIdRef = useRef<string | undefined | null>(null)

  const clearTimer = useCallback((stopSpeech = true) => {
    if (timeoutRef.current != null) {
      try {
        bgClearTimeout(timeoutRef.current)
      } catch {
        /* ignore */
      }
      timeoutRef.current = null
    }
    if (audioTimeoutRef.current != null) {
      try {
        bgClearTimeout(audioTimeoutRef.current)
      } catch {
        /* ignore */
      }
      audioTimeoutRef.current = null
    }
    if (stopSpeech) {
      Speech.stop()
    }
  }, [])

  const schedule = useCallback(
    (ms: number, cb: () => void, stopSpeech = true) => {
      clearTimer(stopSpeech)
      const id = bgSetTimeout(() => {
        timeoutRef.current = null
        cb()
      }, ms)
      timeoutRef.current = id
    },
    [clearTimer],
  )

  const [restTarget, setRestTarget] = useState(0)
  const startRest = useCallback(() => {
    // If we have existing elapsed time (from a pause), use it.
    // Otherwise start from 0.
    // wState.current.remainingTime holds the "elapsed" time in the rest phase context if paused?
    // Actually, in the other phases, remainingTime is "remaining".
    // Let's redefine remainingTime for REST phase to be "elapsed time" or just calculate elapsed from phaseStart.
    // Simpler: Just track phaseStart. If paused, we need to adjust phaseStart.

    // Let's follow the existing pattern:
    // When paused, `remainingTime` is saved.
    // For REST, let's treat `remainingTime` as "amount of rest already taken" if we resume.
    // So if clean start, remainingTime = 0.

    // WAIT. The previous logic used remainingTime as "time left".
    // I need to be careful with `pauseWorkout` which assumes remainingTime is "time left" for all phases.
    // Let's see `pauseWorkout`. It calculates `duration - elapsed`.
    // I should probably change `pauseWorkout` for REST phase too.

    // Let's stick to modifying `startRest` first, then check `pauseWorkout`.

    const initialElapsed =
      wState.current.remainingTime > 0 ? wState.current.remainingTime / 1000 : 0
    wState.current.remainingTime = 0 // Reset this as we are consuming it.

    // A fresh rest period (not a resume from pause) resets the announcement
    // guard so the target can fire again for this rest.
    if (initialElapsed === 0) {
      wState.current.restTargetAnnounced = false
    }

    wState.current.phase = PHASES.REST
    // Adjust phaseStart so that (Date.now() - phaseStart) equals initialElapsed
    wState.current.phaseStart = Date.now() - initialElapsed * 1000
    setRestTarget(wState.current.phaseStart + settings.restSeconds * 1000)
    wState.current.lastSpokenSecond = -1

    // We need to track if we have already spoken the "Rest Complete" message for this session
    // to avoid speaking it blindly if we resume after the target.
    // But `lastSpokenSecond` can handle that if we set it correctly.

    const tick = () => {
      const elapsed = (Date.now() - wState.current.phaseStart) / 1000
      const whole = Math.floor(elapsed)
      const remaining = Math.max(0, settings.restSeconds - whole)
      statusText.value = `Rest: ${remaining}s`

      // Use >= (not ===): if the JS timer is throttled (e.g. app backgrounded)
      // a tick can land past the target second and the exact match never fires.
      if (
        whole >= settings.restSeconds &&
        !wState.current.restTargetAnnounced
      ) {
        wState.current.restTargetAnnounced = true
        updateUI({ isRestComplete: true })
        queueSpeak(`Rest target reached.`, {
          priority: true,
        })
      }

      // Keep checking every second
      schedule(1000 - (Date.now() % 1000), tick, false)
    }
    tick()
  }, [settings, queueSpeak, schedule, statusText, updateUI])

  const fullReset = useCallback(() => {
    clearTimer()
    wState.current = {
      rep: 0,
      set: 1,
      phase: PHASES.STOPPED,
      phaseStart: Date.now(),
      remainingTime: 0,
      lastSpokenSecond: -1,
      isJumping: false,
      setStartTime: 0,
      restTargetAnnounced: false,
      isPostExerciseRest: false,
    }
    displayRep.value = 0
    displaySet.value = 1
    updateUI({
      isRunning: false,
      isPaused: false,
      phase: '',
      isRestComplete: false,
    })
    statusText.value = 'Press Start'
  }, [clearTimer, displayRep, displaySet, updateUI, statusText])

  const finishExercise = useCallback(() => {
    fullReset()
    updateUI({
      isExerciseComplete: true,
    })
    statusText.value = 'Exercise Complete!'
    // Must come after fullReset(), whose clearTimer() stops speech.
    queueSpeak('Set complete.', { priority: true })
  }, [fullReset, updateUI, statusText, queueSpeak])

  const continueToNextPhase = useCallback(() => {
    const maxSets = activeExercise?.sets ?? settings.maxSets

    if (wState.current.isPostExerciseRest) {
      finishExercise()
      return
    }

    const nextSet = wState.current.set + 1

    if (nextSet > maxSets) {
      wState.current.isPostExerciseRest = true
      wState.current.rep = 0
      displaySet.value = maxSets
      displayRep.value = 0

      updateUI({
        isRunning: false,
        isPaused: false,
        phase: PHASE_DISPLAY[PHASES.REST],
        isRestComplete: false,
      })
      queueSpeak(`Set complete. Rest now.`, {
        priority: true,
      })
      startRest()
    } else {
      wState.current.set = nextSet
      wState.current.rep = 0
      displaySet.value = nextSet
      displayRep.value = 0

      updateUI({
        isRunning: false,
        isPaused: false,
        phase: PHASE_DISPLAY[PHASES.REST],
        isRestComplete: false,
      })
      queueSpeak(`Set complete. Rest now.`, {
        priority: true,
      })
      startRest()
    }
  }, [
    settings,
    activeExercise,
    finishExercise,
    updateUI,
    displayRep,
    displaySet,
    queueSpeak,
    startRest,
  ])

  const stopWorkout = useCallback(() => {
    clearTimer()
    wState.current.phase = PHASES.STOPPED
    wState.current.rep = 0
    wState.current.remainingTime = 0
    wState.current.isJumping = false
    wState.current.isPostExerciseRest = false
    displayRep.value = 0
    updateUI({
      isRunning: false,
      isPaused: false,
      phase: '',
      isRestComplete: false,
    })
    statusText.value = `Press Start for Set ${wState.current.set}`
  }, [clearTimer, displayRep, updateUI, statusText])

  const endSet = useCallback(() => {
    if (wState.current.phase === PHASES.REST) {
      stopWorkout()
      return
    }

    // Guard: prevent duplicate calls (e.g., auto-complete + user tap race)
    if (wState.current.phase === PHASES.STOPPED) {
      return
    }

    // Capture the end time at the moment the set ends
    const endTime = Date.now()

    // If the user ends the set during the countdown, we need to stop the timer.
    if (wState.current.phase === PHASES.COUNTDOWN) {
      clearTimer()
      // The set was ended before the countdown finished, so setStartTime was
      // never recorded (it is only set when the countdown reaches 0). Use
      // endTime as the start time so history can still compute/display the
      // rest time leading up to this set (otherwise startTime is saved as
      // null and the rest badge is hidden).
      wState.current.setStartTime = endTime
      updateUI({
        isRunning: false,
        isPaused: false,
        phase: '',
      })
    } else {
      clearTimer(false)
    }

    // Mark phase as STOPPED before calling onSetComplete to prevent
    // duplicate calls if endSet fires again (e.g., auto-complete + user tap race)
    wState.current.phase = PHASES.STOPPED

    if (activeExercise) {
      onSetComplete({
        exerciseId: activeExercise.id,
        reps: wState.current.rep,
        set: wState.current.set,
        startTime: wState.current.setStartTime,
        endTime,
      })
    } else {
      fullReset()
    }
  }, [
    activeExercise,
    onSetComplete,
    clearTimer,
    fullReset,
    stopWorkout,
    updateUI,
  ])

  const startConcentric = useCallback(
    (durationMs = settings.concentricSeconds * 1000) => {
      segmentDurationMs.current = durationMs
      wState.current.remainingTime = 0

      wState.current.phase = PHASES.CONCENTRIC
      wState.current.phaseStart = Date.now()

      const stopSpeechOnClear = false
      schedule(
        durationMs,
        () => {
          updateUI({ phase: PHASE_DISPLAY[PHASES.ECCENTRIC] })
          startEccentricRef.current()
        },
        stopSpeechOnClear,
      )
    },
    [settings, schedule, updateUI],
  )

  const startEccentric = useCallback(
    (durationMs = settings.eccentricSeconds * 1000) => {
      segmentDurationMs.current = durationMs
      const duration = durationMs / 1000
      wState.current.remainingTime = 0

      const { eccentricCountdownEnabled } = settings
      const maxReps = activeExercise?.reps ?? settings.maxReps
      wState.current.phase = PHASES.ECCENTRIC
      wState.current.phaseStart = Date.now()
      wState.current.lastSpokenSecond = -1

      const onPhaseEnd = () => {
        if (wState.current.rep >= maxReps) {
          runOnJS(endSet)()
        } else {
          wState.current.rep += 1
          displayRep.value = wState.current.rep
          setTimeout(() => {
            queueSpeak(String(wState.current.rep))
          }, 150)
          updateUI({ phase: PHASE_DISPLAY[PHASES.CONCENTRIC] })
          startConcentricRef.current()
        }
      }

      schedule(durationMs, onPhaseEnd)

      if (eccentricCountdownEnabled) {
        const audioTick = () => {
          const elapsed = (Date.now() - wState.current.phaseStart) / 1000
          const remaining = duration - elapsed
          const whole = Math.ceil(remaining)

          if (
            remaining > 0 &&
            whole !== wState.current.lastSpokenSecond &&
            whole <= 5
          ) {
            wState.current.lastSpokenSecond = whole
            speakEccentric(String(whole))
          }

          if (remaining > 1) {
            audioTimeoutRef.current = bgSetTimeout(audioTick, 1000)
          }
        }
        audioTick()
      }
    },
    [
      settings,
      speakEccentric,
      queueSpeak,
      schedule,
      updateUI,
      displayRep,
      endSet,
    ],
  )

  // Keep refs in sync with the latest versions
  startConcentricRef.current = startConcentric
  startEccentricRef.current = startEccentric

  const startCountdown = useCallback(
    (durationMs = settings.countdownSeconds * 1000) => {
      segmentDurationMs.current = durationMs
      wState.current.remainingTime = 0

      wState.current.phase = PHASES.COUNTDOWN
      wState.current.phaseStart = Date.now()
      wState.current.lastSpokenSecond = -1
      updateUI({ phase: 'Get Ready' })

      if (!ui.isPaused) {
        queueSpeak('Get ready.', { priority: true })
      }

      const tick = () => {
        const elapsedMs = Date.now() - wState.current.phaseStart
        const remainingMs = durationMs - elapsedMs
        const whole = Math.ceil(remainingMs / 1000)

        statusText.value = `Get Ready… ${Math.max(0, whole)}`

        if (whole > 0 && whole !== wState.current.lastSpokenSecond) {
          wState.current.lastSpokenSecond = whole
          if (whole <= settings.countdownAnnouncementThreshold) {
            queueSpeak(String(whole))
          }
        }

        if (remainingMs <= 0) {
          queueSpeak('Go!', { priority: true })
          wState.current.setStartTime = Date.now() // Record when the set actually starts
          if (!wState.current.isJumping && wState.current.rep === 0) {
            wState.current.rep = 1
            queueSpeak('1')
          }
          displayRep.value = wState.current.rep
          updateUI({
            phase: PHASE_DISPLAY[PHASES.CONCENTRIC],
          })
          statusText.value = 'In Progress'
          startConcentric()
        } else {
          // After a partial second, speak the next number at its boundary.
          schedule(remainingMs % 1000 || 1000, tick, false)
        }
      }
      tick()
    },
    [
      settings,
      ui.isPaused,
      queueSpeak,
      schedule,
      updateUI,
      displayRep,
      statusText,
      startConcentric,
    ],
  )

  const resetInternalState = useCallback(
    (newStartingSet = 1) => {
      wState.current = {
        rep: 0,
        set: newStartingSet,
        phase: PHASES.STOPPED,
        phaseStart: Date.now(),
        remainingTime: 0,
        lastSpokenSecond: -1,
        isJumping: false,
        setStartTime: 0,
        restTargetAnnounced: false,
        isPostExerciseRest: false,
      }
      displayRep.value = 0
      displaySet.value = newStartingSet
    },
    [displayRep, displaySet],
  )

  // A manual set can be logged while the preceding rest is still ticking.
  // Reset its elapsed time and post-exercise flag before arming a fresh rest.
  const restAfterQuickSet = useCallback(
    (set: number) => {
      clearTimer()
      resetInternalState(set)
      continueToNextPhase()
    },
    [clearTimer, resetInternalState, continueToNextPhase],
  )

  // Undo, history edits and late-loaded completions can change the next set
  // without switching exercises. Keep the optional timer aligned while idle.
  useEffect(() => {
    if (
      !ui.isRunning &&
      !ui.phase &&
      !ui.isExerciseComplete &&
      activeExercise &&
      startingSet <= activeExercise.sets &&
      wState.current.set !== startingSet
    ) {
      resetInternalState(startingSet)
      statusText.value = `Press Start for Set ${startingSet}`
    }
  }, [
    activeExercise,
    startingSet,
    ui.isRunning,
    ui.phase,
    ui.isExerciseComplete,
    resetInternalState,
    statusText,
  ])

  const startWorkout = useCallback(() => {
    if (ui.isRunning) return

    if (statusText.value === 'Exercise Complete!') {
      resetInternalState()
    }

    updateUI({
      isExerciseComplete: false,
      isRunning: true,
      isPaused: false,
    })

    wState.current.rep = 0
    displayRep.value = 0
    startCountdown()
  }, [
    ui.isRunning,
    statusText,
    resetInternalState,
    updateUI,
    displayRep,
    startCountdown,
  ])

  const pauseWorkout = useCallback(() => {
    if (!ui.isRunning && wState.current.phase !== PHASES.REST) return

    if (ui.isPaused) {
      updateUI({ isPaused: false })
      queueSpeak('Resuming', { priority: true })

      const remaining = wState.current.remainingTime
      if (wState.current.phase !== PHASES.REST) statusText.value = 'In Progress'
      switch (wState.current.phase) {
        case PHASES.COUNTDOWN:
          startCountdown(remaining)
          break
        case PHASES.CONCENTRIC:
          startConcentric(remaining)
          break
        case PHASES.ECCENTRIC:
          startEccentric(remaining)
          break
        case PHASES.REST:
          startRest()
          break
        default:
          fullReset()
      }
    } else {
      clearTimer(false)
      const elapsed = Date.now() - wState.current.phaseStart

      if (wState.current.phase === PHASES.REST) {
        // For REST, remainingTime will actually store "ELAPSED" time in ms
        // This is a semantic change for this variable for this phase only.
        // In `startRest`, we read it as elapsed.
        wState.current.remainingTime = elapsed
      } else {
        wState.current.remainingTime = Math.max(
          0,
          segmentDurationMs.current - elapsed,
        )
      }

      updateUI({ isPaused: true })
      statusText.value = 'Paused'
      queueSpeak('Paused', { priority: true })
    }
  }, [
    ui.isRunning,
    ui.isPaused,
    updateUI,
    queueSpeak,
    clearTimer,
    statusText,
    startCountdown,
    startConcentric,
    startEccentric,
    startRest,
    fullReset,
  ])

  const jumpToRep = useCallback(
    (rep: number) => {
      clearTimer()
      // Jumping from an idle/rest/countdown state starts the set immediately,
      // skipping the countdown that normally records setStartTime — record it
      // here so history doesn't get a stale start time from the previous set.
      // Mid-set jumps (concentric/eccentric) keep the original start time.
      if (
        wState.current.phase !== PHASES.CONCENTRIC &&
        wState.current.phase !== PHASES.ECCENTRIC
      ) {
        wState.current.setStartTime = Date.now()
      }
      wState.current.rep = rep
      wState.current.isJumping = true
      wState.current.remainingTime = 0
      displayRep.value = rep
      updateUI({
        isRunning: true,
        isPaused: false,
        phase: PHASE_DISPLAY[PHASES.CONCENTRIC],
      })
      queueSpeak(`Rep ${rep}.`, { priority: true })
      startConcentric()
    },
    [clearTimer, displayRep, updateUI, queueSpeak, startConcentric],
  )

  const jumpToSet = useCallback(
    (set: number) => {
      clearTimer()
      wState.current.set = set
      wState.current.rep = 0
      wState.current.isJumping = false
      wState.current.remainingTime = 0
      wState.current.isPostExerciseRest = false
      displaySet.value = set
      displayRep.value = 0
      updateUI({
        isRunning: true,
        isPaused: false,
        phase: '',
        isExerciseComplete: false,
      })
      queueSpeak(`Set ${set}.`, { priority: true })
      startCountdown()
    },
    [clearTimer, displaySet, displayRep, updateUI, queueSpeak, startCountdown],
  )

  const runNextSet = useCallback(() => {
    clearTimer()
    wState.current.isJumping = false
    const maxSets = activeExercise?.sets ?? settings.maxSets
    if (wState.current.isPostExerciseRest || wState.current.set > maxSets) {
      finishExercise()
    } else {
      updateUI({ isRunning: true, isPaused: false })
      startCountdown()
    }
  }, [
    clearTimer,
    activeExercise,
    settings,
    finishExercise,
    updateUI,
    startCountdown,
  ])

  const addCountdownTime = useCallback(() => {
    if (wState.current.phase === PHASES.COUNTDOWN) {
      wState.current.phaseStart += 5000
    }
  }, [])

  useEffect(() => {
    const prevId = prevExerciseIdRef.current
    const currentId = activeExercise?.id
    prevExerciseIdRef.current = currentId

    // Only reset when switching to a different exercise
    if (prevId === currentId) return

    // Rest belongs to the athlete, not to the exercise: switching exercises
    // mid-rest (supersets, a taken machine, reordering on the fly) carries the
    // countdown over instead of restarting it. Handing the elapsed rest to
    // startRest re-anchors phaseStart to the same instant and re-arms the tick,
    // the rest-end notification and the Live Activity against the *new*
    // exercise's restSeconds. Everything set-scoped resets to the new exercise.
    if (activeExercise && wState.current.phase === PHASES.REST) {
      // While paused in rest, remainingTime already holds the elapsed rest
      // (see pauseWorkout) and no timer is pending — keep it frozen.
      const elapsed = ui.isPaused
        ? wState.current.remainingTime
        : Date.now() - wState.current.phaseStart
      // The target is the new exercise's, so re-decide whether it is reached.
      // Suppressing the announcement for an already-passed target keeps a
      // switch from speaking "Rest target reached" a second time.
      const reachedTarget = elapsed / 1000 >= settings.restSeconds

      wState.current.rep = 0
      wState.current.set = startingSet
      wState.current.isJumping = false
      wState.current.setStartTime = 0
      // The new exercise has sets of its own, so this is no longer a rest that
      // ends the exercise — the next start runs its set instead of completing.
      wState.current.isPostExerciseRest = false
      wState.current.restTargetAnnounced = reachedTarget
      wState.current.remainingTime = elapsed
      displayRep.value = 0
      displaySet.value = startingSet
      // phase stays 'Rest' — isResting, the Live Activity and the rest
      // notification all derive rest-ness from it.
      updateUI({ isExerciseComplete: false, isRestComplete: reachedTarget })
      if (!ui.isPaused) startRest()
      return
    }

    clearTimer()
    if (activeExercise) {
      resetInternalState(startingSet)
      updateUI({
        isRunning: false,
        isPaused: false,
        phase: '',
        isExerciseComplete: false,
      })
      statusText.value = `Press Start for Set ${startingSet}`
    } else {
      fullReset()
    }
  }, [
    activeExercise,
    startingSet,
    ui.isPaused,
    settings.restSeconds,
    startRest,
    displayRep,
    displaySet,
    resetInternalState,
    fullReset,
    updateUI,
    statusText,
    clearTimer,
  ])

  const isActivityActiveRef = useRef(false)

  useEffect(() => {
    if (Platform.OS === 'web') return

    const isResting = ui.phase === PHASE_DISPLAY[PHASES.REST]

    if (!activeExercise || (!ui.isRunning && !isResting)) {
      if (isActivityActiveRef.current) {
        stopWorkoutActivity()
        isActivityActiveRef.current = false
      }
      return
    }

    const restStartTimestamp = isResting
      ? wState.current.phaseStart
      : Date.now()
    const restSeconds = settings.restSeconds

    // While paused in rest, remainingTime holds the elapsed rest in ms
    // (see pauseWorkout) — the widget renders a frozen countdown from this.
    const pausedRemainingSeconds =
      ui.isPaused && isResting
        ? Math.max(
            0,
            restSeconds - Math.floor(wState.current.remainingTime / 1000),
          )
        : 0

    const statePayload = {
      exerciseName: activeExercise.name,
      nextExerciseName: nextExerciseName || '',
      // What this set weighed last session — the number the user is deciding
      // on while resting, without unlocking the phone.
      lastSetSummary: lastSetSummaryFor(wState.current.set) || '',
      currentSet: wState.current.set,
      totalSets: activeExercise.sets ?? settings.maxSets,
      reps: activeExercise.reps,
      currentRep: wState.current.rep,
      phase: ui.phase,
      isResting,
      isPaused: ui.isPaused,
      isRestComplete: ui.isRestComplete,
      restSeconds,
      pausedRemainingSeconds,
      restStartTimestamp,
    }

    if (!isActivityActiveRef.current) {
      startWorkoutActivity(statePayload)
      isActivityActiveRef.current = true
    } else {
      updateWorkoutActivity(statePayload)
    }
  }, [
    activeExercise,
    nextExerciseName,
    lastSetSummaryFor,
    // Consecutive manual logs can restart rest with all flags unchanged.
    // A fresh UI state also refreshes the lock-screen set and rest anchor.
    ui,
    settings.restSeconds,
    settings.maxSets,
  ])

  // Apply preference changes to a running rest without restarting the timer.
  // A manual log can start another rest with the same phase and pause flags.
  const restEnabled = restAlertsEnabled(settings)
  const restPending = useRef(false)
  useEffect(() => {
    if (
      !restEnabled ||
      ui.isPaused ||
      ui.phase !== PHASE_DISPLAY[PHASES.REST] ||
      !activeExercise
    ) {
      if (restPending.current) void cancelRestEndNotification()
      restPending.current = false
      return
    }
    const secondsFromNow = (restTarget - Date.now()) / 1000
    if (secondsFromNow <= 0) {
      if (restPending.current) void cancelRestEndNotification()
      restPending.current = false
      return
    }
    restPending.current = true
    void scheduleRestEndNotification({
      secondsFromNow,
      exerciseName: activeExercise.name,
      set: wState.current.set,
      totalSets: activeExercise.sets ?? settings.maxSets,
    })
  }, [
    restEnabled,
    ui.phase,
    ui.isPaused,
    restTarget,
    activeExercise,
    settings.maxSets,
  ])

  // Also clean up on unmount
  useEffect(() => {
    return () => {
      if (isActivityActiveRef.current) {
        stopWorkoutActivity()
      }
      if (Platform.OS !== 'web') {
        cancelRestEndNotification()
      }
    }
  }, [])

  useEffect(() => clearTimer, [clearTimer])

  return useMemo(
    () => ({
      currentRep: displayRep,
      currentSet: displaySet,
      isRunning: ui.isRunning,
      isPaused: ui.isPaused,
      isResting: ui.phase === PHASE_DISPLAY[PHASES.REST],
      isRestComplete: ui.isRestComplete,
      phase: ui.phase,
      statusText,
      isExerciseComplete: ui.isExerciseComplete,
      startWorkout,
      pauseWorkout,
      stopWorkout,
      runNextSet,
      jumpToRep,
      jumpToSet,
      setStatusText: (text: string) => {
        statusText.value = text
      },
      resetExerciseCompleteFlag: () => updateUI({ isExerciseComplete: false }),
      continueToNextPhase,
      restAfterQuickSet,
      addCountdownTime,
      endSet,
    }),
    [
      displayRep,
      displaySet,
      ui,
      statusText,
      startWorkout,
      pauseWorkout,
      stopWorkout,
      runNextSet,
      jumpToRep,
      jumpToSet,
      updateUI,
      continueToNextPhase,
      restAfterQuickSet,
      addCountdownTime,
    ],
  )
}
