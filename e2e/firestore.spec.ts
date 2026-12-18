import { test, expect } from '@playwright/test'
import { initializeApp, deleteApp } from 'firebase/app'
import {
  getFirestore,
  connectFirestoreEmulator,
  doc,
  setDoc,
  Timestamp,
  writeBatch,
  terminate,
} from 'firebase/firestore'

// The web mock changes React state only. Exercise actual rule validation
// with a local emulator token and a separate document per run.
test('Firestore accepts fractional phases and mixed guest history', async ({
  request,
}) => {
  const emulator = await request
    .get('http://127.0.0.1:8080/', { timeout: 2000 })
    .catch(() => null)
  test.skip(
    !process.env.CI && !emulator,
    'Local Firestore emulator unavailable',
  )
  expect(emulator?.ok(), 'Firestore emulator must be running').toBe(true)
  const uid = 'rules-' + Date.now()
  const app = initializeApp(
    { projectId: process.env.GCLOUD_PROJECT || 'gym-rep-counter' },
    uid,
  )
  const db = getFirestore(app)
  connectFirestoreEmulator(db, '127.0.0.1', 8080, {
    mockUserToken: { sub: uid },
  })
  try {
    const user = doc(db, 'users', uid)
    const settings = {
      concentricSeconds: 1.5,
      eccentricSeconds: 2.35,
      maxReps: 8,
      maxSets: 3,
      countdownSeconds: 5,
      restSeconds: 60,
      countdownAnnouncementThreshold: 5,
      eccentricCountdownEnabled: true,
      volume: 0.5,
    }
    await setDoc(user, { settings })
    await expect(
      setDoc(user, { settings: { ...settings, concentricSeconds: 0 } }),
    ).rejects.toMatchObject({ code: 'permission-denied' })
    const batch = writeBatch(db)
    for (const id of ['manual', 'timed']) {
      batch.set(doc(user, 'history', id), {
        id,
        exerciseId: 'squat',
        workoutId: 'legs',
        exerciseName: 'Squat',
        set: 1,
        weight: 40,
        reps: 12,
        date: Timestamp.now(),
        startTime: id === 'timed' ? Timestamp.now() : null,
      })
    }
    await batch.commit()
  } finally {
    await terminate(db)
    await deleteApp(app)
  }
})
