# Web Push deployment

The web app uses Firebase Authentication, the named Firestore database `default`, two second-generation Cloud Functions in `us-central1`, Secret Manager and Cloud Tasks. These services require billing. Vercel hosts the PWA separately.

## First deployment

Run from the repository root using Node 22 and the Firebase CLI signed into the intended project. Confirm the target with `firebase use`. Run the key generation command **once** for a new installation. Replacing the key requires devices to subscribe again.

```sh
npm ci --prefix functions
(cd functions && node --input-type=module -e "import {generateVAPIDKeys} from 'web-push'; console.log(JSON.stringify(generateVAPIDKeys()))") | firebase functions:secrets:set WEB_PUSH_KEYS --format=json
firebase deploy --only functions:deliverPush,functions:webPush
```

Keep the key pair in [Firebase secrets](https://firebase.google.com/docs/functions/config-env). Only the public key is returned to the PWA. Keep the delivery task private. Check the [Cloud Tasks IAM requirements](https://firebase.google.com/docs/functions/task-functions#iam_permissions) for the runtime service account, including permission to enqueue tasks, act as the task service account and invoke the target function. For subsequent deployments reuse the secret and deploy the functions before publishing the web build.

## Verification

Run `node --test functions/push.test.cjs` for local validation and encryption checks. On an iPhone with iOS 16.4 or later, add the HTTPS site to the Home Screen, open the icon, sign in with Google, and enable push in Settings → Notifications. Expect a confirmation notification. Start a rest interval and lock the phone. Tap the alert to return to Workout. Cancel another interval before its target and verify that no new alert arrives.

Deploy `deliverPush` before publishing the web app with individual supplement alerts. It returns the scheduled timestamp with the fixed message so the service worker can match delayed pushes to the correct reminder. The browser keeps important names in a separate local cache tied to the subscription. One push can display multiple named alerts. If the cache or timestamp is missing, the worker displays the generic reminder.

Only reminder types and times go into the queue alongside device and revision identifiers. Firestore stores subscriptions in `pushDevices` and per-user hourly counts in `pushLimits`. Both are server-only under the default deny rules. Opting out removes the subscription. Expired subscriptions are removed when a provider returns 404 or 410. Opening the app refreshes ten calendar days of reminders. For custom supplement intervals of ten days or more, it also queues the first due date beyond that window. A shorter interval with a later start date also gets its first reminder queued. Opening the app again refreshes subsequent occurrences. A connection is required to update or cancel queued alerts, and delivery timing depends on the network and OS.

## Long supplement intervals

Deploy `deliverPush` first, then `webPush`, then publish the PWA. The delivery function needs permission to enqueue tasks on its own queue. The callable now accepts distant supplement times, so older delivery code could send those reminders early. Each queue step spans at most 28 days and retains the original scheduled instant. The delivery function checks the device and schedule revision at every step, so replacing a plan or disabling notifications stops the chain.
