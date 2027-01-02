# Android app

The website inside a Capacitor wrapper, with real reminder notifications, sharing and the back button.
The Android project is generated on each build, so only these few files are kept here.

## Build
GitHub > Actions > Android APK > Run workflow. It never runs on a push.
The APK appears under Releases.

## Signing (once)
Repository Settings > Secrets and variables > Actions > New repository secret:
- `ANDROID_KEYSTORE`: the keystore file as base64 text (key alias `cinema`)
- `ANDROID_KEYSTORE_PASSWORD`: its password

Keep a copy of both. Without the same key a new APK can't update the installed one. Never commit them.

## Good to know
- The app has its own storage. A server backup code brings your list, movie nights, requests and device code over; a backup file brings the list only.
- The app updates only when you install a newer APK.
- Invite and share links open in the browser, not in the app.
- Server: `worker.js` allows requests from `https://localhost`, where the app's pages come from.
