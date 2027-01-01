# Android app

Capacitor 9 shell (AGP 9.4.1, `compileSdk` and `targetSdk` 37, `minSdk` 26).
Build locally with `pnpm native:build:android` (debug and unsigned release).

## Releasing to the Play internal track

Pushing a tag `app-vYYYY.M.P` on `main` runs `.github/workflows/native-release.yml`.
The `android` job runs `bundle exec fastlane android internal` (in `fastlane/`)
on an Ubuntu runner, builds `bundleRelease`, signs it with the upload key and
uploads it to the internal testing track. The AAB and R8 `mapping.txt` are kept
as a workflow artifact. Pull requests that touch native code only get the
unsigned build (`native.yml`).

Gradle reads the signing config from the environment only
(`JETLAG_UPLOAD_KEYSTORE_FILE`, `JETLAG_UPLOAD_KEYSTORE_PASSWORD`,
`JETLAG_UPLOAD_KEY_ALIAS`, `JETLAG_UPLOAD_KEY_PASSWORD`). Without a keystore
file the release build stays unsigned. `JETLAG_VERSION_NAME` and
`JETLAG_VERSION_CODE` set the version; the release workflow takes them from the
tag and the run number.

`mise install` pins Java 21 and Ruby; Fastlane comes from the root `Gemfile`.

### What the product owner must create

Nothing below exists yet. The workflow reads all of it from the GitHub
environment `store-release` (Settings, Environments; turn on required
reviewers). It is the same environment the iOS job uses.

Accounts:

- Google Play Console developer account.
- A Google Cloud project linked to it, with a service account (see below).

In Play Console:

1. Create the app with package name `dev.lcas.jetlagapp` and enrol it in Play
   App Signing.
2. Upload the first bundle by hand to the internal testing track, built with
   the upload key (`./gradlew bundleRelease` with the variables above set). The
   API cannot make the first release of a new app.
3. Until the app has passed its first review, Play only accepts draft releases
   from the API. Set the variable `PLAY_RELEASE_STATUS` to `draft` until then,
   then remove it.
4. Create a service account in the Cloud project, invite its email in Users and
   permissions, and grant it release access to this app only. Create a JSON key
   for it.
5. Add the internal testers list to the internal testing track.

Upload key, created once by a person and backed up in the team password
manager:

```
keytool -genkeypair -v -keystore upload.jks -alias upload \
  -keyalg RSA -keysize 4096 -validity 10000
```

Register its certificate as the upload key when enrolling in Play App Signing.

`store-release` environment variables (not secret):

| Name | Value |
| --- | --- |
| `PLAY_RELEASE_STATUS` | optional, `draft` until the first review passes |

The repository variable `NATIVE_BUILD_OFFSET` (see the iOS README) also sets
the version code.

`store-release` environment secrets:

| Name | Value |
| --- | --- |
| `ANDROID_UPLOAD_KEYSTORE_BASE64` | `base64 -i upload.jks` |
| `ANDROID_UPLOAD_KEYSTORE_PASSWORD` | keystore password |
| `ANDROID_UPLOAD_KEY_ALIAS` | `upload`, or whatever alias was used |
| `ANDROID_UPLOAD_KEY_PASSWORD` | key password |
| `PLAY_SERVICE_ACCOUNT_JSON` | the whole service account JSON key |
| `ANDROID_GOOGLE_SERVICES_JSON` | the whole `google-services.json`, needed for FCM push (below) |

`google-services.json` comes from the Firebase console: project settings, the
Android app `dev.lcas.jetlagapp`, "Download google-services.json". The release
job writes it to `apps/android/app/google-services.json` (mode 600) before the
build. The file is ignored by Git and must never be committed, because the repo
is public. If the secret is empty (forks, local builds), the file is not
written, the google-services plugin is skipped with a warning and push does not
work.

## Notifications and exact alarms

Deadline reminders (two minutes and thirty seconds before a deadline, at the
deadline, then every two minutes) are local alarms, so they work without signal.
The app declares `SCHEDULE_EXACT_ALARM` so they fire on time. If the user
withholds it, they still fire, but Android may delay them by minutes.

Notification channels follow 03 §7.2. The server sends `deadlines`, `game` or
`chat` plus the push id, and `push/Channels.kt` picks the final channel from
the push id (for example `turn` for "seeking has started"). The server needs no
change.

### Play Console justification for `SCHEDULE_EXACT_ALARM` (draft)

_Draft for the product owner. Check it before it goes into the Play Console form._

> Jet Lag is a real-world hide-and-seek game played in teams. Players have a
> timed deadline to answer a question, and the game clock keeps running until
> they answer. The app schedules reminders for these deadlines (two minutes
> before, thirty seconds before, at the deadline, then every two minutes), so a
> player with no mobile signal still gets warned. A reminder that arrives
> minutes late defeats its purpose and costs the player game time. The alarms
> only notify the user. They do not run background work or wake the app for any
> other purpose.

## Offline packs and the deadline courier (05 §4.6.4, §4.6.6)

- **Packs.** `PackWorker` (WorkManager, network constraint) fetches every file
  in 8 MiB Range chunks, checks each chunk and file against the hashes of the
  pack manifest, and swaps the finished directory into
  `files/jetlag-packs/<mapVersionId>/`. Names are content hashes, so a file
  another complete pack holds is linked in instead of downloaded. A stop by
  the system loses at most the chunk in flight.
- **Serving.** `PackWebViewClient` (set in `MainActivity` after
  `super.onCreate`) answers `https://localhost/_packs/<mapVersionId>/<file>`
  with Range support. The WebView applies a request's Range start to the
  response stream itself, so the stream of a range begins at byte 0 and ends
  after the range, `skip()` is a seek, `available()` is what is left, and
  Content-Length is not set (SPK-S2 finding 1). Header names are looked up
  without regard to case. The WebView fails the fetch for a 416 answer (the
  answer itself is correct, and GL JS never asks for an unsatisfiable range).
- **Courier.** `CourierWorker` sends handed-over requests to
  `https://${BuildConfig.JETLAG_API_HOST}` (`jetlagApiHost` in
  `gradle.properties`, `jetlagApiHostDebug` for debug builds), on the two
  allow-listed paths only, with the allow-listed headers only, and
  `CourierStore` keeps each outcome until the web layer reads it.

## Location sharing (NAT-04b, 05 §8.1)

Code is in `bridge/location/`. `LocationControl` answers the bridge calls
(`startSession`, `updateSession`, `stopSession`, `getStatus`) and keeps the
session as one record in preferences (`SessionStore`).
`LocationSessionService` is a foreground service of type `location` with the
ongoing notification (channel `tracker`, actions Open and Stop for now). It is
started by the web layer while the app is on screen and follows the record.

- **Permissions.** `ACCESS_FINE_LOCATION` and `ACCESS_COARSE_LOCATION` only.
  There is no `ACCESS_BACKGROUND_LOCATION`: the service keeps the app "in use".
- **Profiles.** The server picks them (`Sampling.of`): `active` is high
  accuracy, 5 s, 15 m; `endgame-hider` is balanced, 10 s, 5 m; `paused`, `rest`
  and `off` do not sample and stop the service. A 60 s heartbeat asks for one
  fix when the provider sent none (a phone that stands still).
- **Queue.** Every fix is written to SQLite (`jetlag-location.db`) before
  anything is sent, and removed only after the server answered for it. The
  queue keeps 24 h and at most 20 000 fixes.
- **Upload.** Gzipped batches of at most 120 fixes with the session's bearer
  token, straight to `https://${BuildConfig.JETLAG_API_HOST}/v1/games/<id>/locations`
  (`UploadTarget` refuses any other address). While moving, a batch goes out
  at most every 5 s; a fix taken standing still goes out at once. Failures back
  off from 2 s to 60 s (`Retry-After` is the floor) and a new network connects
  the retry at once. `{sharing: false}` in the answer ends the session (a pause
  or rest). 401 keeps the queue, 403 and 404 clear it and end the session.
  When the service is not running, `LocationFlushWorker` (WorkManager, network
  constraint) sends what is left.
- **Ends.** `until`, the server's `sharing: false`, "Stop for now", a refusal,
  and a start the system does not allow. Each is written to the record (`reason`)
  and sent to the page as a `location.status` event. Resuming needs the app
  on screen: a `location` service cannot start from the background.

Unit tests (`./gradlew testDebugUnitTest`) cover the queue, the profiles, the
timing, the upload and its classification, and the session changes.

Route E2E on an emulator (not part of CI): `tools/dev-stack/src/location-e2e.ts`
plays `packages/fixtures/gpx/walking.gpx` into the emulator and runs the whole
lifecycle against `location-check-server.ts`, which validates uploads with the
API's own `zLocUpload`. The real route is not wired into the server yet (SRV-09
follow-up). Build the shell for the stand-in's port, install it, and run:

```
JETLAG_LOCATION_CHECK=https://localhost:8465 \
  apps/native/scripts/build-android.sh assembleDebug -PjetlagApiHostDebug=localhost:8465
adb -s emulator-5660 install -r -t apps/android/app/build/outputs/apk/debug/app-debug.apk
deno run --allow-run --allow-net --allow-read --allow-env \
  tools/dev-stack/src/location-e2e.ts --serial emulator-5660 --port 8465
```

The emulator needs the mkcert root in its user CA store (`pnpm dev:stack
--android` does it) and a `google_apis` image.

## Navigation chrome (NAT-03, 05 §1.4)

The tab bar is drawn by the web layer on Android, so the shell has no `nav.v1`.
It has `nav.back.v1`: `MainActivity` registers an `OnBackPressedCallback` (the
manifest sets `enableOnBackInvokedCallback`) that sends `navBack` (three-button
back), and `navBackProgress`, `navBackCommit` and `navBackCancel` (predictive
gesture, API 33+) to the page while it listens. The router answers by popping,
or by calling `bridge.nav.exitApp()` (`moveTaskToBack`) when nothing took it.
The callback is never off: the system's own handling of back at the root of this
`singleTask` activity finishes it, and the page, its route and what is typed
are lost. The page says whether it would take back with
`bridge.nav.setBackHandled(true)`, which it does while an overlay or a handler
would (`connectNativeBack`, called by `AppRoot`). While it says no (a root
screen), or before it has started, the shell moves the task to the background
itself (`moveTaskToBack`, as Home does), with no animation. The page owns the
decision: an open layer closes first, then the screen on top goes back,
then (from Feed, the third tab, Game, Maps, Rules or Profile) the tab bar goes
to its first tab, and only a root screen leaves the app. Without the page
connected, every back moves the task to the background, from any screen.

Dialogs, the popup menu, date and time pickers, the share sheet and the
settings screens are `bridge/ui/NativeDialogs.kt` (AppCompat dialogs; the app
has no Material Components dependency). An alert has at most three buttons.

Checking by hand with the emulator: build with `JETLAG_NAV_CHECK=1
pnpm native:build:android`, then read the page with `adb shell uiautomator dump`
and drive it with `adb shell input tap`, `input keyevent KEYCODE_BACK` and
`input swipe 0 1200 700 1200 1500` (the edge gesture).

## Crash capture (05 §9.4)

`JetlagApplication` installs `diagnostics/CrashReporter`: an uncaught exception
handler spools JVM crashes with their stack, and a WorkManager job reads
`ApplicationExitInfo` (native crash tombstones and ANR traces, API 30+) and
sends the spool to `POST /v1/telemetry/errors`. Debug builds force failures:
`adb shell am broadcast -a app.jetlag.debug.DEV_CRASH -p dev.lcas.jetlagapp
--es kind jvm|anr`, and `adb shell kill -SEGV <pid>` for a native crash. Stacks
are resolved offline with the release build's `mapping.txt`:
`deno task symbols:resolve --report <report.json> --mapping <mapping.txt>`.

## Session end and lost web view processes (NAT-08b, 05 §9.4)

`bridge.diagnostics.lastSessionEnd()` is `diagnostics/SessionEnds.kt`: the
newest `ApplicationExitInfo` of the app's main process (API 30+), mapped to
`clean` (`EXIT_SELF`), `crash`, `anr`, `userForceQuit` (`USER_REQUESTED`) or
`killedBySystem` (low memory, signals, resource limits, package updates and
the like). Before API 30 only the JVM crash handler's mark says `crash`;
anything else is `unknown`. Exit descriptions never leave the class.
`webViewCrashes()` is `diagnostics/WebViewCrashLog.kt`, kept in shared
preferences. `PackWebViewClient.onRenderProcessGone` records the loss, and
`WebViewRecovery` recreates the activity, reopens the route the page was on and
records when the page loaded again. A fourth loss within a minute stops the
recovery, and Android ends the app instead of looping.

By hand: build with `JETLAG_DIAGNOSTICS_CHECK=1 pnpm native:build:android
assembleDebug`; the values are in logcat (`adb logcat -d | grep
"diagnostics lastSessionEnd"`). `--es kind exit` of the debug crash broadcast
is a clean exit. Kill a renderer with `adb root` and `kill -9` of the
`sandboxed_process` pid.

## Sign-in (NAT-06, 05 §5.3)

`bridge.auth` is in `bridge/auth/`. Passkeys and Google use Credential Manager
(`PlatformSignIn`): the server's WebAuthn options go in as JSON and the JSON
answer goes back. `autofill` mode is refused as `unsupported`. Sign in with
Apple is the page's web flow on Android, so release builds do not report
`auth.apple.v1`.

- **Passkeys** need Digital Asset Links for the RP ID
  (`delegate_permission/common.get_login_creds` for the package and the signing
  certificate, in `apps/apex`) and the server's `PASSKEY_ORIGINS` to list
  `android:apk-key-hash:<sha256 of the signing cert, base64url>` for each
  signing key (debug, upload, Play app signing).
- **Product owner:** `jetlagGoogleServerClientId` in `gradle.properties`, the Web
  OAuth client id of the Google Cloud project (the `aud` of Android ID tokens).
  The server lists it in `GOOGLE_CLIENT_IDS_ANDROID`. Until then the Google
  button reports a missing client id.
- **Dev issuer (debug builds):** with `jetlagDevIdpHostDebug` set (`localhost:8444`,
  reached through `adb reverse`), Google and Apple (`auth.apple.v1` is reported)
  open the dev issuer's account chooser in the browser. It redirects to
  `jetlag-dev://auth`, which only the debug manifest sends to `MainActivity`.
  Coming back without choosing is a cancellation.
- **Emulators** have no Google account, so Credential Manager has nothing to
  offer: passkeys and the real Google flow need a device with an account.

By hand: start the api and the dev issuer, build with
`JETLAG_NATIVE_WEB=check JETLAG_AUTH_CHECK=<api url> pnpm native:build:android
assembleDebug`, and tap the buttons; results are lines of the page.
