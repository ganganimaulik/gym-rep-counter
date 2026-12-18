import {
  useState,
  useRef,
  Dispatch,
  SetStateAction,
  useCallback,
  useMemo,
} from 'react'
import { displayWeight, displayCalories } from '../utils/logUnits'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { randomUUID } from 'expo-crypto'
import {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  collection,
  query,
  where,
  orderBy,
  limit,
  getDocs,
  startAfter,
  documentId,
  Timestamp,
  writeBatch,
  deleteField,
} from 'firebase/firestore'
import { db } from '../utils/firebase'
import { getDefaultWorkouts } from '../utils/defaultWorkouts'
import type { User as FirebaseUser } from 'firebase/auth'
import type {
  WorkoutSet,
  WeightUnit,
  WeightLog,
  CalorieLog,
  TDEEConfig,
  JournalEntry,
  SupplementLog,
} from '../declarations'
import getLocalDateString from '../utils/getLocalDateString'
import type { SupplementSuggestion } from '../utils/supplementSchedule'

// Interface for a WorkoutSet object that has been serialized to JSON
// where the Firestore Timestamp is just a plain object.
interface SerializedWorkoutSetData extends Omit<WorkoutSet, 'date'> {
  date: {
    seconds: number
    nanoseconds: number
  }
}

interface SerializedJournalEntry {
  id: string
  note: string
  date: {
    seconds: number
    nanoseconds: number
  }
  supplements?: SupplementLog[]
}

interface SerializedWeightLog {
  id: string
  weight: number
  date: {
    seconds: number
    nanoseconds: number
  }
}

interface SerializedCalorieLog {
  id: string
  calories: number
  date: {
    seconds: number
    nanoseconds: number
  }
}

// ---------------------------------------------------------------------------
// Offline write support
//
// Firestore uses a memory-only cache here (see utils/firebase.ts): while
// offline its write promises neither resolve nor reject — they hang until
// connectivity returns. Signed-in writes therefore commit to local state and
// AsyncStorage first, and the server write runs in the background. Anything
// the background write hasn't confirmed is retried from the persisted queues
// by syncOfflineQueue.
// ---------------------------------------------------------------------------

type LogCollection = 'weightLogs' | 'calorieLogs' | 'journalEntries'

type UserDocField = 'settings' | 'workouts' | 'tdeeConfig'

type PendingOp =
  | {
      kind: 'set'
      coll: LogCollection | 'history'
      id: string
      data: Record<string, unknown>
    }
  | { kind: 'edit'; coll: 'history'; id: string; data: HistoryEntryUpdates }
  | { kind: 'delete'; coll: LogCollection | 'history'; id: string }
  | { kind: 'userDoc'; field: UserDocField; data: unknown }

const OFFLINE_QUEUE_KEY = 'offlineQueue'
const PENDING_OPS_KEY = 'pendingOps'
const ACTIVE_SESSION_KEY = 'activeWorkoutSession'

// Guest TDEE config lives under its own key: 'tdeeConfig' is the signed-in
// cache (a mirror of the server), and treating it as guest data to migrate
// would push a stale cache over Firestore on every launch.
const GUEST_TDEE_CONFIG_KEY = 'guestTdeeConfig'
const TDEE_CONFIG_CACHE_KEY = 'tdeeConfig'

// Firestore rejects undefined values
const stripUndefined = (data: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined))

const isSerializedTimestamp = (
  v: unknown,
): v is { seconds: number; nanoseconds: number } =>
  typeof v === 'object' &&
  v !== null &&
  typeof (v as { seconds?: unknown }).seconds === 'number' &&
  typeof (v as { nanoseconds?: unknown }).nanoseconds === 'number'

// Timestamps read back from AsyncStorage are plain {seconds, nanoseconds}
// objects; convert them back so Firestore stores real timestamps.
const reviveTimestamps = (data: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(data).map(([k, v]) => [
      k,
      v instanceof Timestamp
        ? v
        : isSerializedTimestamp(v)
          ? new Timestamp(v.seconds, v.nanoseconds)
          : v,
    ]),
  )

// Whether two ops target the same document (or user-doc field) — the newer
// op supersedes the older one in the pending queue.
const samePendingTarget = (a: PendingOp, b: PendingOp): boolean => {
  if (a.kind === 'userDoc' || b.kind === 'userDoc') {
    return a.kind === 'userDoc' && b.kind === 'userDoc' && a.field === b.field
  }
  return a.coll === b.coll && a.id === b.id
}

const queueKey = (uid: string) => 'pendingOps:' + uid
const newSession = (uid?: string | null) => ({
  uid,
  ops: [] as PendingOp[],
  loading: false,
  flushing: false,
})
type Session = ReturnType<typeof newSession>
const historyOp = (entry: WorkoutSet): PendingOp => ({
  kind: 'set',
  coll: 'history',
  id: entry.id,
  data: { ...entry },
})
const reviveSet = (item: SerializedWorkoutSetData): WorkoutSet =>
  reviveTimestamps({ ...item }) as unknown as WorkoutSet
const queuedSets = (ops: PendingOp[]) =>
  ops.flatMap((op) =>
    op.kind === 'set' && op.coll === 'history'
      ? [reviveSet(op.data as unknown as SerializedWorkoutSetData)]
      : [],
  )
const todaySets = (ops: PendingOp[], exerciseId?: string) => {
  const cutoff = new Date().setHours(0, 0, 0, 0)
  return queuedSets(ops).filter(
    (s) =>
      s.date?.toMillis?.() >= cutoff &&
      (!exerciseId || s.exerciseId === exerciseId),
  )
}
function appendOp(ops: PendingOp[], op: PendingOp): PendingOp[] {
  const prior = ops.find((p) => samePendingTarget(p, op))
  let next = op
  if (op.kind === 'edit' && prior) {
    if (prior.kind === 'set')
      next = historyOp(
        mergeHistoryUpdates(
          reviveSet(prior.data as unknown as SerializedWorkoutSetData),
          op.data,
        ),
      )
    if (prior.kind === 'edit')
      next = { ...op, data: { ...prior.data, ...op.data } }
  }
  return [...ops.filter((p) => p !== prior), next]
}
function historyPatch(updates: HistoryEntryUpdates) {
  const patch: Record<string, unknown> = stripUndefined({ ...updates })
  if (updates.variant === null) patch.variant = deleteField()
  return patch
}
function overlayHistory(
  rows: WorkoutSet[],
  ops: PendingOp[],
  additions: WorkoutSet[] = [],
) {
  const result = new Map(rows.map((row) => [row.id, row]))
  for (const row of additions) result.set(row.id, row)
  for (const op of ops) {
    if (op.kind === 'userDoc' || op.coll !== 'history') continue
    const row = result.get(op.id)
    if (op.kind === 'delete') result.delete(op.id)
    else if (row && op.kind === 'edit')
      result.set(op.id, mergeHistoryUpdates(row, op.data))
    else if (row && op.kind === 'set')
      result.set(
        op.id,
        reviveSet(op.data as unknown as SerializedWorkoutSetData),
      )
  }
  return [...result.values()]
}

// Interfaces
export interface Settings {
  equipment?: import('../utils/equipment').Equipment
  countdownSeconds: number
  restSeconds: number
  maxReps: number
  maxSets: number
  concentricSeconds: number
  eccentricSeconds: number
  eccentricCountdownEnabled: boolean
  countdownAnnouncementThreshold: number
  volume: number
  supplementSuggestions?: SupplementSuggestion[]
  statRemindersEnabled?: boolean
  statRemindersSleepStart?: number
  statRemindersSleepEnd?: number
}

export interface Exercise {
  id: string
  name: string
  sets: number
  reps: number
  // Default unit for logging this exercise's weight ('kg' when absent).
  // Omit rather than store undefined — the workouts array is written to
  // Firestore as-is, and Firestore rejects undefined values.
  weightUnit?: WeightUnit
  // Progression belongs to the routine slot, like sets and reps.
  progression?: {
    disabled?: boolean
    minReps?: number
    kgStep?: number
    plateStep?: number
  }
  // Selectable variants (e.g. ["Standing", "Sitting"]); omit when none.
  variants?: string[]
  // Timing overrides. Each falls back to the Settings field of the same name
  // when omitted; see utils/exerciseTiming. Omitted (never undefined) for the
  // same Firestore reason as the fields above.
  countdownSeconds?: number
  restSeconds?: number
  concentricSeconds?: number
  eccentricSeconds?: number
}

export interface Workout {
  id: string
  name: string
  exercises: Exercise[]
}

// Editable fields of a logged set. `variant: null` means "remove the
// variant" (undefined means "leave unchanged").
export interface HistoryEntryUpdates {
  reps?: number
  weight?: number
  weightUnit?: WeightUnit
  gym?: string
  machine?: string
  variant?: string | null
}

// Merge edits into a logged set, honoring variant removal.
const mergeHistoryUpdates = <T extends WorkoutSet>(
  item: T,
  updates: HistoryEntryUpdates,
): T => {
  const { variant, ...rest } = updates
  const merged: T = { ...item, ...rest }
  if (variant === null) {
    delete merged.variant
  } else if (variant !== undefined) {
    merged.variant = variant
  }
  return merged
}

export interface DataHook {
  settings: Settings
  workouts: Workout[]
  todaysCompletions: WorkoutSet[]
  historyVersion: number
  offlineQueue: WorkoutSet[]
  weightLogs: WeightLog[]
  calorieLogs: CalorieLog[]
  journalEntries: JournalEntry[]
  loadSettings: () => Promise<Settings>
  saveSettings: (
    newSettings: Settings,
    user: FirebaseUser | null,
  ) => Promise<void>
  loadWorkouts: () => Promise<Workout[]>
  saveWorkouts: (
    newWorkouts: Workout[],
    user: FirebaseUser | null,
  ) => Promise<void>
  addHistoryEntry: (
    entry: Omit<WorkoutSet, 'id' | 'date' | 'set' | 'startTime'>,
    set: number,
    startTime: number,
    endTime: number, // When set ended (rest timer started) - used for date field
    user: FirebaseUser | null,
  ) => Promise<string | undefined>
  updateHistoryEntry: (
    entryId: string,
    updates: HistoryEntryUpdates,
    user: FirebaseUser | null,
  ) => Promise<void>
  deleteHistoryEntry: (
    entryId: string,
    user: FirebaseUser | null,
    quickUndo?: boolean,
  ) => Promise<void>
  fetchHistory: (
    user: FirebaseUser | null,
    lastVisible?: WorkoutSet,
  ) => Promise<WorkoutSet[]>
  fetchTodaysCompletions: (
    user: FirebaseUser | null,
    exerciseId: string,
  ) => Promise<void>
  fetchAllTodaysCompletions: (user: FirebaseUser | null) => Promise<void>
  isSetCompleted: (exerciseId: string, setNumber: number) => boolean
  getNextUncompletedSet: (exerciseId: string) => number
  resetSetsFrom: (
    exerciseId: string,
    setNumber: number,
    user: FirebaseUser | null,
  ) => Promise<void>
  arePreviousSetsCompleted: (exerciseId: string, setNumber: number) => boolean
  syncUserData: (
    firebaseUser: FirebaseUser,
    localSettings: Settings,
    localWorkouts: Workout[],
  ) => Promise<void>
  migrateGuestHistory: (user: FirebaseUser) => Promise<WorkoutSet[]>
  migrateGuestWeightLogs: (user: FirebaseUser) => Promise<WeightLog[]>
  migrateGuestCalorieLogs: (user: FirebaseUser) => Promise<CalorieLog[]>
  migrateGuestJournalEntries: (user: FirebaseUser) => Promise<JournalEntry[]>
  syncOfflineQueue: (user: FirebaseUser) => Promise<void>
  fetchFullHistory: (
    user: FirebaseUser | null,
    daysBack?: number,
    propagateErrors?: boolean,
  ) => Promise<WorkoutSet[]>
  fetchRecentExerciseSets: (
    user: FirebaseUser | null,
    exerciseId: string,
    limitCount?: number,
    enoughHistory?: (rows: WorkoutSet[], fromCache: boolean) => boolean,
  ) => Promise<WorkoutSet[]>
  fetchWeightLogs: (user: FirebaseUser | null) => Promise<WeightLog[]>
  addWeightLog: (
    weight: number,
    date: Date,
    user: FirebaseUser | null,
  ) => Promise<void>
  updateWeightLog: (
    id: string,
    weight: number,
    date: Date,
    user: FirebaseUser | null,
  ) => Promise<void>
  deleteWeightLog: (id: string, user: FirebaseUser | null) => Promise<void>
  fetchCalorieLogs: (user: FirebaseUser | null) => Promise<CalorieLog[]>
  addCalorieLog: (
    calories: number,
    date: Date,
    user: FirebaseUser | null,
  ) => Promise<void>
  updateCalorieLog: (
    id: string,
    calories: number,
    date: Date,
    user: FirebaseUser | null,
  ) => Promise<void>
  deleteCalorieLog: (id: string, user: FirebaseUser | null) => Promise<void>
  tdeeConfig: TDEEConfig | null
  loadTDEEConfig: (user?: FirebaseUser | null) => Promise<TDEEConfig | null>
  saveTDEEConfig: (
    config: TDEEConfig,
    user: FirebaseUser | null,
  ) => Promise<void>
  deleteTDEEConfig: (user: FirebaseUser | null) => Promise<void>
  fetchJournalEntries: (user: FirebaseUser | null) => Promise<JournalEntry[]>
  addJournalEntry: (
    note: string,
    date: Date,
    user: FirebaseUser | null,
    supplements?: SupplementLog[],
    propagateErrors?: boolean,
  ) => Promise<void>
  updateJournalEntry: (
    id: string,
    note: string,
    date: Date,
    user: FirebaseUser | null,
    supplements?: SupplementLog[],
  ) => Promise<void>
  deleteJournalEntry: (id: string, user: FirebaseUser | null) => Promise<void>
  setWorkouts: Dispatch<SetStateAction<Workout[]>>
  setSettings: Dispatch<SetStateAction<Settings>>
  activateAccount: (user: FirebaseUser | null) => Promise<void>
  saveActiveSession: (workoutId: string, exerciseIndex: number) => Promise<void>
  loadActiveSession: () => Promise<{
    workoutId: string
    exerciseIndex: number
    savedDay?: string
  } | null>
  clearActiveSession: () => Promise<void>
  clearUserScopedCache: () => Promise<void>
}

const defaultSettings: Settings = {
  countdownSeconds: 5,
  restSeconds: 60,
  maxReps: 15,
  maxSets: 3,
  concentricSeconds: 1,
  eccentricSeconds: 4,
  eccentricCountdownEnabled: true,
  countdownAnnouncementThreshold: 15,
  volume: 1.0,
  statRemindersEnabled: true,
  statRemindersSleepStart: 23,
  statRemindersSleepEnd: 7,
  supplementSuggestions: [
    { name: 'Creatine', defaultDosage: '5g' },
    { name: 'Whey Protein', defaultDosage: '1 scoop' },
    { name: 'Pre-workout', defaultDosage: '1 scoop' },
    { name: 'Fish Oil', defaultDosage: '1 cap' },
    { name: 'Vitamin D3', defaultDosage: '5000 IU' },
    { name: 'Caffeine', defaultDosage: '200mg' },
    { name: 'Multivitamin', defaultDosage: '1 tab' },
    { name: 'Zinc', defaultDosage: '50mg' },
    { name: 'Magnesium', defaultDosage: '400mg' },
    { name: 'BCAA', defaultDosage: '5g' },
    { name: 'Ashwagandha', defaultDosage: '600mg' },
    { name: 'Beta-Alanine', defaultDosage: '3g' },
    { name: 'Citrulline Malate', defaultDosage: '6g' },
    { name: 'L-Glutamine', defaultDosage: '5g' },
    { name: 'L-Theanine', defaultDosage: '200mg' },
  ],
}

export const useData = (): DataHook => {
  const [tdeeConfig, setTdeeConfig] = useState<TDEEConfig | null>(null)
  const [settings, setSettings] = useState<Settings>(defaultSettings)
  const [workouts, setWorkouts] = useState<Workout[]>(() =>
    getDefaultWorkouts(),
  )
  const [todaysCompletions, setTodaysCompletions] = useState<WorkoutSet[]>([])
  const [historyVersion, setHistoryVersion] = useState(0)
  const submittedKeysRef = useRef(new Set<string>())
  const [offlineQueue, showQueue] = useState<WorkoutSet[]>([])
  const session = useRef(newSession())
  const firstAuth = useRef(true)
  const storage = useRef(Promise.resolve())

  // Serialize snapshots across sign-out and rapid re-login. Only a matching
  // session can acknowledge a write, even when the same UID signs in again.
  const publish = useCallback((owner: Session, ops: PendingOp[]) => {
    if (session.current !== owner) return
    owner.ops = ops
    showQueue(queuedSets(ops))
    if (!owner.uid || owner.loading) return
    const key = queueKey(owner.uid)
    storage.current = storage.current
      .then(async () => {
        if (ops.length) await AsyncStorage.setItem(key, JSON.stringify(ops))
        else await AsyncStorage.removeItem(key)
      })
      .catch((e) => console.error('Failed to persist pending writes', e))
  }, [])

  const activateAccount = useCallback(
    async (user: FirebaseUser | null) => {
      const restored = firstAuth.current
      firstAuth.current = false
      const owner = newSession(user?.uid ?? null)
      session.current = owner
      submittedKeysRef.current.clear()
      showQueue([])
      setTodaysCompletions([])
      setWeightLogs([])
      setCalorieLogs([])
      setJournalEntries([])
      setTdeeConfig(null)
      if (!user) {
        // An unowned legacy queue on a signed-out device must never be
        // attributed to a subsequent account on its next cold start.
        if (restored)
          await AsyncStorage.setItem('queueOwnerChecked', '1').catch(
            console.error,
          )
        return
      }
      owner.loading = true
      try {
        await storage.current
        const stored = await AsyncStorage.getItem(queueKey(user.uid))
        // The old global queues have no owner. Only the account restored at
        // startup can adopt them, never a later interactive sign-in.
        const legacy =
          restored &&
          !stored &&
          !(await AsyncStorage.getItem('queueOwnerChecked'))
            ? await Promise.all([
                AsyncStorage.getItem(OFFLINE_QUEUE_KEY),
                AsyncStorage.getItem(PENDING_OPS_KEY),
              ])
            : []
        if (session.current !== owner) return
        const ops: PendingOp[] = stored
          ? JSON.parse(stored)
          : [
              ...JSON.parse(legacy[0] || '[]').map(historyOp),
              ...JSON.parse(legacy[1] || '[]'),
            ]
        owner.loading = false
        if (!Array.isArray(ops)) throw new Error('Invalid offline queue')
        const merged = owner.ops.reduce(appendOp, ops)
        publish(owner, merged)
        setTodaysCompletions((prev) =>
          overlayHistory(prev, merged, todaySets(merged)),
        )
        if (legacy.some(Boolean)) {
          await storage.current
          if (await AsyncStorage.getItem(queueKey(user.uid))) {
            await AsyncStorage.multiRemove([OFFLINE_QUEUE_KEY, PENDING_OPS_KEY])
          }
        }
        if (restored) await AsyncStorage.setItem('queueOwnerChecked', '1')
      } catch (error) {
        console.error('Failed to restore offline writes', error)
      } finally {
        owner.loading = false
      }
    },
    [publish],
  )

  const acknowledge = useCallback(
    (owner: Session, sent: PendingOp[]) => {
      const remaining = owner.ops.filter((op) => !sent.includes(op))
      if (remaining.length !== owner.ops.length) publish(owner, remaining)
    },
    [publish],
  )

  const enqueue = useCallback(
    (user: FirebaseUser, ops: PendingOp[]) => {
      const owner = session.current
      if (owner.uid === undefined) owner.uid = user.uid
      if (owner.uid !== user.uid) return
      publish(owner, ops.reduce(appendOp, owner.ops))
      return owner
    },
    [publish],
  )

  const syncLogDoc = useCallback(
    (user: FirebaseUser, op: PendingOp) => {
      const owner = enqueue(user, [op])
      if (!owner) return
      const latest = owner.ops[owner.ops.length - 1]
      void (async () => {
        try {
          if (latest.kind === 'userDoc') {
            const ref = doc(db, 'users', user.uid)
            if (latest.data === null)
              await updateDoc(ref, { [latest.field]: deleteField() })
            else
              await setDoc(
                ref,
                { [latest.field]: latest.data },
                { merge: true },
              )
          } else {
            const ref = doc(db, 'users', user.uid, latest.coll, latest.id)
            if (latest.kind === 'delete') await deleteDoc(ref)
            else if (latest.kind === 'edit')
              await updateDoc(ref, historyPatch(latest.data))
            else
              await setDoc(
                ref,
                stripUndefined(
                  reviveTimestamps({ ...latest.data, id: latest.id }),
                ),
              )
          }
          acknowledge(owner, [latest])
        } catch (error) {
          console.error('Write remains queued for retry', error)
        }
      })()
    },
    [enqueue, acknowledge],
  )

  const syncUserDocField = useCallback(
    (user: FirebaseUser, field: UserDocField, data: unknown) => {
      syncLogDoc(user, { kind: 'userDoc', field, data })
    },
    [syncLogDoc],
  )

  const syncOfflineQueue = useCallback(
    async (user: FirebaseUser) => {
      const owner = session.current
      if (
        owner.uid !== user.uid ||
        owner.loading ||
        owner.flushing ||
        !owner.ops.length
      )
        return
      owner.flushing = true
      try {
        // A rejected preference must never block a workout or another log.
        await Promise.all(
          owner.ops.map(async (op) => {
            try {
              const batch = writeBatch(db)
              if (op.kind === 'userDoc') {
                batch.set(
                  doc(db, 'users', user.uid),
                  { [op.field]: op.data === null ? deleteField() : op.data },
                  { merge: true },
                )
              } else {
                const ref = doc(db, 'users', user.uid, op.coll, op.id)
                if (op.kind === 'delete') batch.delete(ref)
                else if (op.kind === 'edit')
                  batch.update(ref, historyPatch(op.data))
                else
                  batch.set(
                    ref,
                    stripUndefined(reviveTimestamps({ ...op.data, id: op.id })),
                  )
              }
              await batch.commit()
              acknowledge(owner, [op])
            } catch (error) {
              console.error('Failed to sync offline queue', error)
            }
          }),
        )
      } finally {
        owner.flushing = false
      }
    },
    [acknowledge],
  )

  const loadSettings = useCallback(async (): Promise<Settings> => {
    try {
      const pending = session.current.ops.find(
        (op) => op.kind === 'userDoc' && op.field === 'settings',
      )
      const savedSettings =
        pending?.kind === 'userDoc'
          ? JSON.stringify(pending.data)
          : await AsyncStorage.getItem('repCounterSettings')
      if (savedSettings) {
        const parsed = JSON.parse(savedSettings)
        // Merge with defaults to ensure new settings properties have values for existing users
        const mergedSettings = { ...defaultSettings, ...parsed }
        setSettings(mergedSettings)
        return mergedSettings
      }
      setSettings(defaultSettings)
      return defaultSettings
    } catch (e) {
      console.error('Failed to load settings.', e)
      return defaultSettings
    }
  }, [])

  const saveSettings = useCallback(
    async (newSettings: Settings, user: FirebaseUser | null) => {
      try {
        setSettings(newSettings)
        await AsyncStorage.setItem(
          'repCounterSettings',
          JSON.stringify(newSettings),
        )

        if (user) {
          syncUserDocField(user, 'settings', newSettings)
        }
      } catch (e) {
        console.error('Failed to save settings.', e)
      }
    },
    [syncUserDocField],
  )

  const loadGuestCompletions = useCallback(async (exerciseId?: string) => {
    const owner = session.current
    try {
      const raw = await AsyncStorage.getItem(
        `todaysCompletions-${getLocalDateString()}`,
      )
      if (session.current !== owner) return
      const entries: SerializedWorkoutSetData[] = raw ? JSON.parse(raw) : []
      setTodaysCompletions(
        entries
          .filter((item) => !exerciseId || item.exerciseId === exerciseId)
          .map(reviveSet),
      )
    } catch (e) {
      if (session.current !== owner) return
      console.error("Failed to fetch guest's today's completions", e)
      setTodaysCompletions([])
    }
  }, [])

  const fetchAllTodaysCompletions = useCallback(
    async (user: FirebaseUser | null) => {
      const owner = session.current
      if (!user) return loadGuestCompletions()

      const today = new Date()
      today.setHours(0, 0, 0, 0)
      const startOfToday = Timestamp.fromDate(today)

      try {
        const historyCollectionRef = collection(
          db,
          'users',
          user.uid,
          'history',
        )
        const q = query(historyCollectionRef, where('date', '>=', startOfToday))
        const querySnapshot = await getDocs(q)
        if (session.current !== owner) return
        const todaysSets = querySnapshot.docs.map((doc) => ({
          id: doc.id,
          ...doc.data(),
        })) as WorkoutSet[]
        const ops = session.current.ops
        if (owner.uid === undefined || owner.uid === user.uid)
          setTodaysCompletions(overlayHistory(todaysSets, ops, todaySets(ops)))
      } catch (e) {
        if (session.current !== owner) return
        console.error("Failed to fetch all of today's completions", e)
        setTodaysCompletions(todaySets(session.current.ops))
      }
    },
    [loadGuestCompletions],
  )

  const loadWorkouts = useCallback(async (): Promise<Workout[]> => {
    try {
      const pending = session.current.ops.find(
        (op) => op.kind === 'userDoc' && op.field === 'workouts',
      )
      const savedWorkouts =
        pending?.kind === 'userDoc'
          ? JSON.stringify(pending.data)
          : await AsyncStorage.getItem('workouts')
      if (savedWorkouts) {
        const parsed = JSON.parse(savedWorkouts)
        if (Array.isArray(parsed) && parsed.length > 0) {
          setWorkouts(parsed)
          return parsed
        }
      }
      const defaultWorkouts = getDefaultWorkouts()
      setWorkouts(defaultWorkouts)
      await AsyncStorage.setItem('workouts', JSON.stringify(defaultWorkouts))
      return defaultWorkouts
    } catch (e) {
      console.error('Failed to load workouts.', e)
      const defaultWorkouts = getDefaultWorkouts()
      setWorkouts(defaultWorkouts)
      return defaultWorkouts
    }
  }, [])

  const saveWorkouts = useCallback(
    async (newWorkouts: Workout[], user: FirebaseUser | null) => {
      try {
        setWorkouts(newWorkouts)
        await AsyncStorage.setItem('workouts', JSON.stringify(newWorkouts))
        if (user) {
          syncUserDocField(user, 'workouts', newWorkouts)
        }
      } catch (e) {
        console.error('Failed to save workouts', e)
      }
    },
    [syncUserDocField],
  )

  const addHistoryEntry = useCallback(
    async (
      entry: Omit<WorkoutSet, 'id' | 'date' | 'set' | 'startTime'>,
      set: number,
      startTime: number,
      endTime: number, // When set ended (rest timer started) - used for date field
      user: FirebaseUser | null,
    ) => {
      // Dedup guard: prevent duplicate writes if called twice for the same set
      const dedupeKey = `${entry.exerciseId}-${set}-${endTime}`
      if (submittedKeysRef.current.has(dedupeKey)) {
        return
      }
      submittedKeysRef.current.add(dedupeKey)

      const newEntryBase = {
        ...entry,
        set,
        startTime: startTime > 0 ? Timestamp.fromMillis(startTime) : null,
        date: endTime > 0 ? Timestamp.fromMillis(endTime) : Timestamp.now(),
      }

      if (user) {
        // Local-first: commit to state and the persisted offline queue before
        // any network I/O. Offline, the Firestore write below hangs without
        // rejecting, so a set that isn't stored locally first is lost if the
        // app is killed before connectivity returns.
        const docRef = doc(collection(db, 'users', user.uid, 'history'))
        const newEntry: WorkoutSet = { ...newEntryBase, id: docRef.id }
        setTodaysCompletions((prev) => [...prev, newEntry])
        setHistoryVersion((v) => v + 1)
        syncLogDoc(user, historyOp(newEntry))
        return newEntry.id
      } else {
        // Guest user
        try {
          const newEntry: WorkoutSet = {
            ...newEntryBase,
            id: `${Date.now()}-${entry.exerciseId}-${set}`,
          }

          // Save to today's completions
          const todayKey = `todaysCompletions-${getLocalDateString()}`
          const savedCompletionsRaw = await AsyncStorage.getItem(todayKey)
          const savedCompletions = savedCompletionsRaw
            ? JSON.parse(savedCompletionsRaw)
            : []
          const updatedCompletions = [...savedCompletions, newEntry]
          await AsyncStorage.setItem(
            todayKey,
            JSON.stringify(updatedCompletions),
          )

          // Save to full history
          const historyKey = 'guestHistory'
          const savedHistoryRaw = await AsyncStorage.getItem(historyKey)
          const savedHistory = savedHistoryRaw
            ? JSON.parse(savedHistoryRaw)
            : []
          const updatedHistory = [...savedHistory, newEntry]
          await AsyncStorage.setItem(historyKey, JSON.stringify(updatedHistory))

          setTodaysCompletions((prev) => [...prev, newEntry])
          setHistoryVersion((v) => v + 1)
          return newEntry.id
        } catch (e) {
          console.error('Failed to save guest history entry', e)
        }
      }
    },
    [syncLogDoc],
  )

  const updateHistoryEntry = useCallback(
    async (
      entryId: string,
      updates: HistoryEntryUpdates,
      user: FirebaseUser | null,
    ) => {
      // Keep today's completions in sync so the workout screen reflects
      // edits made from the history screen.
      const syncTodaysCompletions = () =>
        setTodaysCompletions((prev) =>
          prev.map((item) =>
            item.id === entryId ? mergeHistoryUpdates(item, updates) : item,
          ),
        )

      if (user) {
        syncLogDoc(user, {
          kind: 'edit',
          coll: 'history',
          id: entryId,
          data: updates,
        })
        syncTodaysCompletions()
      } else {
        // Guest user
        try {
          // Update in full history
          const historyKey = 'guestHistory'
          const savedHistoryRaw = await AsyncStorage.getItem(historyKey)
          if (savedHistoryRaw) {
            const allHistory = JSON.parse(savedHistoryRaw)
            const updatedHistory = allHistory.map((item: WorkoutSet) =>
              item.id === entryId ? mergeHistoryUpdates(item, updates) : item,
            )
            await AsyncStorage.setItem(
              historyKey,
              JSON.stringify(updatedHistory),
            )
          }

          // Update in today's completions if it's from today
          const todayKey = `todaysCompletions-${getLocalDateString()}`
          const savedCompletionsRaw = await AsyncStorage.getItem(todayKey)
          if (savedCompletionsRaw) {
            const allCompletions = JSON.parse(savedCompletionsRaw)
            const updatedCompletions = allCompletions.map((item: WorkoutSet) =>
              item.id === entryId ? mergeHistoryUpdates(item, updates) : item,
            )
            await AsyncStorage.setItem(
              todayKey,
              JSON.stringify(updatedCompletions),
            )
          }

          syncTodaysCompletions()
        } catch (e) {
          console.error('Failed to update guest history entry', e)
        }
      }
    },
    [syncLogDoc],
  )

  const deleteHistoryEntry = useCallback(
    async (entryId: string, user: FirebaseUser | null, quickUndo = false) => {
      // Keep today's completions in sync so a set deleted from the history
      // screen is no longer marked as completed on the workout screen.
      const syncTodaysCompletions = () =>
        setTodaysCompletions((prev) =>
          prev.filter((item) => item.id !== entryId),
        )

      if (user) {
        syncLogDoc(user, { kind: 'delete', coll: 'history', id: entryId })
        syncTodaysCompletions()
        setHistoryVersion((v) => v + 1)
      } else {
        // Guest user
        try {
          // Delete from full history
          const historyKey = 'guestHistory'
          const savedHistoryRaw = await AsyncStorage.getItem(historyKey)
          if (savedHistoryRaw) {
            const allHistory = JSON.parse(savedHistoryRaw)
            const updatedHistory = allHistory.filter(
              (item: WorkoutSet) => item.id !== entryId,
            )
            await AsyncStorage.setItem(
              historyKey,
              JSON.stringify(updatedHistory),
            )
          }

          // Delete from today's completions if applicable
          const todayKey = `todaysCompletions-${getLocalDateString()}`
          const savedCompletionsRaw = await AsyncStorage.getItem(todayKey)
          if (savedCompletionsRaw) {
            const allCompletions = JSON.parse(savedCompletionsRaw)
            const updatedCompletions = allCompletions.filter(
              (item: WorkoutSet) => item.id !== entryId,
            )
            await AsyncStorage.setItem(
              todayKey,
              JSON.stringify(updatedCompletions),
            )
          }

          syncTodaysCompletions()
          setHistoryVersion((v) => v + 1)
        } catch (e) {
          if (quickUndo) throw e
          console.error('Failed to delete guest history entry', e)
        }
      }
    },
    [syncLogDoc],
  )

  const fetchHistory = useCallback(
    async (user: FirebaseUser | null, lastVisible?: WorkoutSet) => {
      if (user) {
        try {
          const historyCollectionRef = collection(
            db,
            'users',
            user.uid,
            'history',
          )
          // Order by document ID as a tiebreaker so entries sharing the
          // exact same date timestamp aren't skipped across page boundaries.
          const q = query(
            historyCollectionRef,
            orderBy('date', 'desc'),
            orderBy(documentId(), 'desc'),
            limit(20),
            ...(lastVisible
              ? [startAfter(lastVisible.date, lastVisible.id)]
              : []),
          )

          const querySnapshot = await getDocs(q)
          const newHistory = querySnapshot.docs.map((doc) => ({
            id: doc.id,
            ...doc.data(),
          })) as WorkoutSet[]

          return overlayHistory(newHistory, session.current.ops)
        } catch (e) {
          console.error('Failed to fetch history', e)
          return []
        }
      } else {
        // Guest user
        try {
          const historyKey = 'guestHistory'
          const savedHistoryRaw = await AsyncStorage.getItem(historyKey)
          if (!savedHistoryRaw) return []

          const allHistory = JSON.parse(savedHistoryRaw)
            .map(reviveSet)
            .sort(
              (a: WorkoutSet, b: WorkoutSet) =>
                b.date.toMillis() - a.date.toMillis(),
            )

          const startIndex = lastVisible
            ? allHistory.findIndex(
                (item: WorkoutSet) => item.id === lastVisible.id,
              ) + 1
            : 0

          if (startIndex >= allHistory.length) return []

          const newHistory = allHistory.slice(startIndex, startIndex + 20)
          return newHistory
        } catch (e) {
          console.error('Failed to fetch guest history', e)
          return []
        }
      }
    },
    [],
  )

  const fetchTodaysCompletions = useCallback(
    async (user: FirebaseUser | null, exerciseId: string) => {
      const owner = session.current
      if (user) {
        const today = new Date()
        today.setHours(0, 0, 0, 0)
        const startOfToday = Timestamp.fromDate(today)

        try {
          const historyCollectionRef = collection(
            db,
            'users',
            user.uid,
            'history',
          )
          const q = query(
            historyCollectionRef,
            where('exerciseId', '==', exerciseId),
            where('date', '>=', startOfToday),
          )
          const querySnapshot = await getDocs(q)
          if (session.current !== owner) return
          const todaysSets = querySnapshot.docs.map((doc) => ({
            id: doc.id,
            ...doc.data(),
          })) as WorkoutSet[]
          const ops = session.current.ops
          if (owner.uid === undefined || owner.uid === user.uid)
            setTodaysCompletions(
              overlayHistory(todaysSets, ops, todaySets(ops, exerciseId)),
            )
        } catch (e) {
          if (session.current !== owner) return
          console.error("Failed to fetch today's completions", e)
          setTodaysCompletions(todaySets(session.current.ops, exerciseId))
        }
      } else {
        await loadGuestCompletions(exerciseId)
      }
    },
    [loadGuestCompletions],
  )

  const isSetCompleted = useCallback(
    (exerciseId: string, setNumber: number): boolean => {
      return todaysCompletions.some(
        (c) => c.exerciseId === exerciseId && c.set === setNumber,
      )
    },
    [todaysCompletions],
  )

  const arePreviousSetsCompleted = useCallback(
    (exerciseId: string, setNumber: number): boolean => {
      if (setNumber <= 1) {
        return true
      }

      const completedSets = todaysCompletions
        .filter((c) => c.exerciseId === exerciseId)
        .map((c) => c.set)

      for (let i = 1; i < setNumber; i++) {
        if (!completedSets.includes(i)) {
          return false
        }
      }
      return true
    },
    [todaysCompletions],
  )

  const getNextUncompletedSet = useCallback(
    (exerciseId: string): number => {
      const completedSets = todaysCompletions
        .filter((c) => c.exerciseId === exerciseId)
        .map((c) => c.set)
        .sort((a, b) => a - b)

      if (completedSets.length === 0) return 1

      let nextSet = 1
      for (const set of completedSets) {
        if (set === nextSet) {
          nextSet++
        } else {
          break
        }
      }
      return nextSet
    },
    [todaysCompletions],
  )

  const resetSetsFrom = useCallback(
    async (
      exerciseId: string,
      setNumber: number,
      user: FirebaseUser | null,
    ) => {
      if (user) {
        const setsToRemove = todaysCompletions.filter(
          (c) => c.exerciseId === exerciseId && c.set >= setNumber,
        )
        if (setsToRemove.length === 0) return

        const deletes = setsToRemove.map(
          ({ id }): PendingOp => ({ kind: 'delete', coll: 'history', id }),
        )
        const owner = enqueue(user, deletes)
        if (!owner) return
        setTodaysCompletions((prev) => overlayHistory(prev, deletes))
        setHistoryVersion((v) => v + 1)
        void (async () => {
          try {
            const batch = writeBatch(db)
            setsToRemove.forEach((s) =>
              batch.delete(doc(db, 'users', user.uid, 'history', s.id)),
            )
            await batch.commit()
            acknowledge(owner, deletes)
          } catch (error) {
            console.error('Failed to reset sets', error)
          }
        })()
      } else {
        // Guest user
        try {
          // Collect the ids of today's matching entries so the full-history
          // filter below only removes today's sets, never entries with the
          // same exercise/set number from previous days.
          const todayKey = `todaysCompletions-${getLocalDateString()}`
          const savedCompletionsRaw = await AsyncStorage.getItem(todayKey)
          const savedCompletions: WorkoutSet[] = savedCompletionsRaw
            ? JSON.parse(savedCompletionsRaw)
            : []
          const removedIds = new Set(
            [...savedCompletions, ...todaysCompletions]
              .filter((c) => c.exerciseId === exerciseId && c.set >= setNumber)
              .map((c) => c.id),
          )
          if (removedIds.size === 0) return

          setTodaysCompletions((prev) =>
            prev.filter((c) => !removedIds.has(c.id)),
          )

          // Update today's completions in AsyncStorage
          if (savedCompletionsRaw) {
            const updatedCompletions = savedCompletions.filter(
              (c) => !removedIds.has(c.id),
            )
            await AsyncStorage.setItem(
              todayKey,
              JSON.stringify(updatedCompletions),
            )
          }

          // Update full history in AsyncStorage
          const historyKey = 'guestHistory'
          const savedHistoryRaw = await AsyncStorage.getItem(historyKey)
          if (savedHistoryRaw) {
            const allHistory = JSON.parse(savedHistoryRaw)
            const updatedHistory = allHistory.filter(
              (c: WorkoutSet) => !removedIds.has(c.id),
            )
            await AsyncStorage.setItem(
              historyKey,
              JSON.stringify(updatedHistory),
            )
          }
          setHistoryVersion((v) => v + 1)
        } catch (e) {
          console.error('Failed to reset guest sets', e)
        }
      }
    },
    [todaysCompletions, enqueue, acknowledge],
  )

  const migrateGuestHistory = useCallback(
    async (user: FirebaseUser): Promise<WorkoutSet[]> => {
      try {
        const historyKey = 'guestHistory'
        const savedHistoryRaw = await AsyncStorage.getItem(historyKey)
        if (!savedHistoryRaw) return []

        const parsedHistory = JSON.parse(savedHistoryRaw)
        if (!Array.isArray(parsedHistory)) {
          console.warn(
            'Guest history in AsyncStorage is not an array, skipping migration.',
          )
          return []
        }

        const guestHistory: WorkoutSet[] = parsedHistory
          .filter(
            (item) =>
              item && item.date && typeof item.date.seconds === 'number',
          )
          .map(reviveSet)

        if (guestHistory.length === 0) return []

        const batch = writeBatch(db)
        const historyCollectionRef = collection(
          db,
          'users',
          user.uid,
          'history',
        )
        const migratedEntries: WorkoutSet[] = []

        guestHistory.forEach((entry) => {
          const docRef = doc(historyCollectionRef, encodeURIComponent(entry.id))
          const migrated = { ...entry, id: docRef.id }
          batch.set(docRef, migrated)
          migratedEntries.push(migrated)
        })

        await batch.commit()
        await AsyncStorage.removeItem(historyKey)
        await AsyncStorage.removeItem(
          `todaysCompletions-${getLocalDateString()}`,
        )

        return migratedEntries
      } catch (e) {
        console.error('Failed to migrate guest history', e)
        return []
      }
    },
    [],
  )

  const migrateGuestWeightLogs = useCallback(
    async (user: FirebaseUser): Promise<WeightLog[]> => {
      try {
        const key = 'guestWeightLogs'
        const savedRaw = await AsyncStorage.getItem(key)
        if (!savedRaw) return []

        const parsed = JSON.parse(savedRaw)
        if (!Array.isArray(parsed)) return []

        const guestLogs: WeightLog[] = parsed
          .filter(
            (item) =>
              item && item.date && typeof item.date.seconds === 'number',
          )
          .map((item: SerializedWeightLog) => ({
            ...item,
            date: new Timestamp(item.date.seconds, item.date.nanoseconds),
          }))

        if (guestLogs.length === 0) return []

        const batch = writeBatch(db)
        const collRef = collection(db, 'users', user.uid, 'weightLogs')
        const migrated: WeightLog[] = []

        guestLogs.forEach((entry) => {
          const docRef = doc(collRef) // Create a new doc with a new ID
          batch.set(docRef, { ...entry, id: docRef.id })
          migrated.push({ ...entry, id: docRef.id })
        })

        await batch.commit()
        await AsyncStorage.removeItem(key)
        return migrated
      } catch (e) {
        console.error('Failed to migrate guest weight logs', e)
        return []
      }
    },
    [],
  )

  const migrateGuestCalorieLogs = useCallback(
    async (user: FirebaseUser): Promise<CalorieLog[]> => {
      try {
        const key = 'guestCalorieLogs'
        const savedRaw = await AsyncStorage.getItem(key)
        if (!savedRaw) return []

        const parsed = JSON.parse(savedRaw)
        if (!Array.isArray(parsed)) return []

        const guestLogs: CalorieLog[] = parsed
          .filter(
            (item) =>
              item && item.date && typeof item.date.seconds === 'number',
          )
          .map((item: SerializedCalorieLog) => ({
            ...item,
            date: new Timestamp(item.date.seconds, item.date.nanoseconds),
          }))

        if (guestLogs.length === 0) return []

        const batch = writeBatch(db)
        const collRef = collection(db, 'users', user.uid, 'calorieLogs')
        const migrated: CalorieLog[] = []

        guestLogs.forEach((entry) => {
          const docRef = doc(collRef) // Create a new doc with a new ID
          batch.set(docRef, { ...entry, id: docRef.id })
          migrated.push({ ...entry, id: docRef.id })
        })

        await batch.commit()
        await AsyncStorage.removeItem(key)
        return migrated
      } catch (e) {
        console.error('Failed to migrate guest calorie logs', e)
        return []
      }
    },
    [],
  )

  const migrateGuestJournalEntries = useCallback(
    async (user: FirebaseUser): Promise<JournalEntry[]> => {
      try {
        const key = 'guestJournalEntries'
        const savedRaw = await AsyncStorage.getItem(key)
        if (!savedRaw) return []

        const parsed = JSON.parse(savedRaw)
        if (!Array.isArray(parsed)) return []

        const guestEntries: JournalEntry[] = parsed
          .filter(
            (item) =>
              item && item.date && typeof item.date.seconds === 'number',
          )
          .map((item: SerializedJournalEntry) => ({
            ...item,
            date: new Timestamp(item.date.seconds, item.date.nanoseconds),
          }))

        if (guestEntries.length === 0) return []

        const batch = writeBatch(db)
        const collRef = collection(db, 'users', user.uid, 'journalEntries')
        const migrated: JournalEntry[] = []

        guestEntries.forEach((entry) => {
          // eslint-disable-next-line @typescript-eslint/no-unused-vars
          const { id, ...dataToUpload } = entry
          const docRef = doc(collRef) // Create a new doc with a new ID
          batch.set(docRef, dataToUpload)
          migrated.push({ ...entry, id: docRef.id })
        })

        await batch.commit()
        await AsyncStorage.removeItem(key)
        return migrated
      } catch (e) {
        console.error('Failed to migrate guest journal entries', e)
        return []
      }
    },
    [],
  )

  const migrateGuestTDEEConfig = useCallback(
    async (user: FirebaseUser): Promise<void> => {
      try {
        const saved = await AsyncStorage.getItem(GUEST_TDEE_CONFIG_KEY)
        if (saved) {
          const parsed = JSON.parse(saved) as TDEEConfig
          const docRef = doc(db, 'users', user.uid)
          await setDoc(docRef, { tdeeConfig: parsed }, { merge: true })
          await AsyncStorage.removeItem(GUEST_TDEE_CONFIG_KEY)
        }
      } catch (e) {
        console.error('Failed to migrate guest TDEE config', e)
      }
    },
    [],
  )

  const syncUserData = useCallback(
    async (
      firebaseUser: FirebaseUser,
      localSettings: Settings,
      localWorkouts: Workout[],
    ) => {
      const owner = session.current
      try {
        // Replay before migration so a stalled guest upload cannot block
        // pending account writes. The SDK applies these locally on dispatch.
        void syncOfflineQueue(firebaseUser)
        // Step 1: Migrate local data to Firestore
        await migrateGuestHistory(firebaseUser)
        if (session.current !== owner) return
        await migrateGuestWeightLogs(firebaseUser)
        if (session.current !== owner) return
        await migrateGuestCalorieLogs(firebaseUser)
        if (session.current !== owner) return
        await migrateGuestJournalEntries(firebaseUser)
        if (session.current !== owner) return
        await migrateGuestTDEEConfig(firebaseUser)
        if (session.current !== owner) return

        const userDocRef = doc(db, 'users', firebaseUser.uid)
        const userDoc = await getDoc(userDocRef)
        if (session.current !== owner) return

        // Step 2: Create user document if it doesn't exist
        if (!userDoc.exists()) {
          console.log('New user detected, creating document...')
          await setDoc(userDocRef, {
            email: firebaseUser.email,
            name: firebaseUser.displayName,
            settings: localSettings,
            workouts: localWorkouts,
          })
        }

        // Step 3: Fetch all data from Firestore to ensure local state is a mirror of the server
        console.log('Fetching latest user data from Firestore...')
        const freshUserDoc = await getDoc(userDocRef) // Re-fetch in case it was just created
        if (session.current !== owner) return
        if (freshUserDoc.exists()) {
          const userData = { ...freshUserDoc.data() }
          for (const op of owner.ops) {
            if (op.kind === 'userDoc') userData[op.field] = op.data
          }
          // Sync Settings
          if (userData.settings) {
            // Merge with defaults to ensure new settings properties have values for existing users
            const mergedSettings = { ...defaultSettings, ...userData.settings }
            setSettings(mergedSettings)
            await AsyncStorage.setItem(
              'repCounterSettings',
              JSON.stringify(mergedSettings),
            )
          }
          if (session.current !== owner) return
          // Sync Workouts
          if (
            userData.workouts &&
            Array.isArray(userData.workouts) &&
            userData.workouts.length > 0
          ) {
            setWorkouts(userData.workouts)
            await AsyncStorage.setItem(
              'workouts',
              JSON.stringify(userData.workouts),
            )
          }
          if (session.current !== owner) return
          // Sync TDEE Config
          if (userData.tdeeConfig) {
            setTdeeConfig(userData.tdeeConfig)
            await AsyncStorage.setItem(
              TDEE_CONFIG_CACHE_KEY,
              JSON.stringify(userData.tdeeConfig),
            )
          }
        }

        if (session.current !== owner) return
        // Step 4: Fetch a fresh copy of today's completions
        await fetchAllTodaysCompletions(firebaseUser)
      } catch (error) {
        console.error('Error syncing user data:', error)
      }
    },
    [
      migrateGuestHistory,
      migrateGuestWeightLogs,
      migrateGuestCalorieLogs,
      migrateGuestJournalEntries,
      migrateGuestTDEEConfig,
      syncOfflineQueue,
      fetchAllTodaysCompletions,
    ],
  )

  const fetchFullHistory = useCallback(
    async (
      user: FirebaseUser | null,
      daysBack: number = 90,
      propagateErrors = false,
    ): Promise<WorkoutSet[]> => {
      const cutoffDate = new Date()
      cutoffDate.setDate(cutoffDate.getDate() - daysBack)
      cutoffDate.setHours(0, 0, 0, 0)
      const cutoffTimestamp = Timestamp.fromDate(cutoffDate)

      if (user) {
        try {
          const historyCollectionRef = collection(
            db,
            'users',
            user.uid,
            'history',
          )
          const q = query(
            historyCollectionRef,
            where('date', '>=', cutoffTimestamp),
            orderBy('date', 'desc'),
          )
          const querySnapshot = await getDocs(q)
          return overlayHistory(
            querySnapshot.docs.map((doc) => ({
              id: doc.id,
              ...doc.data(),
            })) as WorkoutSet[],
            session.current.ops,
          )
        } catch (e) {
          if (propagateErrors) throw e
          console.error('Failed to fetch full history', e)
          return []
        }
      } else {
        // Guest user
        try {
          const historyKey = 'guestHistory'
          const savedHistoryRaw = await AsyncStorage.getItem(historyKey)
          if (!savedHistoryRaw) return []

          const allHistory = JSON.parse(savedHistoryRaw)
            .map(reviveSet)
            .filter((item: WorkoutSet) => item.date.toDate() >= cutoffDate)
            .sort(
              (a: WorkoutSet, b: WorkoutSet) =>
                b.date.toMillis() - a.date.toMillis(),
            )

          return allHistory
        } catch (e) {
          if (propagateErrors) throw e
          console.error('Failed to fetch guest full history', e)
          return []
        }
      }
    },
    [],
  )

  // The newest sets logged for a single exercise, newest first. Small and
  // targeted so the workout screen can show "last time" without pulling the
  // whole 90-day history the analytics screen uses. Served by the existing
  // (exerciseId, date) composite index.
  const fetchRecentExerciseSets = useCallback(
    async (
      user: FirebaseUser | null,
      exerciseId: string,
      limitCount: number = 40,
      enoughHistory?: (rows: WorkoutSet[], fromCache: boolean) => boolean,
    ): Promise<WorkoutSet[]> => {
      if (!exerciseId) return []

      if (user) {
        const historyCollectionRef = collection(
          db,
          'users',
          user.uid,
          'history',
        )
        // Page past unrelated gyms and machines so a less frequently used
        // setup still has a last session. Keep the existing composite index.
        const base = query(
          historyCollectionRef,
          where('exerciseId', '==', exerciseId),
          orderBy('date', 'desc'),
          limit(limitCount),
        )
        let page = await getDocs(base)
        const fromCache = !!page.metadata?.fromCache
        const rows: WorkoutSet[] = []
        while (true) {
          // A cursor from a partial cache can skip newer server rows. Retry
          // from the first page if the source changes in either direction.
          if (!!page.metadata?.fromCache !== fromCache) {
            throw new Error('History source changed during pagination')
          }
          // An offline cache miss cannot confirm that the user has no sets.
          if (fromCache && !page.docs.length && !rows.length) {
            throw new Error('Recent history unavailable offline')
          }
          for (const doc of page.docs) {
            const row = { id: doc.id, ...doc.data() } as WorkoutSet
            rows.push(row)
          }
          if (
            !enoughHistory ||
            enoughHistory(rows, fromCache) ||
            page.docs.length < limitCount ||
            !page.docs.length
          )
            break
          page = await getDocs(
            query(base, startAfter(page.docs[page.docs.length - 1])),
          )
        }
        return overlayHistory(rows, session.current.ops)
      }

      const savedHistoryRaw = await AsyncStorage.getItem('guestHistory')
      if (savedHistoryRaw === null) return []
      const parsed = JSON.parse(savedHistoryRaw)
      if (!Array.isArray(parsed)) throw new Error('Invalid guest history')
      return parsed
        .filter(
          (item: SerializedWorkoutSetData) =>
            item?.exerciseId === exerciseId && item?.date,
        )
        .map(reviveSet)
        .sort(
          (a: WorkoutSet, b: WorkoutSet) =>
            b.date.toMillis() - a.date.toMillis(),
        )
        .slice(0, enoughHistory ? undefined : limitCount) as WorkoutSet[]
    },
    [],
  )

  const [rawWeightLogs, setWeightLogs] = useState<WeightLog[]>([])
  const [rawCalorieLogs, setCalorieLogs] = useState<CalorieLog[]>([])
  const [journalEntries, setJournalEntries] = useState<JournalEntry[]>([])

  const fetchWeightLogs = useCallback(
    async (user: FirebaseUser | null): Promise<WeightLog[]> => {
      const owner = session.current
      if (user) {
        try {
          const collRef = collection(db, 'users', user.uid, 'weightLogs')
          const q = query(collRef, orderBy('date', 'desc'))
          const querySnapshot = await getDocs(q)
          if (session.current !== owner) return []
          const logs = querySnapshot.docs.map((doc) => ({
            id: doc.id,
            ...doc.data(),
          })) as WeightLog[]
          setWeightLogs(logs)
          return logs
        } catch (e) {
          if (session.current !== owner) return []
          console.error('Failed to fetch weight logs', e)
          return []
        }
      } else {
        // Guest user
        try {
          const key = 'guestWeightLogs'
          const savedRaw = await AsyncStorage.getItem(key)
          if (session.current !== owner) return []
          if (!savedRaw) {
            setWeightLogs([])
            return []
          }

          const parsed = JSON.parse(savedRaw)
          const guestLogs = parsed
            .map((item: SerializedWeightLog) => ({
              ...item,
              date: new Timestamp(item.date.seconds, item.date.nanoseconds),
            }))
            .sort(
              (a: WeightLog, b: WeightLog) =>
                b.date.toMillis() - a.date.toMillis(),
            )

          setWeightLogs(guestLogs)
          return guestLogs
        } catch (e) {
          if (session.current !== owner) return []
          console.error('Failed to fetch guest weight logs', e)
          return []
        }
      }
    },
    [],
  )

  const addWeightLog = useCallback(
    async (weight: number, date: Date, user: FirebaseUser | null) => {
      const newLogBase = {
        weight,
        weightUnit: tdeeConfig?.weightUnit ?? 'kg',
        date: Timestamp.fromDate(date),
      }

      if (user) {
        const docRef = doc(collection(db, 'users', user.uid, 'weightLogs'))
        const newEntry = {
          id: docRef.id,
          ...newLogBase,
        }
        setWeightLogs((prev) =>
          [newEntry, ...prev].sort(
            (a, b) => b.date.toMillis() - a.date.toMillis(),
          ),
        )
        syncLogDoc(user, {
          kind: 'set',
          coll: 'weightLogs',
          id: docRef.id,
          data: newLogBase,
        })
      } else {
        // Guest user
        try {
          const key = 'guestWeightLogs'
          const savedRaw = await AsyncStorage.getItem(key)
          const guestLogs = savedRaw ? JSON.parse(savedRaw) : []
          const newEntry = {
            id: randomUUID(),
            ...newLogBase,
          }
          const updatedLogs = [newEntry, ...guestLogs]
          await AsyncStorage.setItem(key, JSON.stringify(updatedLogs))

          // Reconstruct Timestamp for local state
          const stateLogs = updatedLogs
            .map((item: SerializedWeightLog) => ({
              ...item,
              date: new Timestamp(item.date.seconds, item.date.nanoseconds),
            }))
            .sort(
              (a: WeightLog, b: WeightLog) =>
                b.date.toMillis() - a.date.toMillis(),
            )

          setWeightLogs(stateLogs)
        } catch (e) {
          console.error('Failed to add guest weight log', e)
          throw e
        }
      }
    },
    [syncLogDoc, tdeeConfig?.weightUnit],
  )

  const updateWeightLog = useCallback(
    async (
      id: string,
      weight: number,
      date: Date,
      user: FirebaseUser | null,
    ) => {
      const updates = {
        weight,
        weightUnit: tdeeConfig?.weightUnit ?? 'kg',
        date: Timestamp.fromDate(date),
      }

      if (user) {
        setWeightLogs((prev) =>
          prev
            .map((item) => (item.id === id ? { ...item, ...updates } : item))
            .sort((a, b) => b.date.toMillis() - a.date.toMillis()),
        )
        syncLogDoc(user, {
          kind: 'set',
          coll: 'weightLogs',
          id,
          data: updates,
        })
      } else {
        // Guest user
        try {
          const key = 'guestWeightLogs'
          const savedRaw = await AsyncStorage.getItem(key)
          if (savedRaw) {
            const guestLogs = JSON.parse(savedRaw)
            const updatedLogs = guestLogs.map((item: SerializedWeightLog) =>
              item.id === id ? { ...item, ...updates } : item,
            )
            await AsyncStorage.setItem(key, JSON.stringify(updatedLogs))

            const stateLogs = updatedLogs
              .map((item: SerializedWeightLog) => ({
                ...item,
                date: new Timestamp(item.date.seconds, item.date.nanoseconds),
              }))
              .sort(
                (a: WeightLog, b: WeightLog) =>
                  b.date.toMillis() - a.date.toMillis(),
              )

            setWeightLogs(stateLogs)
          }
        } catch (e) {
          console.error('Failed to update guest weight log', e)
          throw e
        }
      }
    },
    [syncLogDoc, tdeeConfig?.weightUnit],
  )

  const deleteWeightLog = useCallback(
    async (id: string, user: FirebaseUser | null) => {
      if (user) {
        setWeightLogs((prev) => prev.filter((item) => item.id !== id))
        syncLogDoc(user, { kind: 'delete', coll: 'weightLogs', id })
      } else {
        // Guest user
        try {
          const key = 'guestWeightLogs'
          const savedRaw = await AsyncStorage.getItem(key)
          if (savedRaw) {
            const guestLogs = JSON.parse(savedRaw)
            const updatedLogs = guestLogs.filter(
              (item: SerializedWeightLog) => item.id !== id,
            )
            await AsyncStorage.setItem(key, JSON.stringify(updatedLogs))

            const stateLogs = updatedLogs
              .map((item: SerializedWeightLog) => ({
                ...item,
                date: new Timestamp(item.date.seconds, item.date.nanoseconds),
              }))
              .sort(
                (a: WeightLog, b: WeightLog) =>
                  b.date.toMillis() - a.date.toMillis(),
              )

            setWeightLogs(stateLogs)
          }
        } catch (e) {
          console.error('Failed to delete guest weight log', e)
        }
      }
    },
    [syncLogDoc],
  )

  const fetchCalorieLogs = useCallback(
    async (user: FirebaseUser | null): Promise<CalorieLog[]> => {
      const owner = session.current
      if (user) {
        try {
          const collRef = collection(db, 'users', user.uid, 'calorieLogs')
          const q = query(collRef, orderBy('date', 'desc'))
          const querySnapshot = await getDocs(q)
          if (session.current !== owner) return []
          const logs = querySnapshot.docs.map((doc) => ({
            id: doc.id,
            ...doc.data(),
          })) as CalorieLog[]
          setCalorieLogs(logs)
          return logs
        } catch (e) {
          if (session.current !== owner) return []
          console.error('Failed to fetch calorie logs', e)
          return []
        }
      } else {
        // Guest user
        try {
          const key = 'guestCalorieLogs'
          const savedRaw = await AsyncStorage.getItem(key)
          if (session.current !== owner) return []
          if (!savedRaw) {
            setCalorieLogs([])
            return []
          }

          const parsed = JSON.parse(savedRaw)
          const guestLogs = parsed
            .map((item: SerializedCalorieLog) => ({
              ...item,
              date: new Timestamp(item.date.seconds, item.date.nanoseconds),
            }))
            .sort(
              (a: CalorieLog, b: CalorieLog) =>
                b.date.toMillis() - a.date.toMillis(),
            )

          setCalorieLogs(guestLogs)
          return guestLogs
        } catch (e) {
          if (session.current !== owner) return []
          console.error('Failed to fetch guest calorie logs', e)
          return []
        }
      }
    },
    [],
  )

  const addCalorieLog = useCallback(
    async (calories: number, date: Date, user: FirebaseUser | null) => {
      const newLogBase = {
        calories,
        energyUnit: tdeeConfig?.energyUnit ?? 'cal',
        date: Timestamp.fromDate(date),
      }

      if (user) {
        const docRef = doc(collection(db, 'users', user.uid, 'calorieLogs'))
        const newEntry = {
          id: docRef.id,
          ...newLogBase,
        }
        setCalorieLogs((prev) =>
          [newEntry, ...prev].sort(
            (a, b) => b.date.toMillis() - a.date.toMillis(),
          ),
        )
        syncLogDoc(user, {
          kind: 'set',
          coll: 'calorieLogs',
          id: docRef.id,
          data: newLogBase,
        })
      } else {
        // Guest user
        try {
          const key = 'guestCalorieLogs'
          const savedRaw = await AsyncStorage.getItem(key)
          const guestLogs = savedRaw ? JSON.parse(savedRaw) : []
          const newEntry = {
            id: randomUUID(),
            ...newLogBase,
          }
          const updatedLogs = [newEntry, ...guestLogs]
          await AsyncStorage.setItem(key, JSON.stringify(updatedLogs))

          // Reconstruct Timestamp for local state
          const stateLogs = updatedLogs
            .map((item: SerializedCalorieLog) => ({
              ...item,
              date: new Timestamp(item.date.seconds, item.date.nanoseconds),
            }))
            .sort(
              (a: CalorieLog, b: CalorieLog) =>
                b.date.toMillis() - a.date.toMillis(),
            )

          setCalorieLogs(stateLogs)
        } catch (e) {
          console.error('Failed to add guest calorie log', e)
          throw e
        }
      }
    },
    [syncLogDoc, tdeeConfig?.energyUnit],
  )

  const updateCalorieLog = useCallback(
    async (
      id: string,
      calories: number,
      date: Date,
      user: FirebaseUser | null,
    ) => {
      const updates = {
        calories,
        energyUnit: tdeeConfig?.energyUnit ?? 'cal',
        date: Timestamp.fromDate(date),
      }

      if (user) {
        setCalorieLogs((prev) =>
          prev
            .map((item) => (item.id === id ? { ...item, ...updates } : item))
            .sort((a, b) => b.date.toMillis() - a.date.toMillis()),
        )
        syncLogDoc(user, {
          kind: 'set',
          coll: 'calorieLogs',
          id,
          data: updates,
        })
      } else {
        // Guest user
        try {
          const key = 'guestCalorieLogs'
          const savedRaw = await AsyncStorage.getItem(key)
          if (savedRaw) {
            const guestLogs = JSON.parse(savedRaw)
            const updatedLogs = guestLogs.map((item: SerializedCalorieLog) =>
              item.id === id ? { ...item, ...updates } : item,
            )
            await AsyncStorage.setItem(key, JSON.stringify(updatedLogs))

            const stateLogs = updatedLogs
              .map((item: SerializedCalorieLog) => ({
                ...item,
                date: new Timestamp(item.date.seconds, item.date.nanoseconds),
              }))
              .sort(
                (a: CalorieLog, b: CalorieLog) =>
                  b.date.toMillis() - a.date.toMillis(),
              )

            setCalorieLogs(stateLogs)
          }
        } catch (e) {
          console.error('Failed to update guest calorie log', e)
          throw e
        }
      }
    },
    [syncLogDoc, tdeeConfig?.energyUnit],
  )

  const deleteCalorieLog = useCallback(
    async (id: string, user: FirebaseUser | null) => {
      if (user) {
        setCalorieLogs((prev) => prev.filter((item) => item.id !== id))
        syncLogDoc(user, { kind: 'delete', coll: 'calorieLogs', id })
      } else {
        // Guest user
        try {
          const key = 'guestCalorieLogs'
          const savedRaw = await AsyncStorage.getItem(key)
          if (savedRaw) {
            const guestLogs = JSON.parse(savedRaw)
            const updatedLogs = guestLogs.filter(
              (item: SerializedCalorieLog) => item.id !== id,
            )
            await AsyncStorage.setItem(key, JSON.stringify(updatedLogs))

            const stateLogs = updatedLogs
              .map((item: SerializedCalorieLog) => ({
                ...item,
                date: new Timestamp(item.date.seconds, item.date.nanoseconds),
              }))
              .sort(
                (a: CalorieLog, b: CalorieLog) =>
                  b.date.toMillis() - a.date.toMillis(),
              )

            setCalorieLogs(stateLogs)
          }
        } catch (e) {
          console.error('Failed to delete guest calorie log', e)
        }
      }
    },
    [syncLogDoc],
  )

  // TDEE Config persistence

  const weightLogs = useMemo(
    () => rawWeightLogs.map((log) => displayWeight(log, tdeeConfig)),
    [rawWeightLogs, tdeeConfig],
  )
  const calorieLogs = useMemo(
    () => rawCalorieLogs.map((log) => displayCalories(log, tdeeConfig)),
    [rawCalorieLogs, tdeeConfig],
  )

  const loadTDEEConfig = useCallback(
    async (user?: FirebaseUser | null): Promise<TDEEConfig | null> => {
      const owner = session.current
      try {
        if (user) {
          const pending = owner.ops.find(
            (op) => op.kind === 'userDoc' && op.field === 'tdeeConfig',
          )
          if (pending?.kind === 'userDoc') {
            const config = pending.data as TDEEConfig | null
            setTdeeConfig(config)
            return config
          }
          // Always fetch from Firestore for signed-in users to ensure
          // cross-device changes are picked up.
          try {
            const userDocRef = doc(db, 'users', user.uid)
            const userDoc = await getDoc(userDocRef)
            if (session.current !== owner) return null
            if (userDoc.exists()) {
              const userData = userDoc.data()
              if (userData && userData.tdeeConfig) {
                setTdeeConfig(userData.tdeeConfig)
                await AsyncStorage.setItem(
                  TDEE_CONFIG_CACHE_KEY,
                  JSON.stringify(userData.tdeeConfig),
                )
                return userData.tdeeConfig
              }
            }
          } catch (networkError) {
            if (session.current !== owner) return null
            // Firestore fetch failed (likely offline) — fall back to cache
            console.warn(
              'Failed to fetch TDEE config from Firestore, using cache',
              networkError,
            )
            const saved = await AsyncStorage.getItem(TDEE_CONFIG_CACHE_KEY)
            if (session.current !== owner) return null
            if (saved) {
              const parsed = JSON.parse(saved) as TDEEConfig
              setTdeeConfig(parsed)
              return parsed
            }
          }
        } else {
          let saved = await AsyncStorage.getItem(GUEST_TDEE_CONFIG_KEY)
          if (session.current !== owner) return null
          if (!saved) {
            // One-time move of guest configs saved before the guest key was
            // split from the signed-in cache.
            saved = await AsyncStorage.getItem(TDEE_CONFIG_CACHE_KEY)
            if (session.current !== owner) return null
            if (saved) {
              await AsyncStorage.setItem(GUEST_TDEE_CONFIG_KEY, saved)
              if (session.current !== owner) return null
              await AsyncStorage.removeItem(TDEE_CONFIG_CACHE_KEY)
            }
          }
          if (saved) {
            const parsed = JSON.parse(saved) as TDEEConfig
            setTdeeConfig(parsed)
            return parsed
          }
        }
        return null
      } catch (e) {
        if (session.current !== owner) return null
        console.error('Failed to load TDEE config', e)
        return null
      }
    },
    [],
  )

  const saveTDEEConfig = useCallback(
    async (config: TDEEConfig, user: FirebaseUser | null): Promise<void> => {
      try {
        setTdeeConfig(config)
        await AsyncStorage.setItem(
          user ? TDEE_CONFIG_CACHE_KEY : GUEST_TDEE_CONFIG_KEY,
          JSON.stringify(config),
        )

        if (user) {
          syncUserDocField(user, 'tdeeConfig', config)
        }
      } catch (e) {
        console.error('Failed to save TDEE config', e)
      }
    },
    [syncUserDocField],
  )

  const deleteTDEEConfig = useCallback(
    async (user: FirebaseUser | null): Promise<void> => {
      try {
        setTdeeConfig(null)
        await AsyncStorage.removeItem(
          user ? TDEE_CONFIG_CACHE_KEY : GUEST_TDEE_CONFIG_KEY,
        )
        if (user) {
          syncUserDocField(user, 'tdeeConfig', null)
        }
      } catch (e) {
        console.error('Failed to delete TDEE config', e)
      }
    },
    [syncUserDocField],
  )

  const fetchJournalEntries = useCallback(
    async (user: FirebaseUser | null): Promise<JournalEntry[]> => {
      const owner = session.current
      if (user) {
        try {
          const collRef = collection(db, 'users', user.uid, 'journalEntries')
          const q = query(collRef, orderBy('date', 'desc'))
          const querySnapshot = await getDocs(q)
          if (session.current !== owner) return []
          const entries = querySnapshot.docs.map((doc) => ({
            id: doc.id,
            ...doc.data(),
          })) as JournalEntry[]
          setJournalEntries(entries)
          return entries
        } catch (e) {
          if (session.current !== owner) return []
          console.error('Failed to fetch journal entries', e)
          return []
        }
      } else {
        // Guest user
        try {
          const key = 'guestJournalEntries'
          const savedRaw = await AsyncStorage.getItem(key)
          if (session.current !== owner) return []
          if (!savedRaw) {
            setJournalEntries([])
            return []
          }

          const parsed = JSON.parse(savedRaw)
          const guestEntries = parsed
            .map((item: SerializedJournalEntry) => ({
              ...item,
              date: new Timestamp(item.date.seconds, item.date.nanoseconds),
            }))
            .sort(
              (a: JournalEntry, b: JournalEntry) =>
                b.date.toMillis() - a.date.toMillis(),
            )

          setJournalEntries(guestEntries)
          return guestEntries
        } catch (e) {
          if (session.current !== owner) return []
          console.error('Failed to fetch guest journal entries', e)
          return []
        }
      }
    },
    [],
  )

  const addJournalEntry = useCallback(
    async (
      note: string,
      date: Date,
      user: FirebaseUser | null,
      supplements?: SupplementLog[],
      propagateErrors = false,
    ) => {
      const newEntryBase = {
        note,
        date: Timestamp.fromDate(date),
        supplements: supplements || [],
      }

      if (user) {
        const docRef = doc(collection(db, 'users', user.uid, 'journalEntries'))
        const newEntry = {
          id: docRef.id,
          ...newEntryBase,
        }
        setJournalEntries((prev) =>
          [newEntry, ...prev].sort(
            (a, b) => b.date.toMillis() - a.date.toMillis(),
          ),
        )
        syncLogDoc(user, {
          kind: 'set',
          coll: 'journalEntries',
          id: docRef.id,
          data: newEntryBase,
        })
      } else {
        // Guest user
        try {
          const key = 'guestJournalEntries'
          const savedRaw = await AsyncStorage.getItem(key)
          const guestEntries = savedRaw ? JSON.parse(savedRaw) : []
          const newEntry = {
            id: randomUUID(),
            ...newEntryBase,
          }
          const updatedEntries = [newEntry, ...guestEntries]
          await AsyncStorage.setItem(key, JSON.stringify(updatedEntries))

          // Reconstruct Timestamp for local state
          const stateEntries = updatedEntries
            .map((item: SerializedJournalEntry) => ({
              ...item,
              date: new Timestamp(item.date.seconds, item.date.nanoseconds),
            }))
            .sort(
              (a: JournalEntry, b: JournalEntry) =>
                b.date.toMillis() - a.date.toMillis(),
            )

          setJournalEntries(stateEntries)
        } catch (e) {
          if (propagateErrors) throw e
          console.error('Failed to add guest journal entry', e)
        }
      }
    },
    [syncLogDoc],
  )

  const updateJournalEntry = useCallback(
    async (
      id: string,
      note: string,
      date: Date,
      user: FirebaseUser | null,
      supplements?: SupplementLog[],
    ) => {
      const updates = {
        note,
        date: Timestamp.fromDate(date),
        supplements: supplements || [],
      }

      if (user) {
        setJournalEntries((prev) =>
          prev
            .map((item) => (item.id === id ? { ...item, ...updates } : item))
            .sort((a, b) => b.date.toMillis() - a.date.toMillis()),
        )
        syncLogDoc(user, {
          kind: 'set',
          coll: 'journalEntries',
          id,
          data: updates,
        })
      } else {
        // Guest user
        try {
          const key = 'guestJournalEntries'
          const savedRaw = await AsyncStorage.getItem(key)
          if (savedRaw) {
            const guestEntries = JSON.parse(savedRaw)
            const updatedEntries = guestEntries.map(
              (item: SerializedJournalEntry) =>
                item.id === id ? { ...item, ...updates } : item,
            )
            await AsyncStorage.setItem(key, JSON.stringify(updatedEntries))

            const stateEntries = updatedEntries
              .map((item: SerializedJournalEntry) => ({
                ...item,
                date: new Timestamp(item.date.seconds, item.date.nanoseconds),
              }))
              .sort(
                (a: JournalEntry, b: JournalEntry) =>
                  b.date.toMillis() - a.date.toMillis(),
              )

            setJournalEntries(stateEntries)
          }
        } catch (e) {
          console.error('Failed to update guest journal entry', e)
        }
      }
    },
    [syncLogDoc],
  )

  const deleteJournalEntry = useCallback(
    async (id: string, user: FirebaseUser | null) => {
      if (user) {
        setJournalEntries((prev) => prev.filter((item) => item.id !== id))
        syncLogDoc(user, { kind: 'delete', coll: 'journalEntries', id })
      } else {
        // Guest user
        try {
          const key = 'guestJournalEntries'
          const savedRaw = await AsyncStorage.getItem(key)
          if (savedRaw) {
            const guestEntries = JSON.parse(savedRaw)
            const updatedEntries = guestEntries.filter(
              (item: SerializedJournalEntry) => item.id !== id,
            )
            await AsyncStorage.setItem(key, JSON.stringify(updatedEntries))

            const stateEntries = updatedEntries
              .map((item: SerializedJournalEntry) => ({
                ...item,
                date: new Timestamp(item.date.seconds, item.date.nanoseconds),
              }))
              .sort(
                (a: JournalEntry, b: JournalEntry) =>
                  b.date.toMillis() - a.date.toMillis(),
              )

            setJournalEntries(stateEntries)
          }
        } catch (e) {
          console.error('Failed to delete guest journal entry', e)
        }
      }
    },
    [syncLogDoc],
  )

  const saveActiveSession = useCallback(
    async (workoutId: string, exerciseIndex: number) => {
      try {
        await AsyncStorage.setItem(
          ACTIVE_SESSION_KEY,
          JSON.stringify({
            workoutId,
            exerciseIndex,
            savedDay: getLocalDateString(),
          }),
        )
      } catch (e) {
        console.error('Failed to save active session', e)
      }
    },
    [],
  )

  const loadActiveSession = useCallback(async (): Promise<{
    workoutId: string
    exerciseIndex: number
    savedDay?: string
  } | null> => {
    try {
      const raw = await AsyncStorage.getItem(ACTIVE_SESSION_KEY)
      if (raw) {
        const parsed = JSON.parse(raw)
        if (
          parsed &&
          typeof parsed.workoutId === 'string' &&
          typeof parsed.exerciseIndex === 'number'
        ) {
          return parsed
        }
      }
    } catch (e) {
      console.error('Failed to load active session', e)
    }
    return null
  }, [])

  const clearActiveSession = useCallback(async () => {
    try {
      await AsyncStorage.removeItem(ACTIVE_SESSION_KEY)
    } catch (e) {
      console.error('Failed to clear active session', e)
    }
  }, [])

  // Sign-out cleanup: drop in-memory queues and caches that belong to the signed-in
  // account so they can't seed the next account (or guest session) on a
  // shared device. Guest data ('guest*' keys, workoutHistory,
  // todaysCompletions-*) is device-local and survives.
  const clearUserScopedCache = useCallback(async () => {
    setSettings(defaultSettings)
    setWorkouts(getDefaultWorkouts())
    session.current = newSession(null)
    showQueue([])
    setWeightLogs([])
    setCalorieLogs([])
    setJournalEntries([])
    await storage.current
    setTdeeConfig(null)
    setTodaysCompletions([])
    try {
      await AsyncStorage.multiRemove([
        'repCounterSettings',
        'workouts',
        TDEE_CONFIG_CACHE_KEY,
        ACTIVE_SESSION_KEY,
      ])
    } catch (e) {
      console.error('Failed to clear user-scoped cache', e)
    }
  }, [])

  return useMemo(
    () => ({
      settings,
      workouts,
      todaysCompletions,
      historyVersion,
      offlineQueue,
      weightLogs,
      calorieLogs,
      journalEntries,
      loadSettings,
      saveSettings,
      loadWorkouts,
      saveWorkouts,
      addHistoryEntry,
      updateHistoryEntry,
      deleteHistoryEntry,
      fetchHistory,
      fetchTodaysCompletions,
      fetchAllTodaysCompletions,
      isSetCompleted,
      getNextUncompletedSet,
      resetSetsFrom,
      arePreviousSetsCompleted,
      syncUserData,
      migrateGuestHistory,
      migrateGuestWeightLogs,
      syncOfflineQueue,
      fetchFullHistory,
      fetchRecentExerciseSets,
      fetchWeightLogs,
      addWeightLog,
      updateWeightLog,
      deleteWeightLog,
      fetchCalorieLogs,
      addCalorieLog,
      updateCalorieLog,
      deleteCalorieLog,
      migrateGuestCalorieLogs,
      tdeeConfig,
      loadTDEEConfig,
      saveTDEEConfig,
      deleteTDEEConfig,
      migrateGuestJournalEntries,
      fetchJournalEntries,
      addJournalEntry,
      updateJournalEntry,
      deleteJournalEntry,
      setWorkouts,
      setSettings,
      activateAccount,
      saveActiveSession,
      loadActiveSession,
      clearActiveSession,
      clearUserScopedCache,
    }),
    [
      settings,
      workouts,
      todaysCompletions,
      historyVersion,
      offlineQueue,
      weightLogs,
      calorieLogs,
      journalEntries,
      loadSettings,
      saveSettings,
      loadWorkouts,
      saveWorkouts,
      addHistoryEntry,
      updateHistoryEntry,
      deleteHistoryEntry,
      fetchHistory,
      fetchTodaysCompletions,
      fetchAllTodaysCompletions,
      isSetCompleted,
      getNextUncompletedSet,
      resetSetsFrom,
      arePreviousSetsCompleted,
      syncUserData,
      migrateGuestHistory,
      migrateGuestWeightLogs,
      syncOfflineQueue,
      fetchFullHistory,
      fetchRecentExerciseSets,
      fetchWeightLogs,
      addWeightLog,
      updateWeightLog,
      deleteWeightLog,
      fetchCalorieLogs,
      addCalorieLog,
      updateCalorieLog,
      deleteCalorieLog,
      migrateGuestCalorieLogs,
      tdeeConfig,
      loadTDEEConfig,
      saveTDEEConfig,
      deleteTDEEConfig,
      migrateGuestJournalEntries,
      fetchJournalEntries,
      addJournalEntry,
      updateJournalEntry,
      deleteJournalEntry,
      setWorkouts,
      setSettings,
      activateAccount,
      saveActiveSession,
      loadActiveSession,
      clearActiveSession,
      clearUserScopedCache,
    ],
  )
}
