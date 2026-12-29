# iOS app

Capacitor 9 shell, Swift Package Manager only. Build locally with
`pnpm native:build:ios` (simulator, unsigned).

## Releasing to TestFlight

Pushing a tag `app-vYYYY.M.P` on `main` runs `.github/workflows/native-release.yml`.
The `ios` job runs `bundle exec fastlane ios internal` (in `fastlane/`) on a
`macos-26` runner with Xcode 26.6. It signs with `match`, uploads to TestFlight
and keeps the IPA and dSYMs as a workflow artifact. Pull requests that touch
native code only get the unsigned simulator build (`native.yml`).

`mise install` pins Ruby; Fastlane comes from the root `Gemfile`:
`bundle install`, then `cd apps/ios && bundle exec fastlane lanes`.

### What the product owner must create

Nothing below exists yet. The workflow reads all of it from the GitHub
environment `store-release` (Settings, Environments; turn on required
reviewers).

Accounts:

- Apple Developer Program membership for the team that owns `dev.lcas.jetlagapp`.
- A private GitHub repository for `match` (for example `jetlagapp-certificates`)
  and a fine-grained token with read and write on it.

In Apple Developer and App Store Connect:

1. Register the App ID `dev.lcas.jetlagapp` with the Associated Domains
   capability (the entitlements file needs it).
2. Create the app record in App Store Connect with that bundle id.
3. Create an App Store Connect API key (Users and Access, Integrations, Team
   Keys) with the App Manager role. Download the `.p8` once.
4. Create an internal TestFlight group and turn on automatic distribution for
   it. The lane does not wait for processing, so this is how builds reach it.

Then, from a checkout with Ruby from `mise` and the values below exported, run
`cd apps/ios && bundle exec fastlane certificates` once. It creates the
distribution certificate and profile and writes them, encrypted, to the match
repository.

`store-release` environment variables (not secret):

| Name | Value |
| --- | --- |
| `APPLE_TEAM_ID` | 10-character team id |
| `MATCH_GIT_URL` | clone URL of the match repository |

`store-release` environment secrets:

| Name | Value |
| --- | --- |
| `APP_STORE_CONNECT_KEY_ID` | key id of the API key |
| `APP_STORE_CONNECT_ISSUER_ID` | issuer id shown on the Keys page |
| `APP_STORE_CONNECT_KEY_P8_BASE64` | `base64 -i AuthKey_XXXX.p8` |
| `MATCH_PASSWORD` | a new passphrase that encrypts the match repository; also store it in the team password manager |
| `MATCH_GIT_BASIC_AUTHORIZATION` | `printf '%s' 'github-user:token' \| base64` |

One repository variable (Settings, Secrets and variables, Actions, Variables),
shared with Android: `NATIVE_BUILD_OFFSET`, optional, added to the workflow run
number to get the build number. Set it above the highest build already uploaded.

Push (APNs) keys are a separate task and are not used here.

## Offline packs and the deadline courier (05 §4.6.4, §4.6.6)

- **Packs.** `PackDownloader` fetches every file in 8 MiB Range chunks with a
  background `URLSession` (one task per chunk), checks each chunk and file
  against the hashes of the pack manifest, and swaps the finished directory
  into `Application Support/jetlag-packs/<mapVersionId>/`. A file that another
  complete pack holds under the same name (names are content hashes) is linked
  in instead of downloaded, which is how a new map version costs only what
  changed. Interrupted downloads continue from the chunks that are in.
- **Serving.** WebKit allows one scheme handler per scheme and Capacitor owns
  `capacitor`, so `PackSchemeHandler` serves
  `jetlag-pack://localhost/<mapVersionId>/<file>` with Range, `If-Match`,
  HEAD and CORS (the page is on another origin; preflights are answered).
  05 §4.6.6 names `capacitor://localhost/_packs/...`: this is the same thing on
  its own scheme. A page CSP needs `jetlag-pack:` in `connect-src` and
  `worker-src` if it sets those.
- **Courier.** `Courier` sends handed-over requests with a background
  `URLSession` to `https://$(JETLAG_API_HOST)` (Base.xcconfig, Debug.xcconfig
  points at the local stack), on the two allow-listed paths only, with the
  allow-listed headers only, and keeps each outcome until the web layer reads
  it. `JETLAG_API_HOST` is a build setting on purpose: the web layer chooses
  what to send, not where.

## Navigation chrome (NAT-03, 05 §1.4)

`NavChromeViewController` holds the web view and a native `UITabBar` (Liquid
Glass on iOS 26). The web router drives it with `bridge.nav` (`setTabs`,
`select`, `setTabBarHidden`; events `tabSelect` and `tabReselect`). The bar's
height, with the home indicator, reaches the page as `--wp-inset-bottom` and
`--wp-inset-duration`. The last value is kept and injected as a user script at
document start, so a page load starts with the right padding. The page has to
call `setTabs` once at boot (an empty list is fine); until then the inset from
the last run stays. Tab labels are message keys that must exist in
`messages/en/native.json` (`native.tab.*`); icons are `nav.*` ids (mapped to SF
Symbols in `NavIcons`) or SF Symbol names. The standalone bar stays at the
bottom on iPad.

A full-screen overlay (the pause, the rest, the end of a game, the photo viewer)
sits in front of the bar: the page counts the open ones (`FullScreenOverlays`)
and calls `setTabBarHidden` while the count is above 0. The bar slides away and
the inset becomes the home indicator alone, which is also the inset of a screen
with no tabs. The page sends nothing in a shell without `nav.v1`, which keeps
its bar. Android draws the bar in the page, which hides it itself.

Alerts, action sheets, menus, the date and time picker and the share sheet are
`NativeDialogs`. A menu opens from the `anchor` rectangle (CSS pixels) through an
invisible `UIButton`.

UI test: build with the check page, then run the tests.

```sh
JETLAG_NATIVE_WEB=check JETLAG_NAV_CHECK=1 pnpm native:build:ios
cd apps/ios/App && xcodebuild test -project App.xcodeproj -scheme AppUITests \
  -destination 'id=<simulator udid>' -derivedDataPath ../build -parallel-testing-enabled NO \
  CODE_SIGN_IDENTITY=- CODE_SIGNING_ALLOWED=YES CODE_SIGN_STYLE=Manual
```

## Location sharing and the run Live Activity (05 §8.1)

*When In Use* only, no *Always*. `LocationRunSession` (an actor) holds a
`CLServiceSession` and a `CLBackgroundActivitySession` while the server profile
wants positions, samples with `CLLocationUpdate.liveUpdates`, drops fixes closer
than 15 m (5 m in `endgame-hider`) unless 60 s passed, and writes the rest to
`LocationQueue` (SQLite in Application Support, 24 h, 20 000 rows).
`LocationUploader` sends the queue as gzipped batches of up to 120 fixes to
`https://$(JETLAG_API_HOST)/v1/games/<id>/locations` only (`UploadTarget`),
with the token the web layer gave, 5 s / 60 s cadence, backoff with jitter,
and no redirects. A 401 or 403 stops uploading until the web layer sends a new
token. `sharing: false` in the answer (a pause or a rest) releases the sessions
and ends the activity; the web layer starts them again in the foreground. The
session config (with the token) is kept in the Keychain so Core Location's
background relaunch resumes sharing before the web view loads. Force-quit and
reboot stop sharing; the server's gap detection covers that.

The Live Activity (`Widgets/`, extension `JetlagWidgets`) shows role, phase, the
run clock, the pending deadline and the sharing state. Clocks are system timer
text, so it ticks without updates. It ends at `until` and with the session.

Tests: `cd apps/ios/App && xcodebuild test -project App.xcodeproj -scheme App
-destination 'id=<udid>' -derivedDataPath ../build -only-testing:AppTests
CODE_SIGN_IDENTITY=- CODE_SIGNING_ALLOWED=YES CODE_SIGN_STYLE=Manual`.

GPX check on a simulator: start the stand-in
(`deno run -A tools/dev-stack/src/location-check-server.ts --port 8465`), build
with `JETLAG_LOCATION_CHECK=https://localhost:8465 pnpm native:build:ios` and
`JETLAG_API_HOST=localhost:8465` as an `xcodebuild` setting, install the mkcert
root and grant location (`xcrun simctl privacy <udid> grant location
dev.lcas.jetlagapp`), launch, play a route with `xcrun simctl location <udid>
start ...` (see `tools/dev-stack/src/route.ts`) and send the app to the
background. `GET /__locations` shows what arrived; `POST /__mode` with
`{"sharing": false}` simulates a pause and `{"status": 503}` server errors;
`POST /__cmd` plays the web layer (`start`, `update`, `stop`).

## Crash capture (05 §9.4)

`Diagnostics/CrashReporter.swift` subscribes to MetricKit at launch, turns each
`MXDiagnosticPayload` into reports (`MetricKitReports.swift`), scrubs them
(`ReportScrubber.swift`), spools them in Application Support and sends them to
`POST /v1/telemetry/errors` from native code. MetricKit delivers nothing on the
simulator. Debug builds take `-jetlag-debug-payload <file>`, the JSON of an
`MXDiagnosticPayload`, through the same path, and `-jetlag-debug-crash` crashes
the app three seconds after launch. Stacks are resolved offline:
`deno task symbols:resolve --report <report.json> --dsym <App.app.dSYM>`.

## Session end and lost web view processes (NAT-08b, 05 §9.4)

`bridge.diagnostics.lastSessionEnd()` and `webViewCrashes()` are answered by
`Diagnostics/SessionEnds.swift`, `CrashMarker.swift`, `SessionTracker.swift` and
`WebViewCrashLog.swift`. iOS never says why a process ended, so the app keeps a
marker (foreground, background, terminated, a memory warning) and a fatal
signal handler writes a mark file; the next launch infers the answer. A
terminated marker is `clean`, a signal mark `crash`, a restart or update
`killedBySystem`, a death in the foreground `killedBySystem` (memory or
watchdog), a death in the background `userForceQuit` unless a memory warning
came first. The last two are guesses. A MetricKit crash payload that covers the
time the app was last seen upgrades a guess to `crash` or, for a watchdog
termination, `anr`.
`WebContentObserver` wraps Capacitor's navigation delegate: it records
`webViewWebContentProcessDidTerminate`, lets Capacitor reload, and records when
the page finished loading again.

Unit tests need no host app:

```sh
cd apps/ios/App && xcodebuild test -project App.xcodeproj -scheme AppTests \
  -destination 'id=<simulator udid>' -derivedDataPath ../build \
  CODE_SIGN_IDENTITY=- CODE_SIGNING_ALLOWED=YES CODE_SIGN_STYLE=Manual
```

By hand: build with `JETLAG_DIAGNOSTICS_CHECK=1 pnpm native:build:ios Debug`;
the page shows both values on its first line (screenshot it with
`xcrun simctl io <udid> screenshot`). Debug builds take `-jetlag-debug-crash`
and `-jetlag-debug-exit` (posts `willTerminate`, then exits). Kill the
`WebContentExtension` process of your simulator with `kill -9` for a lost web
view process.

## Sign-in (NAT-06, 05 §5.3)

`bridge.auth` is in `App/Auth/`. Passkeys and Sign in with Apple use
AuthenticationServices (`PlatformSignIn`); the sheet is always modal, and
`autofill` mode is refused as `unsupported`. `PasskeyCodec` turns the server's
WebAuthn options into provider requests and the answers back into the
`RegistrationResponseJSON` / `AuthenticationResponseJSON` the server verifies.
Apple returns the `authorizationCode` too, which the server trades for the
refresh token it revokes on deletion. Google uses the GoogleSignIn-iOS package
(pinned in the project, 9.2.0) with the nonce it is given.

- **Entitlements:** `webcredentials:` and `applinks:` for `JETLAG_LINK_DOMAIN`
  (a placeholder until the product owner picks the domain; the AASA file with
  the team id is served by `apps/apex`), and Sign in with Apple.
- **Product owner:** `JETLAG_GOOGLE_IOS_CLIENT_ID` and
  `JETLAG_GOOGLE_IOS_REVERSED_CLIENT_ID` in `Base.xcconfig`, from an iOS OAuth
  client in Google Cloud. The server lists the id in `GOOGLE_CLIENT_IDS_IOS`.
  Until then the Google button reports a missing client id.
- **Dev issuer (debug builds):** with `JETLAG_DEV_IDP_HOST` set (Debug.xcconfig
  does, `localhost:8444`), Apple and Google open the dev issuer's account
  chooser in an `ASWebAuthenticationSession` and redirect to
  `jetlag-dev://auth`. Clear the setting to try the real providers in a debug
  build. Release builds ignore it.
- **Passkeys on a simulator:** they need the app to be associated with a real
  domain. With the placeholder domain the call fails with an
  `AuthorizationError 1004`. Test them on a device against staging.

By hand and in UI tests: start the api and the dev issuer, build with
`JETLAG_NATIVE_WEB=check JETLAG_AUTH_CHECK=<api url> pnpm native:build:ios Debug`
and tap the buttons. `UITests/AuthUITests.swift` drives the Apple and Google
chooser flows. They skip unless `TEST_RUNNER_JETLAG_AUTH_UI_TESTS=1` is set on
the command (the runner sees `JETLAG_AUTH_UI_TESTS`), because CI's navigation
run builds a different page: `TEST_RUNNER_JETLAG_AUTH_UI_TESTS=1 xcodebuild test
-scheme AppUITests -only-testing:AppUITests/AuthUITests ...`. With the flag set,
a missing or broken sign-in page fails them.
