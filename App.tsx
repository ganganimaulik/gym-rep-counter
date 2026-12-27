import 'react-native-gesture-handler'
import {
  configureReanimatedLogger,
  ReanimatedLogLevel,
} from 'react-native-reanimated'

// This is the default configuration for Reanimated
configureReanimatedLogger({
  level: ReanimatedLogLevel.warn,
  strict: false, // Reanimated runs in strict mode by default
})

import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react'
import {
  SafeAreaView,
  Modal,
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  StatusBar,
  AppState,
  AppStateStatus,
  Linking,
  Platform,
} from 'react-native'
import { styled } from 'nativewind'
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake'
import { BarChart3, Dumbbell, CalendarDays, Book } from 'lucide-react-native'
import {
  enableBackgroundExecution,
  disableBackgroundExecution,
} from './utils/backgroundTimer'
import Action from './components/Action'
import Disclosure from './components/layout/Disclosure'
import SessionBar from './components/layout/SessionBar'
import EquipmentPicker from './components/layout/EquipmentPicker'
import {
  emptyEquipment,
  selection,
  choiceKey,
  loadKey,
  locationFields,
  preferenceKey,
} from './utils/equipment'
import { syncSharedExerciseFields } from './utils/exerciseSync'
import { evaluateSetDeletion } from './utils/setDeletion'
import { setupReminders, listenForTodayReminders } from './utils/notifications'
import { buildSupplementReminderSignature } from './utils/supplementSchedule'
import {
  loadSetPreferences,
  recordSetPreference,
} from './utils/exerciseSetPreference'
import type { SetPreference } from './utils/exerciseSetPreference'
import getLocalDateString from './utils/getLocalDateString'
import {
  formatSetSummary,
  resolveSetForNumber,
  selectLastSession,
} from './utils/lastSession'
import type { WorkoutSet } from './declarations'
import type { User as FirebaseUser } from 'firebase/auth'

import { useNetInfo } from '@react-native-community/netinfo'

// Hooks
import { useAuth } from './hooks/useAuth'
import { useData, Settings, Workout, Exercise } from './hooks/useData'
import { useAudio } from './hooks/useAudio'
import { useWorkoutTimer } from './hooks/useWorkoutTimer'

// Components
import { WorkoutSummary, WeeklyReport } from './components/FitnessReports'
import TodayScreen from './components/TodayScreen'
import SettingsModal from './components/SettingsModal'
import WorkoutManagementModal from './components/WorkoutManagementModal'
import WorkoutSelector from './components/layout/WorkoutSelector'
import QuickLog, { type QuickSet } from './components/layout/QuickLog'
import MainDisplay from './components/layout/MainDisplay'
import Controls from './components/layout/Controls'
import RepJumper from './components/layout/RepJumper'
import LastSessionPanel from './components/layout/LastSessionPanel'
import AddSetDetailsModal from './components/AddSetDetailsModal'
import type { WeightUnit } from './declarations'
import Toast from 'react-native-toast-message'
import HistoryScreen from './components/HistoryScreen'
import ProgressScreen from './components/ProgressScreen'
import SplashScreen from './components/SplashScreen'
import JournalScreen from './components/JournalScreen'

const StyledSafeAreaView = styled(SafeAreaView)
const StyledView = styled(View)
const StyledText = styled(Text)
const StyledTouchableOpacity = styled(TouchableOpacity)
const StyledScrollView = styled(ScrollView)

interface CompletedSetData {
  exerciseId: string
  reps: number
  set: number
  startTime: number // Unix timestamp when set started
  endTime: number // Unix timestamp when set ended (rest timer starts)
}

const tabs = [
  { screen: 'today', label: 'Today', Icon: CalendarDays },
  { screen: 'workout', label: 'Workout', Icon: Dumbbell },
  { screen: 'progress', label: 'Progress', Icon: BarChart3 },
  { screen: 'journal', label: 'Journal', Icon: Book },
] as const

type Tab = (typeof tabs)[number]['screen']
type Screen = Tab | 'health' | 'settings' | 'routines' | 'history' | 'weekly'

const parentTab: Record<Screen, Tab> = {
  today: 'today',
  settings: 'today',
  workout: 'workout',
  routines: 'workout',
  progress: 'progress',
  history: 'progress',
  health: 'progress',
  weekly: 'progress',
  journal: 'journal',
}
const workoutSections = [
  { screen: 'workout', label: 'Workout' },
  { screen: 'routines', label: 'Routines' },
] as const
const progressSections = [
  { screen: 'health', label: 'Health' },
  { screen: 'progress', label: 'Trends' },
  { screen: 'history', label: 'History' },
  { screen: 'weekly', label: 'Reports' },
] as const

const App: React.FC = () => {
  // UI State
  const [selectedTab, setCurrentTab] = useState<Screen>()
  const currentTab = selectedTab ?? 'today'
  const lastProgressView = useRef<'health' | 'progress'>('health')
  useEffect(() => {
    if (currentTab === 'health' || currentTab === 'progress')
      lastProgressView.current = currentTab
  }, [currentTab])
  const [settingsDirty, setSettingsDirty] = useState(false)
  const [destination, setDestination] = useState<Screen>()
  const navigate = useCallback(
    (next: Screen) => {
      if (currentTab === 'settings' && settingsDirty) setDestination(next)
      else setCurrentTab(next)
    },
    [currentTab, settingsDirty],
  )
  // Notification handlers stay subscribed while the settings form is edited.
  const navigateRef = useRef(navigate)
  useEffect(() => {
    navigateRef.current = navigate
  }, [navigate])
  const activeTab = parentTab[currentTab]
  const sections =
    activeTab === 'workout'
      ? workoutSections
      : activeTab === 'progress'
        ? progressSections
        : null
  const [addSetModalVisible, setAddSetModalVisible] = useState<boolean>(false)
  const [completedSetData, setCompletedSetData] =
    useState<CompletedSetData | null>(null)

  // Workout State
  const [currentWorkout, setCurrentWorkout] = useState<Workout | null>(null)
  const [currentExerciseIndex, setCurrentExerciseIndex] = useState<number>(0)
  const [workoutsLoaded, setWorkoutsLoaded] = useState<boolean>(false)
  // Set-count adjustments made on the fly ("+" adds, long-press removes),
  // keyed by exercise id. Session-only: never written back to the routine.
  const [setDeltas, setSetDeltas] = useState<Record<string, number>>({})

  // How the user last logged a set per exercise (by id) — weight unit and rep
  // count — so the Set Complete modal defaults to those instead of re-asking
  // the unit and resetting reps each set. Loaded once on mount and updated on
  // every explicit save. See utils/exerciseSetPreference.
  const [setPreferences, setSetPreferences] = useState<
    Record<string, SetPreference>
  >({})

  // Recent sets for the active exercise, newest first — the source for the
  // "Last Time" panel and the last-set line on the Live Activity. Refetched
  // when the exercise or date changes, and after visiting History.
  const [historyStatus, setHistoryStatus] = useState<
    'loading' | 'ready' | 'failed'
  >('loading')
  const [historyAttempt, retryHistory] = useState(0)
  const [recentExerciseSets, setRecentExerciseSets] = useState<WorkoutSet[]>([])

  // Custom Hooks
  const { isConnected } = useNetInfo()
  const dataHook = useData()
  const {
    settings,
    workouts,
    loadSettings,
    saveSettings,
    loadWorkouts,
    saveWorkouts,
    syncUserData,
    setSettings: setDataSettings,
    addHistoryEntry,
    isSetCompleted,
    resetSetsFrom,
    arePreviousSetsCompleted,
    getNextUncompletedSet,
    fetchAllTodaysCompletions,
    syncOfflineQueue,
    fetchWeightLogs,
    fetchCalorieLogs,
    loadTDEEConfig,
    fetchJournalEntries,
    weightLogs,
    calorieLogs,
    journalEntries,
    todaysCompletions,
    saveActiveSession,
    loadActiveSession,
    clearActiveSession,
    clearUserScopedCache,
    activateAccount,
    fetchRecentExerciseSets,
  } = dataHook

  const authGeneration = useRef(0)
  const onAuthSuccess = useCallback(
    async (firebaseUser: FirebaseUser | null) => {
      const generation = ++authGeneration.current
      setWorkoutsLoaded(false)
      await activateAccount(firebaseUser)
      if (generation !== authGeneration.current) return
      const localSettings = await loadSettings()
      const localWorkouts = await loadWorkouts()
      if (generation !== authGeneration.current) return
      if (firebaseUser) {
        await syncUserData(firebaseUser, localSettings, localWorkouts)
      }
      if (generation !== authGeneration.current) return
      await Promise.all([
        fetchWeightLogs(firebaseUser),
        fetchCalorieLogs(firebaseUser),
        loadTDEEConfig(firebaseUser),
        fetchJournalEntries(firebaseUser),
      ])
      if (generation === authGeneration.current) setWorkoutsLoaded(true)
    },
    [
      activateAccount,
      loadSettings,
      loadWorkouts,
      syncUserData,
      fetchWeightLogs,
      fetchCalorieLogs,
      loadTDEEConfig,
      fetchJournalEntries,
    ],
  )

  const {
    user,
    initializing,
    isSigningIn,
    onGoogleButtonPress,
    disconnectAccount,
  } = useAuth(onAuthSuccess, clearUserScopedCache)

  const audioHandler = useAudio(settings)
  const baseExercise = currentWorkout?.exercises[currentExerciseIndex]
  // The exercise as performed this session: routine definition plus any
  // extra sets added on the fly. Everything downstream (timer, set tracker,
  // live activity) sees the bumped set count.
  const activeExercise = useMemo(() => {
    if (!baseExercise) return undefined
    const delta = setDeltas[baseExercise.id] ?? 0
    return delta !== 0
      ? { ...baseExercise, sets: Math.max(1, baseExercise.sets + delta) }
      : baseExercise
  }, [baseExercise, setDeltas])
  const startingSet = activeExercise
    ? getNextUncompletedSet(activeExercise.id)
    : 1

  // Deliberately not memoized: recomputed each render so the panel rolls over
  // to the new day without remounting the app.
  const todayKey = getLocalDateString()

  const activeExerciseId = activeExercise?.id
  // Read through a ref so the fetch below keys on the account *id*: a fresh
  // user object carrying the same uid is the same account, and depending on the
  // object itself would refetch on every render that hands back a new one.
  const userRef = useRef(user)
  userRef.current = user

  const equipment = settings.equipment ?? emptyEquipment
  const current = activeExercise
    ? selection(
        equipment,
        activeExercise,
        setPreferences[activeExercise.id]?.variant,
      )
    : undefined
  const scope = current && loadKey(equipment, current)
  const viewingHistory = currentTab === 'history'
  useEffect(() => {
    if (viewingHistory) return
    if (!activeExerciseId) {
      // Guarded: clearing an already-empty list must not allocate a new array,
      // or this effect re-renders on every run.
      setRecentExerciseSets((prev) => (prev.length === 0 ? prev : []))
      return
    }
    setHistoryStatus('loading')
    setRecentExerciseSets([])
    let cancelled = false
    let cacheMiss = false
    const request =
      equipment !== emptyEquipment || activeExercise?.variants?.length
        ? fetchRecentExerciseSets(
            userRef.current,
            activeExerciseId,
            40,
            (rows, fromCache) => {
              if (cancelled) return true
              // Seeing a third day ensures the two sessions used by progression
              // are complete even when the page ends halfway through a day.
              const matched = rows.filter(
                (s) => loadKey(equipment, s) === scope,
              )
              const latest = selectLastSession(matched, todayKey)
              // Older pages cannot fill gaps in a cached page from another gym.
              cacheMiss ||= fromCache && !latest
              const prior = latest && selectLastSession(matched, latest.dateKey)
              return !!prior && !!selectLastSession(matched, prior.dateKey)
            },
          )
        : fetchRecentExerciseSets(userRef.current, activeExerciseId)
    request
      .then((sets) => {
        // A fast exercise switch can resolve out of order — drop stale results
        // rather than showing another exercise's numbers.
        if (!cancelled) {
          if (!cacheMiss) setRecentExerciseSets(sets)
          setHistoryStatus(cacheMiss ? 'failed' : 'ready')
        }
      })
      .catch(() => {
        if (!cancelled) setHistoryStatus('failed')
      })
    return () => {
      cancelled = true
    }
  }, [
    activeExerciseId,
    activeExercise?.variants?.length,
    equipment,
    scope,
    user?.uid,
    fetchRecentExerciseSets,
    todayKey,
    viewingHistory,
    historyAttempt,
  ])

  const scopedSets = useMemo(
    () => recentExerciseSets.filter((s) => loadKey(equipment, s) === scope),
    [recentExerciseSets, equipment, scope],
  )
  const lastSession = useMemo(
    () => selectLastSession(scopedSets, todayKey),
    [scopedSets, todayKey],
  )

  const otherGym =
    !lastSession && current?.gym && !current.machine
      ? recentExerciseSets.find(
          (s) =>
            s.exerciseId === current.exerciseId &&
            s.gym &&
            s.gym !== current.gym &&
            !s.machine &&
            (s.variant || undefined) === current.variant &&
            s.weight > 0,
        )
      : undefined

  // Feeds the Live Activity: what the given set weighed last session, so the
  // number is on the lock screen while the user rests.
  const lastSetSummaryFor = useCallback(
    (setNumber: number) =>
      lastSession
        ? formatSetSummary(resolveSetForNumber(lastSession, setNumber))
        : '',
    [lastSession],
  )

  // How many of an exercise's sets (as adjusted this session) are logged today.
  const loggedSetCount = useCallback(
    (exercise: Exercise): number =>
      Array.from(
        { length: Math.max(1, exercise.sets + (setDeltas[exercise.id] ?? 0)) },
        (_, i) => i + 1,
      ).filter((setNumber) => isSetCompleted(exercise.id, setNumber)).length,
    [isSetCompleted, setDeltas],
  )

  // An exercise is "done" once every one of its sets (as adjusted this
  // session) has been logged today.
  const isExerciseDone = useCallback(
    (exercise: Exercise): boolean =>
      loggedSetCount(exercise) ===
      Math.max(1, exercise.sets + (setDeltas[exercise.id] ?? 0)),
    [loggedSetCount, setDeltas],
  )

  // Partition exercises into done / in-progress / untouched order, preserving
  // relative order within each group. Anything with at least one set logged
  // sits directly behind the finished exercises, so a half-done exercise is
  // what the workout resumes on instead of a fresh one further down the
  // routine. `treatAsDoneId` lets a just-finished exercise count as complete
  // before its final set is persisted.
  const orderExercisesByCompletion = useCallback(
    (exercises: Exercise[], treatAsDoneId?: string) => {
      const done = (e: Exercise) => e.id === treatAsDoneId || isExerciseDone(e)
      const completed = exercises.filter(done)
      const started = exercises.filter((e) => !done(e) && loggedSetCount(e) > 0)
      const untouched = exercises.filter(
        (e) => !done(e) && loggedSetCount(e) === 0,
      )
      const remaining = [...started, ...untouched]
      return { ordered: [...completed, ...remaining], completed, remaining }
    },
    [isExerciseDone, loggedSetCount],
  )

  const continueToNextPhaseRef = useRef<() => void>(() => {})

  const handleSetComplete = useCallback((details: CompletedSetData) => {
    setCompletedSetData(details)
    setAddSetModalVisible(true)
    // Start rest timer immediately - don't wait for user to enter weight/reps
    continueToNextPhaseRef.current()
  }, [])

  const nextExerciseItem =
    currentWorkout && currentExerciseIndex < currentWorkout.exercises.length - 1
      ? currentWorkout.exercises[currentExerciseIndex + 1]
      : undefined

  const {
    currentRep,
    currentSet,
    isRunning,
    isPaused,
    isResting,
    isRestComplete,
    phase,
    statusText,
    startWorkout,
    pauseWorkout,
    stopWorkout,
    jumpToRep,
    jumpToSet,
    isExerciseComplete,
    setStatusText,
    resetExerciseCompleteFlag,
    restAfterQuickSet,
    continueToNextPhase,
    addCountdownTime,
    endSet,
    runNextSet,
  } = useWorkoutTimer(
    settings,
    audioHandler,
    activeExercise,
    handleSetComplete,
    startingSet,
    nextExerciseItem?.name ?? '',
    lastSetSummaryFor,
  )

  // Keep ref in sync
  continueToNextPhaseRef.current = continueToNextPhase

  // Tapping the Live Activity / Dynamic Island opens repcounterapp://workout —
  // route it to the workout tab.
  useEffect(() => {
    const handleUrl = (url: string | null) => {
      if (url?.startsWith('repcounterapp://workout')) {
        navigateRef.current('workout')
      }
    }
    Linking.getInitialURL()
      .then(handleUrl)
      .catch(() => {})
    const subscription = Linking.addEventListener('url', ({ url }) =>
      handleUrl(url),
    )
    return () => subscription.remove()
  }, [])

  useEffect(() => {
    if (Platform.OS === 'web') {
      const open = (screen: unknown) => {
        if (screen === 'workout' || screen === 'today')
          navigateRef.current(screen)
      }
      const url = new URL(window.location.href)
      if (url.searchParams.has('reminder')) {
        open(url.searchParams.get('reminder'))
        url.searchParams.delete('reminder')
        window.history.replaceState(window.history.state, '', url)
      }
      const onMessage = (event: MessageEvent) => {
        if (event.data?.type === 'open-reminder') open(event.data.screen)
      }
      navigator.serviceWorker?.addEventListener('message', onMessage)
      return () =>
        navigator.serviceWorker?.removeEventListener('message', onMessage)
    }
    return listenForTodayReminders(() => navigateRef.current('today'))
  }, [])

  // Health logs roll over at local midnight. The journal uses Quiet End.
  const [clockRevision, refreshClock] = useState(0)
  // Returning from device settings may restore permission without a log edit.
  const nativeReminderRevision = Platform.OS === 'web' ? 0 : clockRevision
  const journalDayRolloverHour = settings.statRemindersSleepEnd ?? 7
  const clockHour = new Date().getHours()
  useEffect(() => {
    const now = new Date()
    const next = new Date(now)
    next.setHours(
      clockHour < journalDayRolloverHour ? journalDayRolloverHour : 24,
      0,
      0,
      0,
    )
    const timeout = setTimeout(
      () => refreshClock((n) => n + 1),
      Math.max(1, next.getTime() - now.getTime() + 50),
    )
    return () => clearTimeout(timeout)
  }, [todayKey, clockHour, journalDayRolloverHour])

  const appState = useRef<AppStateStatus>(AppState.currentState)

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextAppState) => {
      if (
        (appState.current === 'inactive' ||
          appState.current === 'background') &&
        nextAppState === 'active'
      ) {
        refreshClock((n) => n + 1)
        if (user) {
          fetchAllTodaysCompletions(user)
        }
      }
      appState.current = nextAppState
    })

    enableBackgroundExecution()

    return () => {
      subscription.remove()
      disableBackgroundExecution()
    }
  }, [user, fetchAllTodaysCompletions])

  // Logging a supplement usually edits the day's existing journal entry, so
  // journalEntries.length alone cannot tell the reminder effect that the
  // "Missing: ..." list is now out of date. Track the content instead.
  const supplementReminderSignature = useMemo(
    () =>
      buildSupplementReminderSignature(
        journalEntries,
        new Date(),
        journalDayRolloverHour,
      ),
    [journalEntries, journalDayRolloverHour, todayKey, clockHour],
  )

  useEffect(() => {
    if (!workoutsLoaded) return
    const refresh = () => {
      void setupReminders(settings, weightLogs, calorieLogs, journalEntries)
    }
    refresh()
    if (Platform.OS !== 'web') return
    window.addEventListener('push-enabled', refresh)
    window.addEventListener('online', refresh)
    return () => {
      window.removeEventListener('push-enabled', refresh)
      window.removeEventListener('online', refresh)
    }
  }, [
    user?.uid,
    nativeReminderRevision,
    settings.notifications,
    settings.statRemindersEnabled,
    settings.statRemindersSleepStart,
    settings.statRemindersSleepEnd,
    settings.supplementSuggestions,
    workoutsLoaded,
    todayKey,
    weightLogs,
    calorieLogs,
    journalEntries.length,
    supplementReminderSignature,
  ])

  useEffect(() => {
    if (!initializing) fetchAllTodaysCompletions(user)
  }, [initializing, user, fetchAllTodaysCompletions, todayKey])

  useEffect(() => {
    if (isConnected && user) {
      syncOfflineQueue(user)
    }
  }, [isConnected, user, syncOfflineQueue])

  // Wraps up the active exercise: reorders the list, advances to the first
  // unfinished exercise (or ends the workout) and announces it. Used when the
  // timer finishes the final set and when a deletion removes the last
  // remaining set.
  const completeActiveExercise = useCallback(() => {
    if (!currentWorkout || !activeExercise) return
    // The exercise that just finished counts as done even though its final
    // set may not be persisted yet.
    const { ordered, completed, remaining } = orderExercisesByCompletion(
      currentWorkout.exercises,
      activeExercise.id,
    )
    if (remaining.length === 0) {
      // Every set of every exercise is done.
      setStatusText('Workout Complete!')
      audioHandler.speak('Workout Complete!')
      clearActiveSession()
    } else {
      // Move completed exercises to the front and continue with the first
      // unfinished one.
      const nextIndex = completed.length
      setCurrentWorkout({ ...currentWorkout, exercises: ordered })
      setCurrentExerciseIndex(nextIndex)
      audioHandler.speak(`Next exercise: ${ordered[nextIndex].name}`)
    }
  }, [
    currentWorkout,
    activeExercise,
    orderExercisesByCompletion,
    setStatusText,
    audioHandler,
    clearActiveSession,
  ])

  useEffect(() => {
    if (!isExerciseComplete) return
    completeActiveExercise()
    resetExerciseCompleteFlag()
  }, [isExerciseComplete, completeActiveExercise, resetExerciseCompleteFlag])

  useEffect(() => {
    if (activeExercise) {
      setDataSettings((prev: Settings) => ({
        ...prev,
        maxReps: activeExercise.reps,
        maxSets: activeExercise.sets,
      }))
    }
  }, [activeExercise, setDataSettings])

  // Derive completion from saved sets, including on-the-fly changes.
  // Undo or adding another set immediately restores the logging controls.
  const workoutDone =
    !!currentWorkout?.exercises.length &&
    currentWorkout.exercises.every(isExerciseDone) &&
    !isRunning &&
    !addSetModalVisible
  const [reportOrigin, setReportOrigin] = useState<
    'today' | 'workout' | 'progress' | 'history' | 'health'
  >('today')
  const workoutScroll = useRef<ScrollView>(null)
  useEffect(() => {
    if (workoutDone && currentTab === 'workout')
      workoutScroll.current?.scrollTo?.({ y: 0, animated: false })
  }, [workoutDone, currentTab])

  // Persist active workout session to AsyncStorage whenever it changes
  useEffect(() => {
    if (currentWorkout && !workoutDone) {
      saveActiveSession(currentWorkout.id, currentExerciseIndex)
    }
  }, [currentWorkout, currentExerciseIndex, saveActiveSession, workoutDone])

  // Load the remembered per-exercise set preferences once on mount.
  useEffect(() => {
    loadSetPreferences().then(setSetPreferences)
  }, [])

  // Reconcile the active workout with the source list. currentWorkout is a
  // (reordered) copy, so deleting its routine must clear it and editing its
  // routine must rebuild it — otherwise sets keep logging against a stale
  // snapshot and saveActiveSession keeps persisting a dead workout id.
  useEffect(() => {
    if (!currentWorkout) return
    const source = workouts.find((w: Workout) => w.id === currentWorkout.id)
    if (!source) {
      stopWorkout()
      setCurrentWorkout(null)
      setCurrentExerciseIndex(0)
      clearActiveSession()
      return
    }

    // currentWorkout.exercises is a completion-ordered permutation of the
    // source's, so compare them order-insensitively to detect real edits.
    // Every field counts, not just the headline ones: the session reads the
    // weight unit, the variants and the timing overrides straight off this
    // snapshot, so an edit touching only those has to rebuild it too. Sorting
    // the entries keeps the serialization independent of key insertion order.
    const key = (e: Exercise) =>
      JSON.stringify(Object.entries(e).sort(([a], [b]) => a.localeCompare(b)))
    const sameContent =
      source.name === currentWorkout.name &&
      source.exercises.length === currentWorkout.exercises.length &&
      source.exercises.map(key).sort().join('\n') ===
        currentWorkout.exercises.map(key).sort().join('\n')
    if (sameContent) return

    const activeId = currentWorkout.exercises[currentExerciseIndex]?.id
    const { ordered, completed } = orderExercisesByCompletion(source.exercises)
    const activeIdx = ordered.findIndex((e) => e.id === activeId)
    if (activeIdx < 0) {
      // The exercise being performed was removed from the routine.
      stopWorkout()
    }
    setCurrentWorkout({ ...source, exercises: ordered })
    setCurrentExerciseIndex(
      activeIdx >= 0
        ? activeIdx
        : completed.length < ordered.length
          ? completed.length
          : 0,
    )
  }, [
    workouts,
    currentWorkout,
    currentExerciseIndex,
    stopWorkout,
    clearActiveSession,
    orderExercisesByCompletion,
  ])

  // Keep the session list in completion order as sets land: the moment an
  // exercise has its first set logged it moves up behind the finished ones, so
  // an exercise started out of order doesn't stay buried at the end of the
  // routine. The active exercise is re-pinned by id, so a reshuffle never
  // swaps out what's on screen mid-set.
  useEffect(() => {
    if (!currentWorkout) return
    const { ordered } = orderExercisesByCompletion(currentWorkout.exercises)
    if (ordered.every((e, i) => e.id === currentWorkout.exercises[i].id)) return

    const activeId = currentWorkout.exercises[currentExerciseIndex]?.id
    const activeIdx = ordered.findIndex((e) => e.id === activeId)
    setCurrentWorkout({ ...currentWorkout, exercises: ordered })
    if (activeIdx >= 0) setCurrentExerciseIndex(activeIdx)
  }, [currentWorkout, currentExerciseIndex, orderExercisesByCompletion])

  // Restore active workout session on initial mount once workouts are loaded
  const sessionRestoredRef = useRef(false)
  useEffect(() => {
    if (!workoutsLoaded || sessionRestoredRef.current || workouts.length === 0)
      return
    sessionRestoredRef.current = true

    const restore = async () => {
      const session = await loadActiveSession()
      if (
        !session ||
        (session.savedDay && session.savedDay !== getLocalDateString())
      )
        return

      const workout = workouts.find((w: Workout) => w.id === session.workoutId)
      if (!workout) {
        await clearActiveSession()
        return
      }

      setCurrentTab((tab) => tab ?? 'workout')
      // Reorder exercises like selectWorkout does, then apply the saved index
      const { ordered, completed } = orderExercisesByCompletion(
        workout.exercises,
      )
      setCurrentWorkout({ ...workout, exercises: ordered })

      // Use the saved exercise index if it's still valid, otherwise fall back
      // to the first uncompleted exercise
      const validIndex =
        session.exerciseIndex < ordered.length
          ? session.exerciseIndex
          : completed.length < ordered.length
            ? completed.length
            : 0
      setCurrentExerciseIndex(validIndex)
    }
    restore()
  }, [
    workoutsLoaded,
    workouts,
    loadActiveSession,
    clearActiveSession,
    orderExercisesByCompletion,
  ])

  const selectWorkout = useCallback(
    (workoutId: string | null) => {
      stopWorkout()
      setSetDeltas({})
      if (workoutId === null) {
        setCurrentWorkout(null)
        setCurrentExerciseIndex(0)
        clearActiveSession()
        return
      }
      const workout = workouts.find((w: Workout) => w.id === workoutId)
      if (!workout) {
        setCurrentWorkout(null)
        setCurrentExerciseIndex(0)
        return
      }
      // Show already-completed exercises first and resume at the first
      // unfinished one.
      const { ordered, completed } = orderExercisesByCompletion(
        workout.exercises,
      )
      setCurrentWorkout({ ...workout, exercises: ordered })
      setCurrentExerciseIndex(
        completed.length < ordered.length ? completed.length : 0,
      )
    },
    [stopWorkout, workouts, orderExercisesByCompletion, clearActiveSession],
  )

  // Switching exercises abandons a set in progress, but never the rest between
  // sets — useWorkoutTimer carries a running rest over to the new exercise, and
  // stopWorkout() here would wipe it before the switch ever reached the hook.
  const nextExercise = useCallback(() => {
    if (
      currentWorkout &&
      currentExerciseIndex < currentWorkout.exercises.length - 1
    ) {
      if (!isResting) stopWorkout()
      setCurrentExerciseIndex((prev) => prev + 1)
    }
  }, [currentWorkout, currentExerciseIndex, isResting, stopWorkout])

  const prevExercise = useCallback(() => {
    if (currentWorkout && currentExerciseIndex > 0) {
      if (!isResting) stopWorkout()
      setCurrentExerciseIndex((prev) => prev - 1)
    }
  }, [currentWorkout, currentExerciseIndex, isResting, stopWorkout])

  const handleSaveSettings = useCallback(
    (newSettings: Settings) => {
      saveSettings(newSettings, user)
    },
    [saveSettings, user],
  )

  const handleSaveWorkouts = useCallback(
    (newWorkouts: Workout[]) => {
      saveWorkouts(newWorkouts, user)
    },
    [saveWorkouts, user],
  )

  // The exercise the pending "Set Complete" modal refers to. Looked up from
  // completedSetData instead of activeExercise, which might have advanced to
  // the next exercise already.
  const completedExercise = useMemo(
    () =>
      completedSetData && currentWorkout
        ? currentWorkout.exercises.find(
            (e) => e.id === completedSetData.exerciseId,
          )
        : undefined,
    [completedSetData, currentWorkout],
  )

  const completedChoice =
    completedExercise &&
    selection(
      equipment,
      completedExercise,
      setPreferences[completedExercise.id]?.variant,
    )
  const completedPreference =
    completedChoice && setPreferences[preferenceKey(equipment, completedChoice)]
  const handleAddSetDetails = useCallback(
    async (
      reps: number,
      weight: number,
      weightUnit?: WeightUnit,
      variant?: string,
    ) => {
      const setData = completedSetData
      // Hide the modal immediately, whether the user is logged in or not,
      // and even if the data saving fails, to not block the UI flow.
      setAddSetModalVisible(false)
      setCompletedSetData(null)

      // Remember the unit, reps and variant the user actually saved so the next
      // set for this exercise defaults to them. The dismiss path calls this
      // with no unit (and possibly 0 reps) and must not overwrite the
      // remembered choice, so only record on an explicit save. On a save, an
      // unset variant is a deliberate "no variant" — null clears the
      // remembered one rather than leaving it to resurface next set.
      if (weightUnit && completedExercise) {
        const key = choiceKey(completedExercise.id, equipment.gym)
        const next = {
          ...equipment,
          variants: { ...equipment.variants, [key]: variant ?? '' },
        }
        if (settings.equipment && equipment.variants[key] !== (variant ?? ''))
          handleSaveSettings({ ...settings, equipment: next })
        const chosen = selection(next, completedExercise)
        recordSetPreference(
          preferenceKey(settings.equipment ? next : equipment, chosen),
          {
            weightUnit,
            reps,
            variant: variant ?? null,
          },
        ).then(setSetPreferences)
      }

      if (setData && currentWorkout && completedExercise) {
        await addHistoryEntry(
          {
            workoutId: currentWorkout.id,
            exerciseId: completedExercise.id,
            exerciseName: completedExercise.name,
            reps,
            weight,
            weightUnit: weightUnit ?? completedExercise.weightUnit ?? 'kg',
            ...locationFields(equipment, completedExercise.id, variant),
            // Firestore rejects undefined values — omit variant when unset.
            ...(variant ? { variant } : {}),
          },
          setData.set,
          setData.startTime,
          setData.endTime, // Use endTime for date field (when rest started)
          user,
        )
      }
      // Rest timer already started in handleSetComplete, no need to call continueToNextPhase here
    },
    [
      equipment,
      settings,
      handleSaveSettings,
      completedSetData,
      completedExercise,
      currentWorkout,
      addHistoryEntry,
      user,
    ],
  )

  // Conditional keep-awake: only keep screen on during active workout or rest phase
  useEffect(() => {
    const safeDeactivate = () => {
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const res = deactivateKeepAwake('workout') as any
        if (res && typeof res.catch === 'function') {
          res.catch(() => {})
        }
      } catch {
        // ignored
      }
    }

    if (isRunning || isResting) {
      activateKeepAwakeAsync('workout').catch(() => {})
    } else {
      safeDeactivate()
    }
    return safeDeactivate
  }, [isRunning, isResting])

  // Only turn other apps' audio down while a set is actually under way, when
  // the spoken cues have to be heard. Rest keeps the audio session alive (so
  // iOS doesn't suspend the rest timer) but hands the volume back, and outside
  // a workout the app claims no audio at all.
  useEffect(() => {
    audioHandler.setAudioSessionMode(
      isRunning ? 'ducking' : isResting ? 'keepAlive' : 'idle',
    )
  }, [isRunning, isResting, audioHandler])

  const handleResetSetsFrom = useCallback(
    (exerciseId: string, setNumber: number) => {
      resetSetsFrom(exerciseId, setNumber, user)
    },
    [resetSetsFrom, user],
  )

  const addExtraSet = useCallback(() => {
    if (!activeExercise) return
    setSetDeltas((prev) => ({
      ...prev,
      [activeExercise.id]: (prev[activeExercise.id] ?? 0) + 1,
    }))
    Toast.show({
      type: 'success',
      text1: 'Set Added',
      text2: `${activeExercise.name}: ${activeExercise.sets + 1} sets for this session.`,
    })
  }, [activeExercise])

  const handleDeleteSet = useCallback(
    (setNumber: number) => {
      if (!activeExercise) return
      const verdict = evaluateSetDeletion({
        setNumber,
        totalSets: activeExercise.sets,
        completedSets: todaysCompletions
          .filter((c) => c.exerciseId === activeExercise.id)
          .map((c) => c.set),
        isRunning,
        currentSet: Math.round(currentSet.value),
      })

      if (!verdict.allowed) {
        const messages = {
          completed: {
            text1: 'Set Already Logged',
            text2: "Logged sets can't be removed. Tap one to redo from it.",
          },
          lastSet: {
            text1: 'Cannot Remove Set',
            text2: 'An exercise needs at least one set.',
          },
          inProgress: {
            text1: 'Set In Progress',
            text2: 'Finish or reset the current set before removing it.',
          },
        }
        Toast.show({ type: 'error', ...messages[verdict.reason] })
        return
      }

      setSetDeltas((prev) => ({
        ...prev,
        [activeExercise.id]: (prev[activeExercise.id] ?? 0) - 1,
      }))
      Toast.show({
        type: 'success',
        text1: 'Set Removed',
        text2: `${activeExercise.name}: ${verdict.newTotal} sets for this session.`,
      })
      // Every remaining set is already logged (e.g. the user deleted the set
      // they were resting toward), so end the exercise like the timer would.
      if (verdict.completesExercise) {
        stopWorkout()
        completeActiveExercise()
      }
    },
    [
      activeExercise,
      todaysCompletions,
      isRunning,
      currentSet,
      stopWorkout,
      completeActiveExercise,
    ],
  )

  const [lastQuickId, setLastQuickId] = useState<string>()
  const [savingQuick, setSavingQuick] = useState(false)
  const quickLock = useRef(false)
  // A write can outlive the selection or a timer start. Track the exercise
  // by id because logging a set can itself reorder the workout.
  const quickContext = useRef(0)
  React.useLayoutEffect(() => {
    return () => {
      quickContext.current++
    }
  }, [
    user?.uid,
    todayKey,
    currentWorkout?.id,
    activeExerciseId,
    activeExercise?.sets,
    isRunning,
    addSetModalVisible,
  ])
  const lastTap = useRef(0)
  const undoEntry = todaysCompletions.find(
    (s) => s.id === lastQuickId && s.workoutId === currentWorkout?.id,
  )
  const canQuickLog =
    activeExercise &&
    !isRunning &&
    !addSetModalVisible &&
    startingSet <= activeExercise.sets
  const finalSet =
    !!activeExercise &&
    startingSet === activeExercise.sets &&
    !!currentWorkout?.exercises.every(
      (e) => e.id === activeExercise.id || isExerciseDone(e),
    )

  const logQuickSet = async ({
    reps,
    weight,
    weightUnit,
    variant,
  }: QuickSet) => {
    const now = Date.now()
    if (
      !currentWorkout ||
      !activeExercise ||
      !current ||
      !canQuickLog ||
      quickLock.current ||
      now - lastTap.current < 600 ||
      isSetCompleted(activeExercise.id, startingSet)
    )
      return
    quickLock.current = true
    const context = quickContext.current
    lastTap.current = now
    setSavingQuick(true)
    try {
      // Manual sets have a known finish time but no measured duration.
      const id = await addHistoryEntry(
        {
          workoutId: currentWorkout.id,
          exerciseId: activeExercise.id,
          exerciseName: activeExercise.name,
          ...locationFields(equipment, activeExercise.id, variant),
          reps,
          weight,
          weightUnit,
          ...(variant ? { variant } : {}),
        },
        startingSet,
        0,
        now,
        user,
      )
      if (!id) throw new Error('Missing saved set')
      if (context !== quickContext.current) return
      setLastQuickId(id)
      recordSetPreference(preferenceKey(equipment, current), {
        reps,
        weightUnit,
        variant: variant ?? null,
      }).then(setSetPreferences)
      if (finalSet) stopWorkout()
      else restAfterQuickSet(startingSet)
      if (startingSet === activeExercise.sets) completeActiveExercise()
    } catch {
      Toast.show({
        type: 'error',
        text1: 'Could not log set',
        text2: 'Check your history before trying again.',
      })
    } finally {
      quickLock.current = false
      setSavingQuick(false)
    }
  }

  // A timed set enters rest before the details modal is saved. Once every
  // set is recorded there is no next set to rest for.
  useEffect(() => {
    if (workoutDone && isResting && !savingQuick && !isExerciseComplete) {
      stopWorkout()
      completeActiveExercise()
    }
  }, [
    workoutDone,
    isResting,
    savingQuick,
    isExerciseComplete,
    stopWorkout,
    completeActiveExercise,
  ])

  const undoQuickSet = async () => {
    if (!undoEntry || !currentWorkout || quickLock.current || isRunning) return
    quickLock.current = true
    const context = quickContext.current
    setSavingQuick(true)
    try {
      stopWorkout()
      await dataHook.deleteHistoryEntry(undoEntry.id, user, true)
      setLastQuickId(undefined)
      if (context !== quickContext.current) return
      const index = currentWorkout.exercises.findIndex(
        (e) => e.id === undoEntry.exerciseId,
      )
      if (index >= 0) {
        setCurrentExerciseIndex(index)
        // Finishing cleared storage even if undo leaves the index unchanged.
        await saveActiveSession(currentWorkout.id, index)
      }
      lastTap.current = 0
    } catch {
      Toast.show({
        type: 'error',
        text1: 'Could not undo set',
        text2: 'Please try again.',
      })
    } finally {
      quickLock.current = false
      setSavingQuick(false)
    }
  }

  useEffect(() => {
    if (isRunning) setLastQuickId(undefined)
  }, [isRunning])
  useEffect(() => {
    setLastQuickId(undefined)
  }, [user?.uid, currentWorkout?.id])

  const wrappedStartWorkout = useCallback(() => {
    if (activeExercise && isSetCompleted(activeExercise.id, startingSet)) {
      Toast.show({
        type: 'info',
        text1: 'Set Already Completed',
        text2: `You have already completed set ${startingSet} for this exercise.`,
      })
      return
    }
    startWorkout()
  }, [activeExercise, isSetCompleted, startingSet, startWorkout])

  const wrappedRunNextSet = useCallback(() => {
    if (
      !isResting &&
      activeExercise &&
      isSetCompleted(activeExercise.id, currentSet.value)
    ) {
      Toast.show({
        type: 'info',
        text1: 'Set Already Completed',
        text2: `You have already completed set ${currentSet.value} for this exercise.`,
      })
      return
    }
    runNextSet()
  }, [activeExercise, isSetCompleted, currentSet, isResting, runNextSet])

  const handleCloseAddSetModal = useCallback(() => {
    // Dismissing the modal (Android back / onRequestClose) must not silently
    // drop the completed set — log it with the recorded rep count and no weight.
    if (completedSetData) {
      handleAddSetDetails(
        completedSetData.reps,
        0,
        undefined,
        completedChoice?.variant,
      )
    } else {
      setAddSetModalVisible(false)
    }
  }, [completedSetData, handleAddSetDetails, completedChoice?.variant])

  useEffect(() => {
    if (isRunning) workoutScroll.current?.scrollTo({ y: 0, animated: false })
  }, [isRunning])
  if (initializing) {
    return <SplashScreen />
  }

  const timerProps = {
    statusText,
    currentRep,
    currentSet,
    phase,
    addCountdownTime,
  }
  const selector = (
    <WorkoutSelector
      workouts={workouts}
      currentWorkout={currentWorkout}
      currentExerciseIndex={currentExerciseIndex}
      settings={settings}
      selectWorkout={selectWorkout}
      prevExercise={prevExercise}
      nextExercise={nextExercise}
      isSetCompleted={isSetCompleted}
      activeExerciseId={activeExercise?.id}
      totalSets={activeExercise?.sets ?? settings.maxSets}
      onAddSet={addExtraSet}
      onSetLongPress={handleDeleteSet}
      jumpToSet={jumpToSet}
      resetSetsFrom={handleResetSetsFrom}
      arePreviousSetsCompleted={arePreviousSetsCompleted}
    />
  )
  return (
    <StyledSafeAreaView className="flex-1 bg-zinc-950">
      <StatusBar barStyle="light-content" />

      <StyledView className="flex-1">
        {sections && (
          <StyledView className="w-full max-w-md mx-auto px-4 pt-3">
            <StyledView className="flex-row rounded-xl bg-zinc-900 p-1">
              {sections.map(({ screen, label }) => {
                const selected = currentTab === screen
                return (
                  <StyledTouchableOpacity
                    key={screen}
                    testID={`section-${screen}`}
                    accessibilityRole="tab"
                    aria-selected={selected}
                    onPress={() => {
                      if (
                        screen === 'weekly' &&
                        (currentTab === 'progress' ||
                          currentTab === 'health' ||
                          currentTab === 'history')
                      )
                        setReportOrigin(currentTab)
                      setCurrentTab(screen)
                    }}
                    className={`flex-1 items-center justify-center rounded-lg min-h-[44px] ${selected ? 'bg-zinc-800' : ''}`}>
                    <StyledText
                      className={`font-semibold text-sm ${selected ? 'text-indigo-300' : 'text-zinc-400'}`}>
                      {label}
                    </StyledText>
                  </StyledTouchableOpacity>
                )
              })}
            </StyledView>
          </StyledView>
        )}
        {currentTab === 'today' && (
          <TodayScreen
            timerActive={isRunning || isPaused || isResting || savingQuick}
            key={JSON.stringify([user?.uid, todayKey])}
            today={todayKey}
            data={dataHook}
            user={user}
            workout={currentWorkout}
            exerciseName={workoutDone ? undefined : activeExercise?.name}
            ready={workoutsLoaded}
            open={(tab) => {
              setReportOrigin('today')
              setCurrentTab(tab === 'progress' ? 'health' : tab)
            }}
          />
        )}
        {currentTab === 'weekly' && (
          <WeeklyReport
            key={JSON.stringify([todayKey, user?.uid])}
            data={dataHook}
            today={todayKey}
            user={user}
            back={() => setCurrentTab(reportOrigin)}
          />
        )}
        {currentTab === 'workout' && (
          <>
            <StyledScrollView
              ref={workoutScroll}
              className="flex-1 px-4 pt-2"
              contentContainerStyle={{ paddingBottom: 40 }}
              keyboardShouldPersistTaps="handled">
              <StyledView className="w-full max-w-md mx-auto gap-2">
                {workoutDone && currentWorkout && (
                  <WorkoutSummary
                    key={JSON.stringify([
                      user?.uid,
                      todayKey,
                      currentWorkout.id,
                    ])}
                    workout={currentWorkout}
                    today={todayKey}
                    data={dataHook}
                    user={user}
                    openWeekly={() => {
                      setReportOrigin('workout')
                      setCurrentTab('weekly')
                    }}
                  />
                )}
                {isRunning ? (
                  <Disclosure
                    expandedTitle="Workout setup"
                    testID="active-setup"
                    title={activeExercise?.name ?? 'Free timer'}
                    detail={`Set ${currentSet.value} · ${activeExercise?.reps ?? settings.maxReps} reps`}>
                    {selector}
                  </Disclosure>
                ) : (
                  selector
                )}
                {!activeExercise && !isRunning && !isResting && (
                  <StyledText className="text-center text-zinc-300 font-semibold">
                    Free timer · {settings.maxReps} reps per set
                  </StyledText>
                )}
                {!workoutDone && (
                  <LastSessionPanel
                    session={lastSession}
                    currentSet={startingSet}
                    todayKey={todayKey}
                  />
                )}
                {!workoutDone && current && historyStatus === 'failed' && (
                  <StyledTouchableOpacity
                    accessibilityRole="button"
                    className="py-2"
                    onPress={() => retryHistory((attempt) => attempt + 1)}>
                    <StyledText className="text-sm text-amber-400">
                      History unavailable. Tap to retry.
                    </StyledText>
                  </StyledTouchableOpacity>
                )}
                {!workoutDone &&
                  historyStatus === 'ready' &&
                  !lastSession &&
                  (current?.gym || current?.machine || current?.variant) && (
                    <StyledText className="text-sm text-zinc-400">
                      No previous session for this setup.
                      {otherGym
                        ? ' Last at ' +
                          otherGym.gym +
                          ' · ' +
                          formatSetSummary(otherGym)
                        : ''}
                    </StyledText>
                  )}
                {(canQuickLog || (undoEntry && !isRunning)) && (
                  <StyledView className="flex-row gap-2 min-h-[44px] items-center">
                    {canQuickLog && isResting && (
                      <MainDisplay {...timerProps} compact />
                    )}
                    {canQuickLog && !isResting && !undoEntry && (
                      <StyledText className="text-zinc-400 font-semibold">
                        Ready ·{' '}
                        {activeExercise?.restSeconds ?? settings.restSeconds}s
                        rest between sets
                      </StyledText>
                    )}
                    {undoEntry && !isRunning && (
                      <StyledView className="flex-1 flex-row items-center pl-2 rounded-xl bg-emerald-950">
                        <StyledText
                          className="flex-1 text-emerald-200 font-semibold"
                          numberOfLines={1}>
                          {undoEntry.exerciseId !== activeExercise?.id
                            ? undoEntry.exerciseName + ' · '
                            : ''}
                          Set {undoEntry.set} · {formatSetSummary(undoEntry)}
                        </StyledText>
                        <StyledTouchableOpacity
                          testID="undo-quick"
                          disabled={savingQuick}
                          accessibilityRole="button"
                          onPress={undoQuickSet}
                          className="p-3">
                          <StyledText className="font-bold text-emerald-300">
                            Undo
                          </StyledText>
                        </StyledTouchableOpacity>
                      </StyledView>
                    )}
                  </StyledView>
                )}
                {!workoutDone && !canQuickLog && (
                  <MainDisplay {...timerProps} />
                )}
                {canQuickLog && activeExercise && current && (
                  <QuickLog
                    key={JSON.stringify([
                      user?.uid,
                      scope,
                      current.gym,
                      todayKey,
                      startingSet,
                    ])}
                    exercise={activeExercise}
                    set={startingSet}
                    today={todayKey}
                    completions={todaysCompletions.filter(
                      (s) => loadKey(equipment, s) === scope,
                    )}
                    recent={scopedSets}
                    selectedVariation={current.variant ?? null}
                    preference={
                      setPreferences[preferenceKey(equipment, current)]
                    }
                    busy={savingQuick}
                    final={finalSet}
                    onLog={logQuickSet}
                  />
                )}

                {!workoutDone && !isRunning && current && activeExercise && (
                  <Disclosure
                    testID="equipment-toggle"
                    title="Equipment"
                    detail={
                      [current.gym, current.variant, current.machine]
                        .filter(Boolean)
                        .join(' · ') || 'Gym · Variation · Machine'
                    }>
                    <EquipmentPicker
                      key={activeExercise.id}
                      equipment={equipment}
                      current={current}
                      exercise={activeExercise}
                      disabled={isRunning || savingQuick}
                      save={(next) =>
                        handleSaveSettings({ ...settings, equipment: next })
                      }
                      addVariant={(name) => {
                        const updated = {
                          ...activeExercise,
                          variants: [...(activeExercise.variants ?? []), name],
                        }
                        saveWorkouts(
                          syncSharedExerciseFields(
                            workouts.map((w) => ({
                              ...w,
                              exercises: w.exercises.map((ex) =>
                                ex.id === updated.id
                                  ? { ...ex, variants: updated.variants }
                                  : ex,
                              ),
                            })),
                            updated,
                          ),
                          user,
                        )
                      }}
                    />
                  </Disclosure>
                )}
                {(!activeExercise || isRunning || canQuickLog) && (
                  <Disclosure testID="jump-toggle" title="Jump to Rep">
                    <RepJumper
                      maxReps={settings.maxReps}
                      currentRep={currentRep}
                      jumpToRep={jumpToRep}
                    />
                  </Disclosure>
                )}
              </StyledView>
            </StyledScrollView>
            <StyledView className="max-w-md w-full mx-auto px-4">
              {(!activeExercise || isRunning || isResting || canQuickLog) && (
                <Controls
                  isRunning={isRunning}
                  isResting={isResting}
                  quickRest={!!undoEntry}
                  isRestComplete={isRestComplete}
                  isPaused={isPaused}
                  startWorkout={wrappedStartWorkout}
                  runNextSet={wrappedRunNextSet}
                  stopWorkout={stopWorkout}
                  pauseWorkout={pauseWorkout}
                  endSet={endSet}
                />
              )}
            </StyledView>
          </>
        )}

        {currentTab === 'routines' && (
          <WorkoutManagementModal
            visible={true}
            onClose={() => setCurrentTab('workout')}
            workouts={workouts}
            setWorkouts={handleSaveWorkouts}
            timerActive={isRunning || isResting || savingQuick}
            onStart={(id) => {
              selectWorkout(id)
              setCurrentTab('workout')
            }}
            settings={settings}
          />
        )}

        {/* Keep HistoryScreen mounted but hidden to preserve scroll position */}
        <StyledView
          style={{
            flex: 1,
            display: currentTab === 'history' ? 'flex' : 'none',
          }}>
          <HistoryScreen
            key={user?.uid ?? null}
            visible={currentTab === 'history'}
            user={user}
            dataHook={dataHook}
          />
        </StyledView>

        {/* Keep ProgressScreen mounted but hidden to preserve state */}
        <StyledView
          style={{
            flex: 1,
            display:
              currentTab === 'progress' || currentTab === 'health'
                ? 'flex'
                : 'none',
          }}>
          <ProgressScreen
            visible={currentTab === 'progress' || currentTab === 'health'}
            mode={currentTab === 'progress' ? 'workouts' : 'health'}
            onClose={() => setCurrentTab('workout')}
            user={user}
            dataHook={dataHook}
          />
        </StyledView>

        <StyledView
          style={{
            flex: 1,
            display: currentTab === 'journal' ? 'flex' : 'none',
          }}>
          <JournalScreen
            visible={currentTab === 'journal'}
            user={user}
            dataHook={dataHook}
            dayRolloverHour={journalDayRolloverHour}
          />
        </StyledView>

        {currentTab === 'settings' && (
          <SettingsModal
            visible={true}
            onClose={() => navigate('today')}
            onDirtyChange={setSettingsDirty}
            timerActive={isRunning || isPaused || isResting || savingQuick}
            settings={settings}
            onSave={handleSaveSettings}
            onGoogleButtonPress={onGoogleButtonPress}
            user={user}
            disconnectAccount={disconnectAccount}
            isSigningIn={isSigningIn}
          />
        )}
      </StyledView>

      {currentTab !== 'workout' && (isRunning || isResting) && (
        <SessionBar
          {...timerProps}
          name={`${activeExercise?.name ?? 'Free timer'} · Set ${currentSet.value}`}
          resting={isResting}
          paused={isPaused}
          open={() => navigate('workout')}
        />
      )}
      <StyledView
        testID="bottom-navigation"
        className="w-full max-w-md mx-auto flex-row border-t border-zinc-800 bg-zinc-950 py-2">
        {tabs.map(({ screen, label, Icon }) => {
          const selected = activeTab === screen
          const color = selected ? '#a5b4fc' : '#a1a1aa'
          const backgroundColor = selected ? '#252548' : 'transparent'
          return (
            <StyledTouchableOpacity
              key={screen}
              testID={`tab-${screen}`}
              accessibilityRole="tab"
              accessibilityLabel={label}
              aria-selected={selected}
              onPress={() =>
                navigate(
                  screen === 'progress' ? lastProgressView.current : screen,
                )
              }
              className="items-center flex-1">
              <StyledView
                className="items-center justify-center w-14 h-8 rounded-full"
                style={{ backgroundColor }}>
                <Icon color={color} size={24} />
              </StyledView>
              <StyledText
                style={{ color }}
                className="mt-1 text-xs font-semibold">
                {label}
              </StyledText>
            </StyledTouchableOpacity>
          )
        })}
      </StyledView>

      {destination && (
        <Modal
          transparent
          visible
          animationType="fade"
          onRequestClose={() => setDestination(undefined)}>
          <StyledView className="flex-1 bg-black/60 justify-center p-4">
            <StyledView className="w-full max-w-sm mx-auto p-5 gap-3 rounded-2xl bg-zinc-900">
              <StyledText className="text-lg font-bold text-white">
                Discard unsaved settings?
              </StyledText>
              <Action onPress={() => setDestination(undefined)}>
                Keep editing
              </Action>
              <Action
                secondary
                onPress={() => {
                  setCurrentTab(destination)
                  setDestination(undefined)
                  setSettingsDirty(false)
                }}>
                Discard changes
              </Action>
            </StyledView>
          </StyledView>
        </Modal>
      )}
      <AddSetDetailsModal
        visible={addSetModalVisible}
        onClose={handleCloseAddSetModal}
        onSubmit={handleAddSetDetails}
        initialReps={
          // Prefer the reps the timer actually counted this set. When the set
          // was ended during the "Get Ready" countdown no rep was counted
          // (reps is 0), so fall back to the reps last logged for this
          // exercise, then to the exercise's configured target.
          completedSetData && completedSetData.reps > 0
            ? completedSetData.reps
            : ((completedExercise && completedPreference?.reps) ??
              completedExercise?.reps ??
              settings.maxReps)
        }
        exerciseName={completedExercise?.name ?? ''}
        defaultWeightUnit={
          (completedExercise && completedPreference?.weightUnit) ??
          completedExercise?.weightUnit ??
          'kg'
        }
        locationForVariant={(variant) =>
          completedExercise
            ? [
                equipment.gym,
                locationFields(equipment, completedExercise.id, variant)
                  .machine,
              ]
                .filter(Boolean)
                .join(' · ')
            : ''
        }
        variants={completedExercise?.variants}
        defaultVariant={completedChoice?.variant}
      />
      <Toast topOffset={60} />
    </StyledSafeAreaView>
  )
}

export default App
