# Exercise Rep Counter

A feature-packed React Native app built with Expo (SDK 54) and React Native 0.81 for tracking gym workouts with timed concentric and eccentric rep phases. It keeps counting and displaying timers even when the screen is locked, leveraging iOS Live Activities and Android Foreground Services.

Supported platforms: **iOS** (native build with Live Activity), **Android** (native build with Foreground Service), and **Web** (installable PWA on Vercel).

## Install the web app

Open the HTTPS site while online and choose **Install app** in Chrome or **Share → Add to Home Screen** in Safari on iPhone. After the first load finishes, you can reopen the app and run the workout timer offline. Sign-in and cloud sync need a connection.

When an update is ready, a circular arrow appears beside Settings on **Today** and a **Reload** button appears in Settings. Finish any active timer and save your edits, then tap either control while online. Both controls stay hidden when the app is up to date.

For push notifications on iOS 16.4 or later, open the Home Screen app, sign in with Google, then choose **Settings → Notifications → Enable notifications** and allow the prompt. You should receive a test alert. Rest, daily stats, supplement and journal reminders need internet access and the [Firebase push backend](functions/README.md). Reopen the app at least every ten days to refresh reminders.

Under **Settings → Notifications**, pause all alerts or choose supplements, daily stats, journal and rest completion individually. Tap **Edit** to change times, switch individual reminders on or off, or select weight and calories separately. Tap **Save Changes** to apply your choices. Automatic times follow your quiet hours. Custom times inside quiet hours are skipped. Rest alerts follow the workout timer and leave voice cues unchanged.

Supplement reminders default to 10 AM, 1 PM, 4 PM and 7 PM local time. They stop when you log all scheduled doses. A journal reminder at the same time shares the alert when you still need to make an entry. Web push keeps supplement names out of the push queue.

To get a separate alert, go to **Settings → Manage Supplements**, select a supplement, choose a schedule and turn on **Important**. Close the manager and tap **Save Changes**. Each starred supplement gets its own named notification at your enabled supplement times until all its doses are logged. Its name may appear on your lock screen. Other supplements stay grouped. On iOS, separate alerts use more of the available notification slots, so open the app regularly to refresh upcoming reminders.

To test locally, run `npm run build:web` followed by `npx http-server dist -p 8081` and open http://localhost:8081. The service worker is only included in the production web export. Use a separate port or browser profile for Metro development.

---

## Key Features

- **Timed Rep Phases**: Dedicated concentric, eccentric, and rest phase timers with audio cues and Speech API integration.
- **Background & Lock-Screen Support**: Native Live Activity on iOS and Foreground Service on Android to keep rest and rep timers accurate even when the screen is locked or the app is backgrounded.
- **Offline-First Data Layer**: Seamless synchronization between local storage (AsyncStorage) and Firebase Auth + Firestore, queuing writes when offline.
- **TDEE & Body Analytics**: TDEE estimates use a selectable trailing window of 4, 6, 8, 12, 16 or 24 weeks (default 8). Each estimate averages unrounded weekly values using only logs in its window. Calendar history and chart ranges remain independent.
- **Cross-Platform**: Web support exported via Expo Web for desktop/mobile browsers.

---

## Tracking different equipment

On the Workout screen, select a **Gym**, then open **Variation** to add options such as Barbell Press, Dumbbell Press and Machine Press to one Chest Press exercise. Use **Machine** to name individual machines at that gym. Switching equipment keeps your set number and routine intact.

The app remembers the last gym, the variation for each exercise at that gym and the machine for each variation. Under **Variation**, you can change whether weights and records are shared across gyms. The app recognizes common free-weight and bodyweight labels and shares them by default. Named machines always have their own history.

Older sets stay unassigned. If they all came from one place, select that gym and reopen **Gym** to assign untagged history. This setting is reversible. For a mix of gyms, edit individual sets in **History**.

## Prerequisites

- **Node.js**: Recommended Node.js v18.x or v20.x+.
- **macOS & Xcode** _(for iOS)_: macOS with Xcode installed to compile native iOS builds and run the iOS simulator.
- **Android Studio** _(for Android)_: Android SDK and emulators set up to compile native Android builds.

> [!WARNING]
> **Expo Go is NOT supported.**
> This app uses custom local native modules (`modules/workout-activity` and `modules/workout-attributes`). You must run native development builds using `npm run ios` or `npm run android` rather than Expo Go.

---

## Getting Started

### 1. Clone & Install Dependencies

```bash
git clone https://github.com/ganganimaulik/gym-rep-counter.git
cd gym-rep-counter
npm install
```

### 2. Running the App

#### Web Development

Start the Metro server for web on port `8081`:

```bash
npm run web
```

To run a safe browser session using the local Firebase emulator and mock authentication:

```bash
EXPO_PUBLIC_USE_FIREBASE_EMULATOR=true EXPO_PUBLIC_PLAYWRIGHT=1 npm run web
```

#### iOS Native (Simulator / Device)

Prebuilds native projects and launches the app in the iOS simulator:

```bash
npm run ios
```

For physical iOS device deployment:

```bash
npm run rebuild
```

_Note: Ensure `scripts/set-team-id.js` has your Apple Developer Team ID configured._

#### Android Native (Emulator / Device)

Prebuilds native projects and launches on Android:

```bash
npm run android
```

---

## Firebase Local Emulator (Docker)

Local development and E2E testing use the Firebase Emulator Suite (Firestore, Auth, and UI).

Start the emulator via Docker helper scripts:

```bash
# Start Firebase Emulator (UI :4000, Firestore :8080, Auth :9099)
./scripts/run-emulator.sh start

# Stop Firebase Emulator
./scripts/run-emulator.sh stop

# Clear Firestore documents and Auth accounts without restarting
./scripts/run-emulator.sh clear
```

Alternatively, run tests directly using local `firebase-tools`:

```bash
npx --yes firebase-tools emulators:exec --config firebase.emulator.json --project gym-rep-counter "npx playwright test"
```

---

## Testing & Code Quality

### Type Checking & Linting

```bash
# Run TypeScript type check
npx tsc --noEmit

# Run ESLint (with auto-fix)
npm run lint

# Format codebase with Prettier
npm run format
```

### Unit & Integration Testing (Jest)

```bash
# Run full Jest test suite
npm test

# Run tests with coverage
npm run coverage

# Run a specific test file
npx jest utils/__tests__/setDeletion.test.ts
```

### End-to-End Testing (Playwright)

```bash
# Run all E2E specs
npx playwright test

# Run a specific spec in list mode
npx playwright test e2e/workout.spec.ts --reporter=list
```

### Tailwind CSS Compilation (NativeWind v2)

If you add new Tailwind utility classes, regenerate the compiled `styles.css`:

```bash
npx tailwindcss -i global.css -o styles.css && npx prettier --write styles.css
```

---

## Project Structure

```
├── App.tsx                    # Main app shell & root state management
├── index.js                   # Application entry point
├── components/                # React Native UI components by tab screen
│   ├── workout/               # Workout timer & set management components
│   ├── routines/              # Routine creation & management
│   ├── history/               # Workout history & log views
│   ├── analytics/             # Progress charts & TDEE analytics
│   ├── settings/              # App & audio settings
│   └── journal/               # Daily journal & supplement tracking
├── hooks/                     # Custom React hooks
│   ├── useWorkoutTimer.ts     # Core timing machine (wState, UI, Reanimated)
│   ├── useAudio.ts            # Speech synthesis queue & audio session management
│   ├── useData.ts             # Offline-first Firestore + AsyncStorage data layer
│   ├── useAuth.ts             # Firebase Authentication & mock user logic
│   ├── useTDEE.ts             # TDEE calculation & weight/calorie data
│   └── useAnalytics.ts        # Workout history metrics & streak calculations
├── modules/                   # Local native & logic modules
│   ├── workout-activity/      # Native bridge for iOS Live Activity / Android Foreground Service
│   ├── workout-attributes/    # iOS ActivityAttributes definition for Widget extension
│   └── tdeeCalculator.ts      # Pure TDEE math engine
├── targets/                   # Native iOS targets (Live Activity Widget Extension)
├── utils/                     # Helper utilities (exercise timing, firebase setup, etc.)
├── e2e/                       # Playwright E2E spec files
└── scripts/                   # Native build and emulator management scripts
```

---

## Build & Deployment

- **Web Deployment**: Configured for [Vercel](https://vercel.com/) via `vercel.json` (`npm run build:web` outputting to `dist/`).
- **Native iOS / Android**: Generated via Expo prebuild (`npm run prebuild`) and compiled natively using standard iOS Xcode workspace / Android Gradle pipelines.
