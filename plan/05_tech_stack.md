# 05 — Tech stack and architecture

Owner focus: client framework choice, native shells and navigation, backend architecture, data stores, realtime protocol, API design, time model, offline-first sync, strings and content, auth, unlock verification, push, media, location pipeline, server geo engine, transit data, observability, deployment on Railway, testing, repo layout.

This section follows `00_brief.md` (D1–D12, and the binding revision 2 decisions V2-1…V2-15) and the reconciliation decisions R1–R10 in `PLAN.md`. Versions and platform facts were checked on **2026-12-22** (npm registry, vendor docs, Railway docs and changelog); see [§14](#14-version-and-status-notes). Where something could not be confirmed, the text says so.

### Revision 2 changes

- **V2-15 framework re-evaluation.** §1 is rewritten: a fresh, scored comparison of React Native + Expo (SDK 58, RN 0.88) with web vs Svelte 5 + SvelteKit + **Capacitor 9** (9.0 shipped 2026-11-30, 9.2 current). It now covers OTA/live updates in depth (§1.5). The recommendation stays **Svelte + Capacitor**, now on Capacitor 9, mostly because of the single-map-renderer rule (V2-1), Temporal (V2-4), the web authoring surface and one gallery. Every place below that depends on the choice is marked **[A]** (Svelte + Capacitor) or **[B]** (RN + Expo).
- **V2-14 native navigation decided** (§1.4): native tab bar on iOS, web-rendered Material chrome with native-driven predictive back on Android, native system UI (alerts, menus, share, pickers) on both. The RN equivalent is listed too.
- **V2-9 hosting is Railway, EU only** (§10, rewritten). Hetzner, Caddy, systemd socket activation and Cloudflare R2/CDN are gone. New topology: one volume-backed `api` service in Amsterdam, stateless workers, Railway Buckets (Tigris, `ams`), Railway Websites/CDN for the web bundle, Railway tracing/logs/metrics plus an EU metrics backend. The deploy plan accepts Railway's volume rule (no overlapping deployments, so each server deploy has a short outage) and is built around drain, a deploy gate and client resume.
- **V2-4 Temporal** is the time model end to end (§2.6): TS types, Zod codecs, canonical ISO/RFC 9557 strings in SQLite and on the wire, server and client clocks, timer scheduling, polyfill strategy. Epoch numbers are removed from every API, schema and table.
- **V2-5 offline-first** client architecture (§4.6): local store, intent outbox, optimistic-UI classes, a native "courier" for deadline-critical intents, resumable S3 multipart uploads, offline map packs in v1, low-bandwidth mode, push as wake-up, delivery-state hooks for the "not yet delivered" UX.
- **V2-6 strings** (new §15): message catalogs compiled to functions that the server also uses for push and email, generated iOS String Catalogs and Android `strings.xml`, codes-plus-params errors, content files, lint rules, per-message review status with a CI release gate, pseudo-localization. (Revision 3 switched the syntax to Unicode MessageFormat 2.)
- **V2-7 auth** (§5): SMS removed for v1 behind a `VerificationChannel` seam. Email must be verified (6-digit code first, magic link fallback) before the account is usable, then passkey registration. Apple and Google sign-in. Threat model and abuse controls updated (no third-party captcha; EU email provider).
- **V2-8 unlock** (§6): the product owner supplies the bank. New import format (CSV or JSONL plus `editions.json`), validation rules, a dry-run diff, and an admin CLI. Hashing happens in server memory at import, and plaintext is never stored.
- **V2-1 authoritative map** (new §2.5): the server geo engine computes answers for radar, thermometer, matching, measuring and tentacle questions and for casting-cost conditions. It runs on per-map-version in-memory indexes with defined exactness, determinism and performance targets. Answers are proposed to the hider and logged with provenance.
- **V2-10 Transitous** (new §16): its feed catalog feeds the map pipeline. The public MOTIS API is **not** used in production (its usage policy forbids commercial use and heavy traffic). Runtime transit facts come from static GTFS in the map artifacts, with an optional self-hosted MOTIS on Railway later.
- EU-only data residency note (§10.9), the security checklist, testing, repo layout (`messages/`, `content/`, `packages/i18n`), open questions and dependencies are updated. Resolved questions were removed: hosting, SMS, unlock bank, offline maps in v1, clock start, licensing.

### Revision 3 changes (product-owner decisions, 2026-12-22)

- **Strings use Unicode MessageFormat 2 (MF2), not ICU MessageFormat 1** (§15, rewritten). MF2 has been a stable Unicode spec since CLDR 47 (2025-03). Catalogs are JSON files with MF2 message strings. `tools/i18n` parses and validates them with the reference implementation (`messageformat` 4.x) and **compiles each message to a typed function** with a small runtime and our own functions (`:jl:duration`, `:jl:distance`, `:jl:datetime`). Paraglide JS is dropped because it reads inlang's MF2-*inspired* format, not MF2. Native shells get generated `.xcstrings` and `strings.xml` for a strict subset of MF2. Spike S7, the comparison rows, CI checks and §14 are updated.
- **No Sentry, no Grafana Cloud** (§9, rewritten). Observability is Railway-only: structured logs, Railway tracing over OTLP, and OTLP **metrics** sent to Railway (custom metrics enabled on the project). Client JS errors and native crashes (MetricKit on iOS, `ApplicationExitInfo` on Android) go to our own `POST /v1/telemetry/errors` endpoint. No app-level alerting in v1 (Railway has no RailQL/custom-metric alerts yet); only Railway infra monitors and platform webhooks page. §10.5, §10.8, §10.9, §11, §12 and §13 are updated.
- **How the mobile apps are built** (new §10.6.2): project structure, local development with live reload, signing, CI on GitHub Actions macOS runners with Fastlane, build numbering, TestFlight and Play tracks, which bundle is embedded in the binary, toolchain versions, store review preparation (a pre-unlocked reviewer account and a demo game), and one-command setup.
- **iOS location works like WhatsApp live location and Slopes** (§8.1, rewritten). The app asks only for *When In Use*. During the user's active run it holds a time-limited `CLBackgroundActivitySession` (so the blue indicator shows) plus a run Live Activity. **The *Always* upgrade is dropped.** Server-side gap detection and a "tap to resume" push cover force-quits. **The iOS minimum rises to 18**: it runs on the same devices as iOS 17 and adds `CLServiceSession`. Android mirrors this with a while-in-use foreground service. The minimal run Live Activity moves to v1.

---

## 0. Summary of decisions

| Area | Decision |
|---|---|
| Client | **Option A**: one Svelte 5 + SvelteKit 3 web app in SPA mode. The same bundle ships on the web and inside **Capacitor 9** shells on iOS and Android. In-house Swift and Kotlin plugins sit behind one typed, versioned bridge (`@jetlag/bridge`). React Native + Expo scored second (3.7 vs 4.1 of 5, §1.3). |
| Native navigation (V2-14) | iOS: a native `UITabBar` (Liquid Glass) drives the router. Navigation bars, stacks and content sheets are web-rendered by `@jetlag/ui` in the iOS look. Android: web-rendered Material 3 chrome, edge-to-edge, with **predictive back driven natively** (progress events forwarded to the router). Native system UI on both: alerts, action sheets, menus, share, date/time pickers. (§1.4) |
| Map rendering | **MapLibre GL JS everywhere**: web, iOS and Android, one renderer (V2-1). Offline packs are served to GL JS from local storage. A native MapLibre view stays an escape hatch behind `MapSurface` only if spike S1 fails. |
| OTA | Live updates of the web bundle via the **Capawesome Live Update** plugin with **self-hosted, signed bundles** in a Railway bucket and a manifest served by our API (channels, staged rollout, auto-rollback, native-compat ranges). Ionic Appflow is excluded (closes 2027-12-31). (§1.5) |
| Backend runtime | **TypeScript on Deno 2.x** (2.9 current; Temporal stable since 2.7, built-in OpenTelemetry). |
| Backend shape | A singleton `api` service. Each game is an in-memory **actor** with a single writer. Every change is an append-only **event** in SQLite. Snapshots plus replay rebuild state, and deadlines are recomputed from the log on boot. |
| Server geo engine (V2-1) | In-memory, immutable indexes per active player-map version. A deterministic, geodesic, versioned engine computes question answers and condition checks. Answers are *proposed* to the hider, who sends or (only where the rules allow) overrides them. (§2.5) |
| Time (V2-4) | Temporal types in all code. ISO 8601 / RFC 9557 strings on the wire and in SQLite (canonical, lexicographically sortable). Zod codecs. Never epoch numbers. Native Temporal on Deno, Chrome/Android WebView 144+, Firefox 139+ and Safari/iOS 27.3+, with a conditional `temporal-polyfill` elsewhere. (§2.6) |
| API | Contract-first **oRPC** (Zod 4) in `@jetlag/api`. Typed client, generated **OpenAPI 3.1**, RFC 9457 errors carrying **codes + params only**, and a required `Idempotency-Key` on every mutation. |
| Realtime | One WebSocket per client. Each viewer class gets its own projected stream with a dense sequence number. Clients resume from the last seq; large catch-ups go over compressed HTTP. |
| Offline (V2-5) | A durable local store per game, an **intent outbox** with idempotency, three action classes (optimistic / queued / online-only), a native courier for deadline-critical intents, resumable direct-to-bucket uploads, offline map packs for the whole player map, and a low-bandwidth mode. No third-party sync engine. (§4.6) |
| Strings (V2-6) | **Unicode MessageFormat 2** catalogs (`messages/`, `content/`: JSON files of MF2 strings). The reference `messageformat` 4.x parses and validates them, and our compiler (`tools/i18n`) turns them into **typed per-message functions** with a ~3 KB runtime. The same output runs in the clients *and* on the Deno server. Custom functions: `:jl:duration` (Temporal.Duration), `:jl:distance` (the game's unit set), `:jl:datetime` (Temporal, room time zone). Generated `.xcstrings` and `strings.xml` hold a simple MF2 subset for native code. Lint blocks raw text, and a CI gate blocks unreviewed messages from release builds. (§15) |
| Database | **SQLite** (WAL) on a Railway volume. **Litestream** replicates to a separate Railway bucket, Railway volume backups run daily/weekly/monthly, and a nightly encrypted copy goes off-Railway (EU). Two files: `main.db` and `ephemeral.db`. No Postgres. |
| Object storage / CDN | **Railway Buckets** (S3-compatible, Tigris, region `ams`, private, free egress), read through presigned URLs. The web app is a **Railway Website** (static, free CDN, PR previews). |
| Auth (V2-7) | An own thin module on SimpleWebAuthn and jose. Email + verification code (magic-link fallback) → passkey. Sign in with Apple and Google. **No SMS in v1** (seam kept). EU transactional email provider. |
| Unlock (V2-8) | The product owner supplies the bank as CSV/JSONL. The admin CLI validates, dry-runs, diffs, and imports over the admin API, which normalizes and HMACs in memory. |
| Transit (V2-10) | The Transitous feed catalog is the primary GTFS source list for the pipeline, with the Mobility Database as fallback. No production dependency on the public Transitous API. Optional self-hosted MOTIS later. (§16) |
| Push | Direct APNs, FCM HTTP v1 and Web Push (VAPID). Push text is rendered server-side from the catalogs in the recipient's locale, using projected events only. Local notifications cover known deadlines. |
| Location | A native location service in each shell uploads directly over HTTPS, batched and gzipped. **iOS (18+): *When In Use* only**, plus a `CLBackgroundActivitySession` and a run Live Activity held for the user's active run (blue indicator, like WhatsApp live location). No *Always* upgrade. **Android: a while-in-use `location` foreground service**, no background-location permission. The server detects upload gaps and sends a "tap to resume" push. The web shares location in the foreground over the WebSocket. (§8.1) |
| Observability | **Railway only** (no Sentry, no Grafana Cloud). Structured JSON logs, Railway tracing (Deno OTel → Railway collector), and OTLP metrics to Railway (custom metrics). Railway monitors (infra) and webhooks (platform events) are the only alerting; app-level signals are dashboards, not alerts, in v1. Client errors and native crashes (MetricKit, `ApplicationExitInfo`) go to our own `POST /v1/telemetry/errors`, and stacks are resolved with source maps, dSYMs and R8 mappings kept in a private bucket. No coordinates anywhere. (§9) |
| Mobile builds | `apps/ios` (Xcode 26+, SPM, iOS 18+) and `apps/android` (Gradle, AGP 9.4, minSdk 26 / target 37). Web bundle build → `cap sync` → native build. **GitHub Actions** (macOS runner with Xcode 26) + **Fastlane** → TestFlight and Play internal/closed tracks. Each binary embeds the web bundle of its release tag; live updates replace it later. (§10.6.2) |
| Hosting (V2-9) | **Railway, EU West (Amsterdam) only.** Environments: `production`, `staging`, ephemeral PR environments. A deploy gate waits for a quiet window, and clients ride out the deploy outage of the volume-backed service. |
| Repo | A pnpm workspace monorepo. Deno for the server, tools and rules tests. `messages/` and `content/` are first-class top-level folders. |

---

## 1. Client architecture

### 1.1 What the clients actually have to do

The rules and revision 2 shape the client more than framework taste does. Hard requirements:

- **Background location for the whole run, for hours or days.** The app replaces the rulebook's tracker (Find My). The server also needs the hider anchor's location: under V2-1 it computes answers from it, and it uses it for Untethered Spirit, the end-of-run reveal, Time Trap pass-through and end-game detection. This is why native apps exist.
- **Tight deadlines:** 5 min for most answers, 10/20 min for photo answers, **60 s for Curse of the Sniper**, **30 s per hangman reply**, 5 min for the Long Shot guess. Notifications must arrive while the phone is in a pocket, and deadlines are judged by **server receipt** (R9). An answer stuck in a tunnel has to be very visibly "not yet delivered" (V2-5).
- **Photo and video capture** as answers, casting costs and clear conditions: Bird Guide video up to 15 min, Okaihau Express singing video, Strider, Zoologist, and so on. Photo questions require the phone's normal aspect ratio and the default lens with no zoom.
- **Hidden information.** The hand, the deck, the hider's station and location, Gilded Inquiry's secret question and Trickster overrides must never reach seekers.
- **One authoritative map (V2-1)** with live positions, elimination shading, zones, curated POIs and category definitions. It must be **available offline for the whole player map** (V2-5). Map authoring (borders, curation queues, category definitions) is a heavy desktop-web task.
- **Offline and low connectivity everywhere** (trains, tunnels, mountains): local cache, outbox, resumable uploads, deterministic catch-up.
- **No strings in code (V2-6)** and **Temporal everywhere (V2-4)**, including in native code paths (local notifications, Live Activities, widgets).
- **Multi-day games.** Apps get killed, OSes update, people switch phones.
- **QR invites, share sheet, deep and universal links, haptics, light/dark/sunlight themes, and a platform-adjusted look** from one design system and gallery (D11).

### 1.2 Options compared

- **A. Svelte 5 + SvelteKit 3 (SPA mode) + Capacitor 9.** One web app shipped as-is on the web and inside Capacitor shells, with in-house Swift/Kotlin plugins behind `@jetlag/bridge`.
- **B. React Native 0.88 + Expo SDK 58 + Expo Router (native) + react-native-web / Expo Router web.** New Architecture, Hermes V1. SDK 59 is in beta (2026-12-16).

The first draft also looked at a hand-written webview shell (A′) and Tauri 2 mobile (C). Both stay rejected: A′ re-implements what Capacitor gives for free, and C still relies on community plugins for push and background work, which is the core of this app.

**What changed since the first comparison.** Capacitor 9 (2026-11-30): a SwiftUI `App` entry point and UIScene lifecycle on iOS, Swift-only iOS core built from source via SPM, Cordova optional, edge-to-edge by default on Android with native inset handling, minSdk 26 / target 37, iOS 16 minimum (we set **iOS 18**, §8.1), and R8 by default. Expo SDK 58 (2026-10-15): RN 0.88, **Expo Router native tabs and toolbars stable**, Expo UI `NavigationStack`/`Toolbar`, and `expo-location/next` for background location. Safari 27.3 (2026-12-14) **ships Temporal**, so every evergreen engine and both mobile WebViews now have it natively; Hermes still has no confirmed Temporal. The product owner also made **one map renderer** a requirement (V2-1).

Detailed breakdown:

| Criterion | A: Svelte + SvelteKit + Capacitor 9 | B: React Native + Expo (+ web) |
|---|---|---|
| **Native feel: navigation** (stacks, tabs, gestures, predictive back, large titles, sheets) | Not native by default. Tabs, nav bars, push/pop transitions, interactive swipe-back, large titles and sheet detents are built in `@jetlag/ui` (04 §3.5). Hybrid fixes (§1.4): a native `UITabBar` on iOS, native-driven predictive back on Android, native alerts, menus, share and pickers. A native *stack* of webviews is impractical: one GL context and app state per webview. Weak spots: rubber-banding and gesture physics are close to native but not identical, and iOS Liquid Glass can only be approximated in CSS (which is why the tab bar is native). | **Native by default.** Expo Router native stack (`UINavigationController` / Fragment stack) with large titles, `formSheet` detents, native header search, native tabs (`UITabBarController` with Liquid Glass, Material bottom navigation), and Android predictive back through react-native-screens. Gestures via Gesture Handler and Reanimated. Clearly better. |
| **Native feel: everything else** (lists, inputs, keyboard, text) | Real WebKit/Chromium text, selection and inputs. Keyboard avoidance via `@capacitor/keyboard` (`resize: native`). Long lists are virtualised in the web layer. Fine if engineered, and budgeted in the gallery. | Native views. Expo UI offers SwiftUI/Compose components. Better. |
| **One map renderer (V2-1)** | **Yes.** MapLibre GL JS everywhere: same layers, shading, hit-testing, label rules and elimination rendering. | **No, unless compromised.** The natural design is `@maplibre/maplibre-react-native` 11 on iOS/Android plus GL JS on web: **two map stacks**. Their style spec is shared, but custom layers, hit-testing, animation, offline storage and runtime styling differ. The only single-renderer route is running GL JS inside **Expo DOM components** (`'use dom'`, a WebView) on native. That gives up native map performance and adds a serialisation boundary for every marker and state update, so it combines the weaknesses of both options. |
| **Map performance on mobile** | GL JS (WebGL2) in WKWebView / Android WebView. Fine on recent devices. The worst case (large game, ~8.5k stations, elimination masks with holes, 12 live markers) on low-end Android is unproven: spike **S1**. | Best with native MapLibre (Metal/Vulkan), but that violates V2-1. Via DOM components it is the same as A or worse. |
| **Web quality** (pre-game authoring on desktop: border editor, curation queues, tables, drag-drop, context menus, keyboard shortcuts) | Excellent. It is a web app first. | Weak. react-native-web screens feel like a phone app on desktop, and complex authoring UI fights RN primitives. Teams usually build a second, DOM-based web UI for this, which means two UIs. |
| **Offline-first (V2-5)** | Outbox and stores in TS. Durable data in native SQLite (`@capacitor-community/sqlite`) in shells, IndexedDB/OPFS on web. Offline PMTiles served to GL JS by a native scheme handler with Range support (S2). Native courier for deadline intents (§4.6). One offline-pack format for all platforms. | `expo-sqlite` (native, plus wasm/OPFS on web). Background fetch and task manager. Offline packs: MapLibre Native offline/PMTiles on mobile but a different mechanism on web (OPFS + GL JS), so **two offline-map implementations**. Same courier idea via native module. |
| **i18n (V2-6, Unicode MessageFormat 2)** | MF2 catalogs compiled to typed functions by our compiler, built on `messageformat` 4.x (§15.3). The same output runs on the Deno server for push and email, and its `Intl` calls run on the full browser/V8 `Intl`. Svelte raw-text linting needs a small custom ESLint rule (§15.6). | The same MF2 compiler works on Hermes (or the `messageformat` runtime). Lingui and FormatJS are MF1-only, so B loses its mature-library advantage. JSX raw-text lint is still mature (`eslint-plugin-i18next`). Hermes `Intl` coverage is narrower than browsers' (e.g. plural rules, `DurationFormat`, time-zone formatting), so `:jl:*` functions need polyfills there. |
| **Temporal (V2-4)** | **Native** on Deno 2.7+, Chrome and Android WebView 144+, Firefox 139+ and Safari/iOS 27.3+. A conditional ~20 KB-gzip polyfill loads only on older iOS WKWebView (iOS 18–27.2) and old browsers. | **Polyfill always** on native: Hermes has no Temporal that we could confirm. The polyfill depends on `Intl.DateTimeFormat` with IANA time zones, and Hermes' `Intl` must be verified. A FormatJS `Intl` polyfill plus tz data could add ~100+ KB. Two Temporal implementations in production (native on web and server, polyfill on phones). |
| **Passkeys** | Native ASAuthorization / Credential Manager through our bridge, WebAuthn on the web, same JSON shapes for the server (SimpleWebAuthn). WebAuthn inside WKWebView also works with the `webcredentials` associated domain (fallback). | `react-native-passkey` 3.x or own module. Equal. |
| **Social login** | Native Apple (AuthenticationServices) and Google (Credential Manager / Google Sign-In) via our bridge or `@capgo/capacitor-social-login` 9.x. Google blocks OAuth inside webviews, so login must be native in both options. | `expo-apple-authentication`, `@react-native-google-signin`. Slightly less glue. |
| **Background location** | Own Swift/Kotlin service (§8): *When In Use* + `CLBackgroundActivitySession` on iOS and a while-in-use foreground service on Android. Transistorsoft's Capacitor plugin 9.x (commercial licence) is the fallback. Native in both options. | `expo-location/next` (SDK 58) or Transistorsoft for RN. JS wake-ups in the background stay fragile, so the native upload path is the same work. Slight edge to B for maintained first-party modules. |
| **Push** | Own plugin or `@capacitor/push-notifications` 9. The server talks to APNs/FCM directly in both options. | `expo-notifications`. Slight edge to B in setup. |
| **Live Activities / widgets / Android ongoing notification** | Swift (ActivityKit, WidgetKit) and Kotlin targets in the native projects. Data via App Group and ActivityKit push. | Same Swift/Kotlin. Expo config plugins (`expo-apple-targets`) make adding targets easier. Slight edge to B. |
| **Camera** (default lens, 1×, no crop, EXIF strip, long video) | Own capture plugin (AVFoundation / CameraX), returning file paths. The preview uses `convertFileSrc`. | `expo-camera` or VisionCamera. Slight edge to B. |
| **Deep / universal links, QR, share, haptics** | `@capacitor/app` URL events → SvelteKit router. VisionKit/ML Kit scanning. `@capacitor/share`, `@capacitor/haptics`. Trivial. | Expo Router gives automatic deep links per route. `expo-camera` barcodes. Trivial. |
| **Component gallery (D11)** | One Storybook (Svelte CSF) in the browser *and* inside the shells. One renderer, Playwright visual snapshots across `ios`/`android`/`web` looks. | Storybook for React Native (on-device) plus Storybook on react-native-web. Two renderers to keep in sync, and the web rendering isn't what phones show. |
| **Testing** | Vitest + Testing Library + Playwright (Chromium, WebKit, Firefox) cover nearly all UI logic. Maestro only for shell-level flows. | Jest + RNTL, Maestro/Detox for most flows, plus a separate Playwright suite for web. More suites. |
| **Code sharing with the Deno server** (`@jetlag/rules`, `@jetlag/geo`, `@jetlag/api`, i18n) | Same ESM packages, and the same engine family (V8/JSC) as the server and tests. ~95% of client code shared across platforms. | Metro bundles the workspace packages fine. Hermes differences (Temporal, `Intl`) mean the shared rules engine runs on a different time implementation on phones. ~85–90% shared, plus the separate desktop authoring UI. |
| **OTA / live updates** (§1.5) | Live updates replace the **whole UI and all client logic**. The same bundle (by hash) runs on web and in shells. Tooling: Capawesome Live Update (OSS plugin, Cloud or self-hosted, code signing, channels, auto-rollback) or Capgo (OSS, self-hostable). We own native-compat ranges ourselves (bridge versioning). | **EAS Update** is the most mature: fingerprint runtime versions, channels and branches, gradual rollouts, rollbacks including back to the embedded bundle, code signing, and a self-hostable open protocol. Updates the whole JS layer, but nothing native (including native-tab configuration added via config plugins). |
| **Store review risk** | Guideline 4.2 ("elevate it beyond a repackaged website"). Mitigated by substantial native features: background location, Live Activity, widget, native auth, camera, native tab bar on iOS, local notifications. Low. | Low. |
| **Team velocity / hiring** | High for web-heavy work: every screen dev can work on every platform. Native work is concentrated in a small plugin set (~5–7k LOC Swift + Kotlin, estimate). | High for mobile-native work. Needs RN expertise and a web/desktop strategy. |

### 1.3 Scoring and recommendation

Scores are 1 (poor) to 5 (excellent) against *this* product's requirements. Weights reflect V2-1/V2-5/V2-14/V2-15 priorities and sum to 100. Option B is scored in its best-faith configuration: native MapLibre on mobile and GL JS on web. The DOM-components variant would raise "one map renderer" to 4 but drop map performance to 3 and offline maps to 3, for a total of about 3.7 either way.

| # | Criterion | Weight | A: Svelte + Capacitor 9 | B: RN + Expo |
|---|---|---|---|---|
| 1 | Native feel and navigation (V2-14) | 12 | 3 | **5** |
| 2 | One map renderer (V2-1) | 12 | **5** | 2 |
| 3 | Map performance on mobile | 6 | 3 | **5** |
| 4 | Web/desktop quality (pre-game authoring) | 10 | **5** | 2 |
| 5 | Offline-first incl. offline map packs (V2-5) | 8 | 4 | 4 |
| 6 | i18n tooling (V2-6, MF2) | 5 | 4 | 4 |
| 7 | Temporal (V2-4) | 5 | **4** | 2 |
| 8 | Passkeys and social login | 4 | 4 | 4 |
| 9 | Background location, push, Live Activities, camera | 8 | 3 | **4** |
| 10 | OTA / live updates | 8 | 4 | **5** |
| 11 | Component gallery (D11) | 5 | **5** | 3 |
| 12 | Testing | 4 | **4** | 3 |
| 13 | Code sharing with the Deno server | 4 | **5** | 4 |
| 14 | Team velocity / ecosystem | 5 | 4 | 4 |
| 15 | Store review risk | 2 | 4 | **5** |
| 16 | Deep links, QR, share, haptics | 2 | 5 | 5 |
| | **Weighted score (of 5)** | 100 | **4.07** | **3.67** |

**Recommendation: Option A, Svelte 5 + SvelteKit 3 (SPA) + Capacitor 9 + own native plugins.** Rationale:

1. **V2-1 makes the map the referee, and the product owner wants one renderer.** Under B that means either two map stacks (native and GL JS) or a webview map inside a native app. Elimination shading, layer visibility per role, unit-exact radii, the answer-explanation visuals (04 DS16) and offline packs are the riskiest client code. A writes them once.
2. **The web is a first-class product.** Pre-game authoring (borders, curation review queues, category definitions) is the most complex UI and is desktop-web-first. B makes it the weak platform, or forces a second UI.
3. **Native-only work is native in both options.** Background location, push plumbing, passkeys, Apple/Google sign-in, Live Activities, widgets and the offline courier are Swift/Kotlin either way. B's real advantage is navigation chrome and gesture feel. §1.4 closes most of that gap where users notice it most (the iOS tab bar, Android predictive back, system menus and pickers).
4. **Temporal and shared code.** A runs native Temporal on the server, on all evergreen browsers and in up-to-date WebViews, with one conditional polyfill. B runs a polyfill on every phone, on an engine whose `Intl` support is narrower.
5. **One gallery, one test pyramid, one OTA artifact.** The live-update bundle *is* the web release (same hash). Every UI fix, string fix and client-side rules fix reaches web, iOS and Android together, without store review (§1.5).

**What would flip the decision:** if spike S1 (map performance in the WebView) fails on our minimum devices *and* the product owner relaxes "one renderer", B's advantages in native feel and map performance would dominate. Do the spikes before screen work starts (§1.6).

**Why SvelteKit, not plain Svelte + a router:** typed file-system routing, preloading, `$app/navigation`, error boundaries, and one project for web and shells (`adapter-static`, `ssr = false`, fallback `index.html`). SvelteKit server features are not used; the backend is separate. SvelteKit 3.x is stable (3.6 current).

### 1.4 Native shell navigation (V2-14)

Goal: what feels best per platform, without breaking the single-webview architecture (one GL context, one app state, one router).

**Option A (chosen):**

| Element | iOS | Android | Web |
|---|---|---|---|
| Root tabs and in-game tabs (03 "game shell") | **Native `UITabBar`** (Liquid Glass on iOS 26+) overlaid on the single `WKWebView`. Owned by our `NavChrome` plugin and driven by the router: `nav.setTabs`, `nav.select`, badges, and switching the tab set when entering or leaving a game. Tab taps go to the router; re-tapping the active tab scrolls to top or pops to the root. | Web-rendered Material 3 `NavigationBar` (indistinguishable from native at this fidelity), edge-to-edge, with insets from Capacitor 9's native `insetsHandling` via `env(safe-area-inset-*)`. | Bottom tabs on narrow viewports; sidebar rail on ≥ 840 px. |
| Top bars, large titles | Web-rendered by `@jetlag/ui` (iOS look): large title collapsing into an inline title on scroll, blurred material, back chevron with the previous title. | Web-rendered Material 3 top app bar (small / medium / large, collapse on scroll). | Web look. |
| Stack push/pop | Web transitions (View Transitions API, `transform`/`opacity` only) with an **interactive edge-swipe-back** gesture component. | Web transitions. **Predictive back:** the shell registers an `OnBackAnimationCallback` and forwards `progress`/`swipeEdge`/commit/cancel to the router, which scrubs a web-rendered preview animation. Plain back (3-button navigation) maps to router back. | Browser history. |
| Content sheets (map status sheet, answer sheet, outbox) | Web-rendered sheets with detents, since they overlay the GL map and hold rich content. | Same, with Material bottom-sheet look. | Same. |
| System UI | **Native**: `UIAlertController`, action sheets, `UIMenu` for overflow and context menus, share sheet, `UIDatePicker` for game-day scheduling, permission explainers before OS prompts. | **Native**: Material dialogs via the bridge where the web version feels off, share sheet, date/time pickers. | Web components. |
| Haptics | Native via bridge (selection, impact, notification). | Native. | Vibration API where it exists. |

Why not a native navigation stack (Hotwire-Native-style webview per screen): every screen would need its own webview, map context and app state, or complex view hand-offs, and memory on low-end Android would suffer. The native tab bar is the one native container that is cheap (one webview, no state duplication) and very visible on iOS.

Risks and gating spike **S5** (below): Liquid Glass blur over web content must look right, safe areas and keyboard must not jump when the native tab bar hides (e.g. in full-screen camera), and tab switching must feel instant (< 1 frame of chrome lag).

`04_design_system.md` §3.5 specifies the navigation components so they render either the web chrome or a native-chrome placeholder; this table tells it which applies per platform.

**If option B were chosen:** Expo Router **native tabs** (`UITabBarController` / Material bottom navigation), **native stack** with large titles and `formSheet` detents for sheets, predictive back through react-native-screens, native header search and menus. Web would use Expo Router web with a responsive sidebar layout.

### 1.5 OTA / live updates

Both options can update the JavaScript layer without a new binary. They differ in tooling maturity and in how much of the app sits in that layer.

**Store policy limits (both options)**

- **Apple:** App Review Guideline **2.5.2** forbids downloading code "which introduces or changes features or functionality of the app". The Developer Program License Agreement **§3.3.1(B)** (formerly §3.3.2) carves out interpreted code (JavaScript in WebKit or a JS engine) **as long as** it does not change the app's primary purpose, does not create a storefront for other code, and does not bypass signing, sandbox or other OS security. Guideline **4.7** covers third-party HTML5 mini apps and games inside an app. It doesn't apply to updating our own app, but it confirms Apple's line: no new native API exposure without review (4.7.2). Practical rules for us: no update may add features that need new permissions or entitlements, change the app's purpose, or sneak in content the reviewed binary wasn't approved for. Bug fixes, UI changes, strings and rules fixes are fine.
- **Google Play:** the Device and Network Abuse policy forbids self-updating outside Play and downloading executable code (dex, JAR, .so) from elsewhere, **except** code running in a VM or interpreter with indirect access to Android APIs, such as JavaScript in a WebView or a JS engine. Both options fall under the exception.
- Both stores: no OTA changes to declared data collection (Play data safety, App Privacy labels), permissions or purpose strings without a binary.

**Tooling compared**

| | **[B] EAS Update** (expo-updates) | **[A] Capawesome Live Update** | **[A] Capgo** | **[A] Ionic Appflow / `@capacitor/live-updates`** |
|---|---|---|---|---|
| Status (Dec 2026) | Mature; `expo-updates` 58.x. | Plugin 9.1 (Capacitor 9), OSS. Capawesome Cloud managed, or self-hosted bundles. | Plugin 9.1.x, OSS, managed cloud or self-hosted backend. | Appflow: no new sales since Feb 2025, **shuts down 2027-12-31**. Plugin 0.6 tied to Appflow (self-hosting was Enterprise-only). **Excluded.** |
| Compatibility model | `runtimeVersion` policies: `appVersion`, `nativeVersion`, or **`fingerprint`** (hash of everything native, so a native change gets a new runtime automatically). | We declare `requiresNative` ranges per bundle (bridge semver + min build) and filter in our manifest endpoint. The plugin pins bundles to the native version that downloaded them and resets on binary update. | Per-channel version rules plus `min_native` metadata. Same idea. | — |
| Channels / staged rollout | Channels → branches, gradual rollout %, channel surfing. | Channels (Cloud) or our manifest (self-host): channel + rollout % by device-id hash. | Channels, device overrides, rollout %. | — |
| Rollback | Republish a previous update, roll back to the embedded bundle, automatic rollback on launch crash. | `ready()` must be called within `readyTimeout`, otherwise the plugin rolls back to the built-in bundle (spike S6: not the last good one). On `ready()` returning `rollback: true`, the app immediately stages the last good bundle and reloads, and adds the failed bundle to its own bad-bundle list, sent to the manifest as `exclude` (the plugin's blocklist only applies to Capawesome Cloud). Server-side rollback by moving the channel pointer. | Same pattern (`notifyAppReady`). | — |
| Integrity | Code signing (certificate in the binary). | Code signing (key pair; bundle signature verified on device). | End-to-end encryption and signing. | — |
| Self-hosting | Yes. The **Expo Updates protocol** is open, and a custom server works with `expo-updates`. | Yes: bundles on our storage. Cloud can hold metadata only, or we use the plugin APIs (`downloadBundle`, `setNextBundle`, `reload`, `ready`) with our own manifest. | Yes: the backend is open source and self-hostable. | — |
| Cost | Free 1k MAU. Starter $19/mo + usage (3k MAU). Production $199/mo (50k MAU). ~$0.005/MAU overage. | Self-hosted: plugin free. Our cost is bucket storage only (Railway Buckets egress is free). Cloud plans optional. | Cloud from ~$12/mo, or self-host. | — |
| What can change without a binary | All JS/TS (screens, logic, i18n catalogs, assets imported by JS). **Not**: native modules, config-plugin changes (incl. new native targets or Info.plist entries), widgets/Live Activity UI, permission strings. | **The whole UI and all client logic**: every screen, navigation behaviour in the web layer, map rendering and styles, i18n catalogs, content files, client rules engine, CSS. **Not**: bridge plugins (Swift/Kotlin), the native tab bar's *capabilities* (tab items are data, so labels/icons/order change via OTA), Live Activity/widget UI, permission/purpose strings, entitlements. | Same as Capawesome. | — |

**Decision [A]: Capawesome Live Update plugin, self-hosted.**

- **Artifacts.** CI builds the SvelteKit bundle once per release. The *same* files deploy to the Railway Website (web) and, zipped and signed (RSA-2048, RSASSA-PKCS1-v1_5 over SHA-256 of the zip, which is what the plugin verifies natively per spike S6; private key in CI secrets, PEM public key in the shell), to the `app-bundles` bucket.
- **Manifest.** `GET /v1/app/bundle?platform=ios&native=2026.12.3&bridge=3.2&channel=production&device=<hash>` returns `{bundleId, url (presigned), sha256, signature, requiresNative, minServerApi, rolloutPercent}` or `204`. Our API owns channels (`production`, `beta`, `internal`), staged rollout and pinning. No third-party service is in the path, so this works EU-only.
- **Apply policy.** Download in the background and apply on the next cold start. Apply immediately only when the user is not inside a started game. **Never swap a bundle during an active run screen.** The bundle calls `LiveUpdate.ready()` after the boot self-check (bridge hello, store open, server reachable or offline-OK). Otherwise the plugin rolls back after 10 s.
- **Native compatibility.** `BRIDGE_VERSION {major, minor}` is compiled into the shell and the bundle. The manifest only offers bundles whose `requiresNative` range matches. A bundle that needs a newer bridge tells the user to update from the store. A major mismatch on boot (e.g. after a manual rollback) refuses to run and shows "Update the app". Each native release bumps `nativeBuild`, and CI stores a fingerprint of `apps/ios` + `apps/android` + plugin versions (Expo-style) to catch forgotten bumps.
- **Fallback:** Capgo self-hosted, or Capawesome Cloud, if running our own manifest becomes a burden.

**If option B were chosen:** EAS Update with `runtimeVersion: { policy: "fingerprint" }`, channels `production`/`preview`, code signing, gradual rollouts. EU residency: EAS is US-hosted, so if that's unacceptable, self-host a server implementing the Expo Updates protocol on Railway.

### 1.6 Spike gates (first 2–3 weeks, before committing UI work)

| Spike | Pass criteria | If it fails |
|---|---|---|
| **S1 Map perf in WebView** | Large-game fixture (8.5k stations, 3 elimination polygons with holes, admin boundaries, 12 live markers updating every 2 s) at ≥ 50 fps pan/zoom on a Pixel 6a and iPhone 12 in the Capacitor 9 shell. GL context survives background/resume. | Ask the product owner to relax "one renderer" for the in-game map on mobile (native MapLibre under a transparent webview via `MapSurface`), or raise the minimum device bar. Re-score §1.3 if relaxed. |
| **S2 Offline packs in shell** | A 500 MB PMTiles pack plus FlatGeobuf layers downloaded in the background (resumable), verified, and served to GL JS by a native scheme handler with HTTP Range support. ≥ 30 fps while offline. Same pack on the web via OPFS. | Fall back to a native-readRange bridge protocol (slower), or split packs per zoom range. |
| **S3 Passkeys + Apple/Google sign-in** | Register and sign in on iOS 18+ and Android 8+ (minSdk 26) with the shared RP ID; the same passkey works on the web. | WebAuthn directly in WKWebView (associated domain) and Android WebView (AndroidX WebKit flag). |
| **S4 Background location 8 h soak (When In Use only)** | *When In Use* authorization only, `CLBackgroundActivitySession` + run Live Activity on iOS 18 and 27, a while-in-use foreground service on Android. Phone in pocket, screen off, 8 h, including other apps in the foreground and low-power mode. Upload gaps < 60 s while moving. Battery < 30%/8 h on iPhone 13 / Pixel 7. **System termination** (memory pressure, simulated with a jetsam test) → background relaunch, session recreated within the few seconds Core Location allows, gap < 2 min. **Force-quit** → server gap detection and the "tap to resume" push arrive within 6 min. A developer-forum report says iOS 27 background deliveries stop after a few minutes in some setups (unverified), so test both OS versions explicitly. | Add the `CLLocationManager` + `allowsBackgroundLocationUpdates` path (still *When In Use*). Then reconsider an optional *Always* upgrade (§8.1 trade-offs), or license Transistorsoft. |
| **S5 Native tab bar over WebView (iOS)** | No layout jump on show/hide or keyboard. Correct Liquid Glass over web content. Tab switch with no visible chrome lag. Safe areas correct in landscape and on iPad. | Use the web-rendered tab bar on iOS too (`@jetlag/ui` supports both). |
| **S6 Live update round trip** | Signed bundle from the `app-bundles` bucket via our manifest. Apply on cold start. Forced boot failure → auto-rollback within 10 s. Incompatible bundle never offered. | Capgo self-hosted. |
| **S7 Temporal + MF2 runtime** | The rules engine and the compiled MF2 messages (incl. `:jl:duration`, `:jl:distance`, `:jl:datetime`, plural selection, markup) run on iOS 18 WKWebView (Temporal polyfill; `Intl.DurationFormat` present from Safari 16.4), current iOS, Android WebView and Deno. Pass means: rules output identical on every runtime; messages that use no locale data identical; compiled output equal to the reference runtime inside each engine. Locale-formatted text (dates, times, durations, units) uses each platform's own Intl data and may differ between platforms; that is accepted (product owner, after spike S7: e.g. German narrow durations are `1h 5min` on iOS and `1 Min.` on Deno). Golden tests compare our compiled functions against the reference `messageformat` 4.x runtime given the same function registry. Polyfill loaded only when needed. i18n runtime ≤ 5 KB gzip, catalogs tree-shaken per route. | Always load the polyfill in shells. If the compiler slips, ship the `messageformat` runtime with precompiled data models (≈ +15–20 KB gzip, measure). |

### 1.7 Bridge design (`@jetlag/bridge`)

One TypeScript package defines the entire native surface. Each capability is a Capacitor plugin in Swift and Kotlin. A **web implementation** of the same interface uses browser APIs or no-ops, so screens never branch on platform; they check `bridge.capabilities`.

**Versioning**

- `BRIDGE_VERSION = {major, minor}` is compiled into both the native shell and the web bundle.
- At boot the bundle calls `bridge.hello()` → `{bridgeVersion, nativeBuild, platform, osVersion, locale, capabilities: string[]}`.
- **Major** mismatch: the bundle refuses to run and shows "Update the app", and the live-update manifest never offers such a bundle (§1.5). **Minor**: additive. Feature-detect with `capabilities.includes("liveActivity.v1")`.
- Payloads are JSON, validated with the same Zod schemas on the TS side. Swift `Codable` and Kotlin `@Serializable` types are generated from a JSON-Schema export of those schemas. **Times cross the bridge as ISO 8601 / RFC 9557 strings** (V2-4), parsed natively with `ISO8601FormatStyle` / `java.time.Instant`. **No user-visible strings cross the bridge**: native code renders text from its generated String Catalog / `strings.xml` keys (§15.4), and payloads carry message keys and arguments.

**Surface (v1)**

```ts
interface JetlagBridge {
  hello(): Promise<BridgeHello>;

  secureStore: {                                        // Keychain (AfterFirstUnlockThisDeviceOnly) / Keystore-backed
    get(key: SecureKey): Promise<string | null>;
    set(key: SecureKey, value: string): Promise<void>;
    delete(key: SecureKey): Promise<void>;
  };
  store: {                                              // durable local DB for outbox, cursors, cached views (§4.6)
    exec(sql: string, params: SqlValue[]): Promise<SqlResult>;   // SQLite in app data; web impl uses IndexedDB/OPFS
    tx(ops: SqlOp[]): Promise<SqlResult[]>;
  };
  auth: {
    passkeyCreate(optionsJSON: PublicKeyCredentialCreationOptionsJSON): Promise<RegistrationResponseJSON>;
    passkeyGet(optionsJSON: PublicKeyCredentialRequestOptionsJSON, mode: "modal" | "autofill"): Promise<AuthenticationResponseJSON>;
    signInWithApple(nonceHash: string): Promise<{ idToken: string; authorizationCode: string; fullName?: NameParts; email?: string }>;
    signInWithGoogle(nonce: string): Promise<{ idToken: string }>;
  };

  location: {                                           // §8
    permissionStatus(): Promise<LocationPermission>;
    requestPermission(level: "whenInUse"): Promise<LocationPermission>;   // no "always" (§8.1)
    startSession(cfg: LocationSessionConfig): Promise<void>;     // must be called while foregrounded; gameId, uploadUrl, uploadToken, profile, until: Instant string
    updateSession(patch: Partial<LocationSessionConfig>): Promise<void>;
    stopSession(): Promise<void>;
    getStatus(): Promise<LocationSessionStatus>;                  // lastFixAt, lastUploadAt (Instant strings), queued, battery
    addListener(e: "fix", cb: (f: Fix) => void): Handle;          // foreground rendering only
  };

  courier: {                                            // §4.6: deliver deadline-critical intents even if the webview is suspended
    enqueue(req: CourierRequest): Promise<void>;        // method, path, headers incl. Idempotency-Key, body, notAfter
    status(ids: string[]): Promise<CourierStatus[]>;    // queued | sent | delivered(receivedAt) | failed(problemCode)
    addListener(e: "delivered" | "failed", cb): Handle;
  };

  push: {
    register(): Promise<{ provider: "apns" | "fcm"; token: string; environment: "sandbox" | "production" }>;
    permissionStatus(): Promise<NotifPermission>;       // includes timeSensitive on iOS
    scheduleLocal(n: LocalNotification[]): Promise<void>; // id, fireAt (Instant string), messageKey, args, category, threadId
    cancelLocal(ids: string[]): Promise<void>;
    addListener(e: "tap" | "received" | "tokenRefresh", cb): Handle;
  };
  liveActivity: {                                       // iOS (18+ minimum); Android: ongoing notification equivalent. The run activity is v1 (§8.1)
    start(a: GameActivityState): Promise<{ activityId: string; pushToken?: string }>;
    update(activityId: string, a: GameActivityState): Promise<void>;
    end(activityId: string): Promise<void>;
  };
  widget: { setSnapshot(s: WidgetSnapshot): Promise<void> };

  media: {                                              // §3.4
    capturePhoto(opts: { lens: "default"; maxEdge: number; quality: number }): Promise<MediaFile>;   // metadata stripped, re-encoded
    captureVideo(opts: { maxDuration: string /* ISO duration */; maxEdge: number }): Promise<MediaFile>;
    recordAudio(opts: { maxDuration: string /* ISO duration, PT5M */ }): Promise<AudioRecording>;  // AAC-LC mono, metadata-free; needs NSMicrophoneUsageDescription / RECORD_AUDIO, asked on first use; start/lock/cancel events stream level meter values to the web layer
    pickFromLibrary(opts): Promise<MediaFile[]>;
    upload(file: MediaFile, plan: MultipartPlan): Promise<void>;  // background URLSession / WorkManager, resumable parts
    uploadStatus(mediaId: string): Promise<UploadStatus>;
  };

  packs: {                                              // offline map packs (§4.6.6)
    download(p: PackManifest): Promise<void>;           // resumable Range downloads, sha256 verify, background
    status(mapVersionId: string): Promise<PackStatus>;
    remove(mapVersionId: string): Promise<void>;
    baseUrl(mapVersionId: string): Promise<string>;     // iOS: jetlag-pack://localhost/{id}/ (own scheme, CORS); Android: https://localhost/_packs/{id}/; both with Range support
    storage(): Promise<{ used: number; free: number }>;
  };

  nav: {                                                // §1.4
    setTabs(t: NativeTab[]): void;                      // id, messageKey, sfSymbol/icon id, badge
    select(id: string): void;
    setTabBarHidden(hidden: boolean): void;
    addListener(e: "tabSelect" | "tabReselect" | "backProgress" | "backCommit" | "backCancel", cb): Handle;
  };
  ui: {
    alert(o: NativeAlert): Promise<string | null>;      // message keys + args
    actionSheet(o): Promise<number | null>;
    menu(o): Promise<string | null>;
    pickDateTime(o: { value: string /* RFC 9557 */; zone: string }): Promise<string | null>;
    openSettings(kind: "app" | "notifications" | "location"): void;
  };
  haptics: { impact(style): void; notify(kind: "success" | "warning" | "error"): void; selection(): void };
  share: { share(p: { url?: string; textKey?: string; args?: object }): Promise<{ completed: boolean }> };
  qr: { scan(): Promise<{ text: string } | null> };
  app: {
    addListener(e: "urlOpen" | "stateChange" | "memoryWarning" | "networkChange", cb): Handle;
    keepAwake(on: boolean): void;
  };
  liveUpdate: { current(): Promise<BundleInfo>; ready(): Promise<void> };
  diagnostics: {                                        // §9.4: native crash/exit reports are uploaded by native code itself
    lastSessionEnd(): Promise<{ kind: "clean" | "crash" | "anr" | "killedBySystem" | "userForceQuit" | "unknown"; at?: string }>;
    webViewCrashes(): Promise<number>;                  // WebContent / render-process terminations since boot (shell reloads the page)
  };
}
```

Rules for the bridge:

- **No game logic in native code**, except where native must act without JS: the location session (uploads, obeys server-provided `profile` and `until`), the courier (delivers already-built requests), local notifications scheduled ahead of time, pack downloads, and Live Activity rendering (`Text(timerInterval:)` counts down without updates).
- Native code holds a **location upload token** and a **courier token**. Both are separate from session tokens, scoped to specific routes for that user and game, and expire at the end of the game day.
- No generic eval/exec/HTTP passthrough methods. The courier only accepts paths on an allow-list (`/v1/games/{id}/intents`, `/v1/media/{id}/complete`). Native crash uploads use their own fixed route (`/v1/telemetry/errors`), not the courier.
- Bridge calls are traced: the web side creates an OTel span and passes `traceparent` into native calls that do network I/O.

### 1.8 Web-specific notes

- **Hosting:** a Railway Website (§10.2), static with SPA fallback. Hashed assets are immutable, and HTML is revalidated with an ETag per release.
- **PWA:** manifest plus a small hand-rolled service worker. It caches the app shell for offline start, handles Web Push and notification clicks, and drains the outbox with **Background Sync** where supported (Chromium). iOS Web Push needs a Home Screen web app (16.4+). Onboarding pushes iOS web users towards the native app; the PWA is a fallback.
- **Storage:** `navigator.storage.persist()` is requested when the user joins a game or downloads an offline pack. `StorageUsageMeter` (04) shows quota.
- **Location:** `watchPosition` only while visible. When hidden, the server marks the user's location "stale since …" (§8).
- **Wake Lock** on deadline-critical screens.
- **Temporal:** `if (!("Temporal" in globalThis)) await import("temporal-polyfill/global")` runs before app boot (§2.6.6).

---
## 2. Backend

### 2.1 Language/runtime: TypeScript on Deno

- **Shared code.** `@jetlag/rules` (pure TS, no I/O) is the authority on the server and drives optimistic UI and previews on clients: "can I afford this curse?", "which questions are still askable and at what cost?", "time left on this curse", score previews. `@jetlag/geo` (the geo engine, §2.5) is shared the same way for seekers' public elimination. The compiled i18n messages (§15) run on both too. One implementation, one test suite.
- **Deno specifically:**
  - Built-in OpenTelemetry (`OTEL_DENO=true`). Railway injects the OTLP settings when tracing is enabled (§9).
  - **Temporal is stable and on by default since Deno 2.7** (V8 14.5). The server never needs a polyfill.
  - Native TS, `deno test`, `deno fmt`, `deno lint`, `deno compile` (single binary in a slim image).
  - Permission sandboxing (`--allow-net=…`, `--allow-read=/data`, no `--allow-run` in the api process).
  - `node:sqlite`, `node:http2` (APNs), npm compatibility for oRPC, Zod, jose, SimpleWebAuthn, the AWS S3 client, `messageformat` (build and tests) and `source-map` (stack resolution, §9.4).
- **Escape hatch:** only `Deno.serve`, `Deno.upgradeWebSocket` and the permission flags are Deno-specific, wrapped in `server/platform/`. Moving to Node 24 LTS is a few days' work. Node 24 has Temporal only behind a flag, so the polyfill would come back on the server.
- **Alternatives rejected:** Go, Rust and Elixir lose the shared rules, geo and i18n code. Bun is fine technically but less mature in observability.

### 2.2 Framework

- **HTTP:** `Deno.serve` with a thin router: oRPC's `OpenAPIHandler` for `/v1/*` plus raw handlers (`/v1/ws`, `/healthz`, `/readyz`, `/admin/*`). `Deno.serve` compresses responses (gzip/brotli) when the client accepts it, which matters for catch-up and view payloads (§4.6.7).
- **Validation:** Zod 4 schemas from `@jetlag/api`, including Temporal codecs (§2.6.2).
- **DB access:** Kysely over `node:sqlite` via a small dialect adapter. Migrations are plain SQL. Hot paths (event append, stream append, location batch insert) use prepared statements.

### 2.3 Process design

```mermaid
flowchart LR
  subgraph Clients
    W[Web app]
    I[iOS shell]
    A[Android shell]
    NL[Native location service]
    NC[Native courier]
  end
  subgraph Api["api service (single Deno process, Railway volume /data)"]
    GW[HTTP / oRPC + Policy]
    WS[WebSocket gateway]
    REG[Actor registry]
    GA1[GameActor g1]
    GA2[GameActor g2]
    GEO[Geo engine<br/>per map version]
    LOC[Location ingest]
    PUSH[Push + email dispatcher<br/>renders from catalogs]
    JOBS[Job queue]
    DB[(SQLite main.db)]
    EPH[(SQLite ephemeral.db)]
  end
  MW[media-worker service]
  MP[map-pipeline service]
  BK[(Railway Buckets)]
  W & I & A -->|HTTPS intents/reads| GW
  W & I & A <-->|WSS streams| WS
  NL -->|HTTPS batches| LOC
  NC -->|HTTPS intents| GW
  GW --> REG --> GA1 & GA2
  WS --> REG
  LOC --> GA1
  GA1 & GA2 --> GEO
  GA1 & GA2 --> DB
  LOC --> EPH
  GA1 & GA2 --> PUSH
  JOBS -- private network --> MW & MP
  MW & MP --> BK
  PUSH --> APNs & FCM & WebPush & Email
```

**GameActor (one per active game).** "Active" means started and not archived. Lobby rooms get a lightweight actor for member and config changes.

- **Mailbox:** an async FIFO queue processing exactly one message at a time. This gives **single-writer semantics** per game without locks. Messages: `Intent`, `ClockTick`, `LocationBatch`, `GeoResult`, `Subscribe/Unsubscribe`, `Shutdown`.
- **State:** `GameState`, the authoritative fold of events, including secrets (deck order, hands, RNG state, hider station, Gilded Inquiry target, Trickster usage).
- **Processing an intent:**
  1. **Auth context:** `{viewer: {userId, teamId, roleInRun}, intent, requestId, receivedAt: Instant}`. The policy layer has already checked membership (§4.5). `receivedAt` is the server receipt time used for every deadline judgement (R9). A courier-delivered intent gets the courier request's receipt time.
  2. **Idempotency:** look up `(gameId, userId, requestId)` in an in-memory LRU, then `intent_results`. On a hit, return the stored result.
  3. **Decide:** `rules.decide(state, intent, ctx) -> Result<Event[], RuleError>` (pure). `ctx` provides `now` (§2.6.4), `rng` (seeded) and **geo facts** from the geo engine (§2.5) for anything location-dependent.
  4. **Persist:** in **one SQLite transaction**, append to `game_events`, append the projected events to `game_stream_events` for each viewer class, record `intent_results`, and write a snapshot every 200 events.
  5. **Apply:** `state = rules.evolve(state, events)`, the same fold used on replay.
  6. **Fan out:** push projected events to subscribed sockets and enqueue push notifications (§7).
  7. **Reschedule:** `rules.nextDeadlines(state)` returns sorted `[{at: Instant, kind, ref}]`, and the scheduler arms one timer for the earliest (§2.6.5). Fired ticks become events (`question.overdue`, `curse.expired`, `hiding_period.ended`, `move.window_ended`, `game_day.ended`, `time_trap.increment`, `sniper.window_ended`, reminder events at T−2 min/T−30 s/T+0/every 2 min per V2-13). **Events record the scheduled `at`, not wall-clock time.**
- **Geo work** that might take more than a few ms (tentacles over large categories, landmass) runs in a worker pool. The actor sends a request and receives `GeoResult` as a mailbox message, so the event loop is never blocked. Answer *proposals* (§2.5.4) arrive this way.
- **RNG and auditability (D4).** At game start the server picks a 256-bit seed and emits `game.started{seedCommitment: sha256(seed)}`. Shuffles and draws use a ChaCha20 PRNG with per-run streams (`hkdf(seed, "run:"+runId)`). `game.ended{seed}` reveals it, and a CLI can replay and verify every draw.
- **Boot/recovery:** load all non-archived games (latest snapshot + replay), load geo indexes for their pinned map versions, recompute deadlines, then fire overdue ticks in order with their scheduled `at`. Target < 5 s for hundreds of games. This is the dominant part of the deploy gap (§10.4).
- **Outage grace.** `ephemeral.db` gets a heartbeat row (`at` Instant) every 5 s. On boot the downtime window is `[lastHeartbeat, bootAt]`. Every **player-obligation** deadline inside that window (answer deadlines, Sniper, Long Shot guess, hangman replies; exact list owned by 01) is extended by the window length via `clock.outage_grace{window: Duration}`. Physical-world timers (Right Turn, Jammed Door) are not extended. Deploy outages (§10.4) are covered automatically.
- **Snapshots:** JSON `GameState` with `schemaVersion`. A snapshot with an old version is discarded and the state rebuilt by replay. Events are upcast, never rewritten.
- **Rules changes mid-game:** each game records `rulesVersion`, `geoEngineVersion` and `contentVersion` at start. Patch versions apply to running games, guarded by golden-replay tests (§11). Majors are bundled side by side if ever needed.

**Non-game work in the api process:** auth, accounts, maps, rooms (plain handlers with SQLite transactions), and a SQLite-backed job queue (`jobs`, `run_at` Instant, lease). Jobs: email, purges, push retries, and dispatching media and map-pipeline work to the worker services over Railway private networking (§10).

### 2.4 Capacity and vertical limits

Back-of-envelope, assuming 6 players per game, active play, locations every 5 s while moving:

| Load | Per game | 1,000 concurrent games | 10,000 |
|---|---|---|---|
| Location uplinks | 1.2/s | 1.2k/s | 12k/s |
| Location downlink frames (authorized viewers, ≤ 1 Hz per viewer) | ~6/s | 6k/s | 60k/s |
| Game events | ~0.05/s | 50/s | 500/s |
| Geo computations (answers, conditions, end-game checks) | ~0.02/s | 20/s | 200/s |
| SQLite writes (batched every 2 s) | — | ~1 tx/s locations + 50 tx/s events | ~1 + 500 tx/s |
| Memory: actors | ~200 KB–2 MB | ~1 GB | ~10 GB |
| Memory: geo indexes (per active map version, shared) | 20–300 MB per map | depends on distinct maps (est. 50 × 60 MB = 3 GB) | est. 10 GB |

**Railway ceiling:** a Pro service replica can use up to **24 vCPU / 24 GB RAM**, and a volume-backed service is limited to **one replica**. That's enough for the 1k column with headroom and tight for the 10k column, mostly because of memory for geo indexes. Realistic demand for this niche, multi-day game is far below 1k concurrent games. **Don't shard for v1.** Watch event-loop lag (p99 < 20 ms), WS send-queue depth, RSS and geo cache size.

**Sharding sketch (if ever needed):** games are independent. Run N `api-gN` services (each with its own volume and `games.db`) plus a small global service for users, auth, maps and rooms. Routing goes `gameId → shard`. WS and location upload URLs are already server-provided. Design rules kept now: no cross-game transactions, `game_*` tables keyed by `game_id`, all game access through the registry, server-provided URLs.

### 2.5 Server geo engine (V2-1)

The pinned player-map version is the referee. Because the server knows the hider anchor's location (R4), it **computes** answers for radar, thermometer, matching, measuring and tentacle questions and evaluates location-based casting costs and constraints. Photo questions stay human. `01_game_model.md` §4–§5, §8 owns *which* answers and conditions are computed. This section owns *how*.

#### 2.5.1 Data and indexes

Loaded per **map version** (immutable, content-addressed) from the same artifacts the clients use (§3.5, 02), into a read-only `MapIndex` shared by every game pinned to that version (ref-counted, LRU-evicted when no active game uses it, reloaded on demand):

| Layer (from 02 artifacts) | Index | Used by |
|---|---|---|
| Curated stations (hiding-eligible) with parent/child structure | KDBush + geokdbush (nearest-k), id map | Zone, station-name length, Long Shot, Time Trap placement, U-Turn |
| POIs per category, as **one "icon point" per POI** (the rules measure from the map icon) | One KDBush per category | Matching/measuring/tentacle for parks, zoos, aquariums, museums, theaters, hospitals, libraries, consulates, golf courses, mountains, airports, amusement parks; Curious Explorer, Planespotter, Post Office conditions |
| Admin divisions per level (polygons) | Flatbush over polygon bboxes + prepared point-in-polygon | Matching admin levels 1–4 |
| Lines: international and admin borders, coastline (per the rules' definition, built by 02), high-speed rail lines, transit lines and shapes, named streets/paths | Flatbush over segment bboxes, polyline store | Measuring (border, coastline, HSR, rail station), matching street/path, tentacle metro lines, Grass-Toucher (75 m from a named street), Time Trap pass-through |
| Water bodies (named, excluding pools) | Flatbush + polygons | Measuring body of water; Water Weight (300 m), Seabird (1 km) conditions |
| Landmasses (polygons, built by 02) | Point-in-polygon | Matching landmass |
| Elevation (DEM tiles for the map bbox, if 02 ships them) | Raster lookup | Measuring sea level, deterministic from the map instead of the phone's barometer |
| GTFS-derived stop patterns, served-by and departures per stop per weekday (§16) | Maps | Transit Line question, U-Turn "served by another transit within S0.5/M0.5/L1 h", end-game "off transit" heuristic |

Memory budget: ≤ 300 MB per large-country map version (Switzerland/Japan-class), typically 20–80 MB. Indexes are built at map publish time into a compact binary (`geo-index.bin`, flat typed arrays) so loading is a fast read, not a rebuild.

#### 2.5.2 Exactness

- **Distances are geodesic on WGS84** (Karney's algorithm, `geographiclib-geodesic`) for every *decision*. Planar or haversine math is used only for bbox pre-filters, with a safety margin.
- **Paired unit values (D8, V2-2):** thresholds come from the catalog's exact value for the room's unit system (e.g. radar "½ mi" = 804.672 m, "1 km" = 1000 m). Nothing is converted from the other system.
- **Nearest feature** (matching, tentacle): nearest by geodesic distance to the icon point (or to the polyline/polygon for line and area layers, as defined per category in 01/02). Ties within 0.5 m are broken by stable feature id, and the tie is reported in the explanation.
- **Map borders and exclusions:** features outside the map border don't exist (rules: "operate as if they do not exist"). The engine never sees them because the artifacts are clipped. A category with no features yields the rules' **null answer**.
- **GPS uncertainty:** each fix has a horizontal accuracy `acc`. If the decision margin is smaller than the combined uncertainty (e.g. |d_hider − d_seeker| < acc_h + acc_s for measuring, or |d − r| < acc for radar), the result is marked **`borderline`**: the computed answer is still proposed, but the explanation says so and 01's borderline rule applies (01 open question). Fixes older than `FIX_MAX_AGE` (`PT60S`) or with `acc` > `FIX_MAX_ACCURACY` (50 m) are not usable and make the input **stale** (constants owned by 02 §4.2.1, used by 01 §8.6). The hider may then assert an answer, which is flagged to everyone (V2-1).

#### 2.5.3 Determinism and versioning

- The engine is a pure function `compute(query, mapIndex, inputs) → {answer, explanation, margin, flags}`. Its inputs are the fixes used (`{subjectId, at: Instant, lat, lng, acc}`), the question parameters and the map version. Floating-point operations run in a fixed order, and no time, randomness or locale enters it.
- `geoEngineVersion` (semver) is stored with every result. **The event stores the inputs and the result.** Replays read the stored result and never recompute, so engine upgrades can't change history. An audit CLI can recompute with any engine version and report differences.
- The same `@jetlag/geo` code runs on seeker clients for elimination drawing, but only with public inputs (answers, seeker pins, map data). Golden tests ensure server and client agree on shared primitives.

#### 2.5.4 How answers are proposed, sent and logged

```mermaid
sequenceDiagram
  participant S as Seeker client
  participant A as GameActor
  participant G as Geo engine
  participant H as Hider client
  S->>A: intent question.ask {questionId, params, origin fix}
  A->>A: decide → question.asked (deadline on game clock)
  A->>G: compute(query, map vN, hider anchor fix, seeker fix)
  G-->>A: GeoResult {answer, explanation, margin, flags}
  A->>A: event question.answer_proposed (hider team only)
  A-->>H: projected proposal + explanation geometry refs
  H->>A: intent answer.send {proposalId, accept: true} | {override, reason: trickster|stale_location}
  A->>A: decide → question.answered {answer, source, provenance}
  A-->>S: projected answer (+ provenance: computed, map vN / asserted-stale flag)
```

- **Proposal timing:** computed as soon as the question is asked, using the hider anchor's latest fresh fix. If the hider moves before sending (allowed outside the end game), the hider client can request a recompute. Radar is about "your location at the time of answering", so **the answer is recomputed at send time** from the freshest fix, and the hider sees the final value before confirming.
- **Overrides:** only (a) under an active Trickster allowance, or (b) when the input is stale or missing. (a) is recorded in a hider-team-only event; seekers see the answer with the same provenance badge as a computed one (04 DS16). (b) is shown to everyone as "asserted: location stale".
- **Logging:** `question.answer_proposed` and `question.answered` both carry `{mapVersionId, geoEngineVersion, inputs (fix ids/at), result, margin, flags}`. Visibility rules redact inputs for seekers (they never see the hider fix). The run-end reveal opens the full record.
- **Conditions** (casting costs, next-question constraints, end-game detection, Time Trap pass-through) use the same engine via `ctx.geo` in `decide`. Their results are logged in the produced event, and the hider sees the reason when a curse can't be cast ("seekers are 7.2 km away; needs ≥ 10 km").
- **Performance targets** (large map, p99, single core): radar/measuring/matching ≤ 10 ms, tentacle ≤ 50 ms, landmass/admin ≤ 20 ms, condition checks ≤ 5 ms. Benchmarked in CI on fixtures (§11.7).

### 2.6 Time model (V2-4)

The model in `01_game_model.md` §0.5 (which types mean what) is implemented here end to end.

#### 2.6.1 Types in TypeScript

| Concept | Type | Notes |
|---|---|---|
| A moment | `Temporal.Instant` | Events, fixes, deadlines, receipts. |
| A length | `Temporal.Duration` (exact units only: h, min, s, ms) | Never years/months/weeks/days. `PT24H`, not `P1D`. |
| A scheduled local time | `Temporal.ZonedDateTime` in the room's IANA zone | Game days, hard-out. |
| A time of day | `Temporal.PlainTime` | Quiet hours (03). |
| A zone | `TimeZoneId` (branded string, validated IANA id) | `Room.timeZone`. |

`@jetlag/time` (a small package) holds the shared helpers: `scale(d, factor)` (01 §0.5), `clampNonNegative`, `formatCountdown(d)` (via Intl and message keys), `serverNow()` (client, §2.6.5), the codecs below, and `toTimerDelay(d)`. That last one is the **only** place a Duration becomes a number (milliseconds for `setTimeout`), and the number never escapes it.

#### 2.6.2 Wire format and Zod codecs

All API, realtime, bridge, job and log fields use strings:

| Type | Canonical string | Zod (in `@jetlag/time`) |
|---|---|---|
| Instant | `2026-12-22T18:11:00.123Z`: UTC `Z`, **always exactly 3 fractional digits** | `zInstant = z.codec(z.iso.datetime({ offset: false, precision: 3 }), z.instanceof(Temporal.Instant), { decode: Temporal.Instant.from, encode: (i) => i.toString({ fractionalSecondDigits: 3 }) })` |
| Duration | `PT5M`, `PT2H10M`, `PT0.5S`; balanced to hours | `zDuration`: `z.iso.duration()` plus a refinement rejecting Y/M/W/D, decode `Temporal.Duration.from`, encode `d.round({ largestUnit: "hour" }).toString()` |
| ZonedDateTime | `2026-12-23T09:00:00+01:00[Europe/Zurich]` (RFC 9557) | `zZoned`: regex for offset + bracketed zone, decode `Temporal.ZonedDateTime.from(s, { offset: "reject" })` (mismatched offset → 422 `time.offset_mismatch`) |
| PlainTime | `22:00` / `22:00:00` | `zPlainTime` |
| TimeZoneId | `Europe/Zurich` | `zTimeZone`: refine via `Temporal.ZonedDateTime.from("1970-01-01T00:00[" + id + "]")` |

- Lint/CI: a schema walker fails the build if any API, realtime or bridge schema contains a `z.number()` whose key matches time-ish names (`*At`, `*Ms`, `*Time`, `ts`, `t`, `duration*`) or a raw `z.date()`. ESLint `no-restricted-globals`/`no-restricted-syntax` forbid `Date`, `Date.now`, `new Date`, `.getTime()` in `packages/*`, `apps/*` and `server/*`. Exceptions are a short allow-list of adapter files: third-party libraries that take `Date`, and the MapLibre animation frame clock.
- OpenAPI documents these as `type: string, format: date-time` (Instant), `format: duration`, and a custom `x-format: rfc9557` for zoned values.

#### 2.6.3 Storage in SQLite

- Instants are `TEXT` in the canonical form, with a `CHECK (at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z')`. Fixed width and UTC mean **lexicographic order equals time order**, so indexes, range queries (`WHERE run_at <= ?`) and `ORDER BY` work without conversion.
- Durations are `TEXT` (ISO). Arithmetic happens in TS, never in SQL.
- ZonedDateTimes are `TEXT` (RFC 9557) **plus** a derived `*_instant TEXT` column, recomputed on write and on every boot (tz-database updates), for scheduling queries.
- No `INTEGER` epoch columns anywhere. Litestream, backups and exports carry the same strings.
- Retention and purge jobs compute cutoffs in TS (`now.subtract({ hours: 72 })`) and bind them as canonical strings.

#### 2.6.4 Server clock

- The `Clock` interface (`now(): Temporal.Instant`) is injected everywhere. Production uses `Temporal.Now.instant()` on Railway hosts (NTP-disciplined). Tests and `--clock=sim` (staging/E2E only, never production) use a controllable clock.
- Guarding against wall-clock jumps: the clock keeps a monotonic anchor (`performance.now()` at boot plus the boot Instant). If the wall clock deviates from the monotonic estimate by > 2 s, it logs, emits a metric, and uses the monotonic estimate for timer arming until they converge. Event times always come from `Clock.now()`, and deadlines are always computed from events.

#### 2.6.5 Timer scheduling

- `rules.nextDeadlines(state)` returns Instants. The scheduler keeps one armed timer per actor: `delay = toTimerDelay(now.until(next))`, clamped to `[0, 6 h]`. Long waits (a game day starting tomorrow) re-arm every 6 h. That avoids `setTimeout`'s 24.8-day limit and absorbs clock corrections.
- When a timer fires, the actor re-reads `now`. If the deadline hasn't arrived yet (early fire), it re-arms. Otherwise it enqueues `ClockTick{at: scheduledAt}`. Lateness (`firedAt − scheduledAt`) is a metric (§9).
- Pauses, rest periods and Move windows are intervals in the event log. All three clocks (wall/game/hider, 01 §3) are folds over events. Projected deadlines are recomputed after every event.

#### 2.6.6 Client clock and countdowns

- **Offset sync:** every WS `ping` carries `serverNow` (Instant string). The client records `t0`/`t1` from a monotonic source and estimates `offset: Temporal.Duration = serverNow − (t0 + rtt/2)`. It keeps the sample with the lowest RTT out of the last 8 and re-syncs every 20 s and on reconnect. The offset is persisted, so an offline cold start still has an estimate. In that case the UI marks clocks "unverified" (04 `SyncStatusIndicator`).
- `serverNow()` = anchor Instant + monotonic elapsed (from `performance.now()`), re-anchored on each sync. Changing the device clock or time zone doesn't affect countdowns.
- Countdowns render `deadline.since(serverNow())` and display in the **room's time zone** for wall times (V2-4, 03). Local notifications are scheduled for `deadline − offset` converted to device time on the native side.
- **Native code** gets Instants as strings and the offset as an ISO duration (`-PT0.84S`), and uses `ISO8601FormatStyle` / `java.time` (`Duration.parse`). Live Activities use `Text(timerInterval:)` with the corrected end date.

#### 2.6.7 Runtime support and polyfill strategy

| Runtime | Temporal | Strategy |
|---|---|---|
| Deno 2.7+ (server, tools, tests) | Native, stable | None. |
| Chrome / Edge 144+, Samsung Internet 31+ | Native | None. |
| Firefox 139+ | Native | None. |
| Safari 27.3+ (macOS, iOS, iPadOS; released 2026-12-14) | Native | None. |
| Android System WebView (Chromium 144+, auto-updated via Play) | Native | None; the polyfill loads if an OEM WebView is older. |
| iOS WKWebView on iOS 18.0–27.2 (our minimum is iOS 18, §8.1; Capacitor 9's is 16) | **Missing** | `temporal-polyfill` (1.0.x, ~20 KB min+gz), loaded **conditionally before app boot**. |
| Older browsers | Missing | Same conditional polyfill. |
| [B] Hermes (React Native) | Not confirmed | Polyfill always, plus `Intl` time-zone verification. |

Rules: one global `Temporal` per realm (the polyfill installs only if absent). Code never mixes polyfill objects with native ones because every boundary is a string. CI runs the rules, geo, time and i18n suites **twice**, with native Temporal and with the polyfill forced (`JETLAG_FORCE_TEMPORAL_POLYFILL=1`), and compares golden outputs. Bundle budget: the polyfill is a separate lazy chunk and doesn't count towards the main bundle on modern engines.

---

## 3. Data stores

### 3.1 SQLite vs PostgreSQL

| | SQLite (WAL) on a Railway volume + Litestream | PostgreSQL (Railway managed, HA available) |
|---|---|---|
| Fit with singleton single-writer | Perfect: in-process, µs latency, no pool. | Network hop. Railway Postgres HA exists but buys little for a single writer. |
| Ops | One volume plus Litestream to a bucket, and Railway volume backups. | Managed, with PITR on Railway. |
| Geo | In-memory geo engine (§2.5) on prebuilt artifacts. Heavy GIS stays in the pipeline. | PostGIS unused (R3). |
| Deploy behaviour on Railway | The service has a volume, so no overlap and a short outage per deploy (§10.4). | The api could be stateless with zero-downtime overlap, **but** single-writer actors would need cross-instance fencing during the overlap anyway, so the gain is small. |
| Risk | One volume is the source of truth. RPO ≈ 1 s (Litestream); RTO = restore (minutes). | Managed HA. |

**Recommendation: SQLite** (unchanged). The deploy outage is the main cost. §10.4 handles it on the client side, and the brief accepts brief downtime if clients handle it well.

- `main.db`: accounts, maps, rooms, games, events, streams, media index, unlock, audit. WAL, `synchronous=NORMAL`, `busy_timeout=5000`, `foreign_keys=ON`, STRICT tables.
- `ephemeral.db`: location samples, push/email outboxes, rate-limit counters, heartbeat.
- **Backups (three layers):**
  1. **Litestream 0.5.x** continuous replication of both files to the `backups` bucket (separate credentials; WAL retention 14 days, daily snapshots). RPO ≈ 1 s.
  2. **Railway volume backups** on the `api` volume: daily (kept 6 days), weekly (27 days), monthly (89 days), incremental copy-on-write. Fast whole-volume restore inside Railway.
  3. **Nightly copy**, made by a separate cron service that restores `main.db` from the Litestream replica (a volume mounts on one service only, and this also tests the replica every night), checks a state hash, then encrypts it with age and pushes it to an **off-Railway EU object store** (second-provider EU bucket, provider to be picked; everything else stays on Railway Buckets) and kept 30 days, for a provider-level failure.
- **Restore drill:** monthly CI job restores the Litestream replica into an ephemeral environment, opens it, runs invariant checks, replays 10 random games and compares with snapshots.
- **RPO** ≈ 1 s. **RTO** ≈ 10–20 min (restore into a new volume or service, redeploy, smoke test).

### 3.2 Migrations

- `server/migrations/NNNN_description.sql`, forward-only, applied **at process start** inside a transaction with `PRAGMA user_version`. Not in Railway's pre-deploy step, because volumes aren't mounted during pre-deploy. The server refuses to start if the DB is ahead of the code.
- Destructive changes use expand/contract over two deploys. Long data migrations run as background jobs after start, so they don't lengthen the deploy gap.
- CI runs migrations against a weekly-refreshed anonymized production snapshot to catch slow ones.

### 3.3 Schema outline

All IDs are ULID-like `TEXT` with type prefixes in the API (`usr_…`, `gam_…`). **All timestamps are canonical Instant strings** (`*_at TEXT`); durations are ISO strings; scheduled local times are RFC 9557 strings plus a derived instant (§2.6.3).

**Identity and auth**

| Table | Key columns |
|---|---|
| `users` | id, display_name, avatar_media_id?, locale (BCP 47), default_units (map authoring only, V2-2), created_at, verified_at?, deleted_at? |
| `user_contacts` | id, user_id, kind (`email`; `phone` reserved for later, V2-7), value_normalized, verified_at, is_primary, UNIQUE(kind,value_normalized) |
| `passkeys` | id (credential id b64url), user_id, public_key, sign_count, transports, aaguid, backup_eligible, backup_state, name, created_at, last_used_at |
| `oauth_identities` | id, user_id, provider (`apple`\|`google`), subject, email_at_link?, email_verified, is_private_relay, UNIQUE(provider,subject) |
| `sessions` | id, user_id, device_id, refresh_hash, refresh_family, created_at, last_used_at, expires_at, revoked_at?, ip_prefix, user_agent_summary |
| `devices` | id, user_id, platform, native_build, bridge_version, bundle_id, locale, push_provider, push_token, push_env, web_push_endpoint/keys, time_sensitive_enabled, last_seen_at |
| `verification_challenges` | id, purpose (`signup`\|`signin`\|`add_contact`\|`recovery`), channel (`email`), contact_normalized, code_hash, link_token_hash, requester_device_id, expires_at, attempts, consumed_at? |
| `security_audit` | id, at, user_id?, kind, ip_prefix, details_json (no secrets) |

**Unlock** (§6)

| Table | Key columns |
|---|---|
| `products` | id (`base`, `exp1`) |
| `editions` | id (slug), product_id, language, print_run_label, isbn?, cover_media_ref, line_rules_json (message keys per component), active, min_active_entries |
| `unlock_bank` | id, edition_id, component, page, line, word_index, answer_hmac, alt_answer_hmacs_json, normalization_profile, profile_version, pepper_kid, source_row_hash, import_id, active, retired_reason? |
| `unlock_imports` | id, edition_id, imported_by, at, rows_added, rows_changed, rows_retired, report_json |
| `unlock_issued` | id, user_id, bank_id, issued_at, expires_at, answered_at?, result? |
| `unlock_attempts` | id, user_id, issued_id, at, ok, ip_prefix |
| `entitlements` | user_id, product_id, source (`challenge`\|`admin`\|`promo`), granted_at, revoked_at?, PK(user_id,product_id) |

**Maps**

| Table | Key columns |
|---|---|
| `player_maps` | id, owner_user_id, title, visibility (`private`\|`unlisted`), recommended_size, created_at |
| `player_map_versions` | id, map_id, version, definition_json (borders, exclusions, transit selection, curation overrides, category definitions), status (`draft`\|`building`\|`ready`\|`failed`), artifact_manifest_json (keys, sizes, sha256, pack manifest), geo_index_key, source_snapshot_json (OSM extract date, feed ids + versions + licences), built_at |

**Rooms and games**

| Table | Key columns |
|---|---|
| `rooms` | id, owner_user_id, map_version_id, time_zone, settings_json (size, units, rotations, expansion on, deck customization, schedule as RFC 9557 strings), status (`lobby`\|`started`\|`archived`), created_at |
| `room_members` | room_id, user_id, team_id?, role, joined_at, left_at? |
| `teams` | id, room_id, name, color, order_hint |
| `invites` | id, room_id, token_hash, created_by, expires_at, max_uses, uses, revoked_at? |
| `games` | id (= room id), rules_version, geo_engine_version, content_version, seed_commitment, seed (encrypted until end), status, started_at, ended_at, last_snapshot_seq |
| `game_events` | game_id, seq, type, schema_version, at, received_at?, actor_user_id?, request_id?, payload_json, PK(game_id,seq) |
| `game_snapshots` | game_id, seq, schema_version, state_json (zstd blob) |
| `game_stream_events` | game_id, viewer_class, seq, source_seq, type, payload_json, PK(game_id,viewer_class,seq) |
| `intent_results` | game_id, user_id, request_id, result_json, received_at, PK(game_id,user_id,request_id) |
| `schedule_index` | game_id, kind, at_instant (derived from ZonedDateTime), source_zoned |

**Location** (ephemeral.db)

| Table | Key columns |
|---|---|
| `location_samples` | game_id, user_id, captured_at, received_at, lat, lng, acc_m, speed, heading, alt, alt_acc, source (`fg`\|`bg`\|`sig`) |
| `location_latest` | game_id, user_id → last sample (also in memory) |

**Media**

| Table | Key columns |
|---|---|
| `media_objects` | id, owner_user_id, game_id?, purpose, status (`pending`\|`uploading`\|`uploaded`\|`processing`\|`ready`\|`rejected`\|`deleted`), declared_sha256, mime, bytes, width, height, duration (ISO), bucket_key, multipart_upload_id?, part_size, derived_keys_json, committed_at (intent receipt), created_at, delete_after |

**Ops**

| Table | Key columns |
|---|---|
| `jobs` | id, kind, payload, run_at, attempts, lease_until, last_error |
| `push_outbox` | id, device_id, message_key, args_json, locale, collapse_key, not_after, status, attempts |
| `email_outbox` | id, to_contact_id, template_key, args_json, locale, status, attempts |
| `bundle_channels` | channel, platform, bundle_id, requires_native, rollout_percent, updated_at |
| `admin_users`, `admin_audit` | — |

**Chat lives in the game event log** (`feed.message`, `feed.reaction`, `feed.edited`, `feed.deleted`): one ordering, one visibility mechanism, one resume protocol. User-written chat text is data, not app strings, so V2-6 doesn't apply to it.

### 3.4 Media storage and processing

**Buckets (Railway Buckets, region `ams`, private; all reads through presigned URLs):**

| Bucket | Content | Lifecycle (bucket TTL rules) | Credentials |
|---|---|---|---|
| `media` | `quarantine/` (raw uploads), `media/` (processed derivatives) | `quarantine/` 2 days; `media/` deleted by our purge job per `delete_after` (TTL as backstop: 120 days) | api: read-write; media-worker: read-write |
| `maps` | `pm/{mapVersionId}/{sha}.*`, `basemap/{yyyymm}/…`, `packs/…`, `sources/…` | `sources/` 1 year | map-pipeline: read-write; api: **read-only** (signing) |
| `app-bundles` | signed live-update zips | keep last 20 per channel (job) | CI: write; api: read-only |
| `backups` | Litestream replicas | Litestream retention | api (Litestream): write; nobody else |
| `symbols` | JS source maps per bundle, iOS dSYMs, Android R8 mappings and native symbols per build (§9.4) | 180 days for JS maps; native symbols kept for every build still in the stores | CI: write; media-worker: read-only (JS maps); admins: read via `tools/symbolicate` |

Railway Buckets don't support public buckets, so **every read is a presigned GET** (SigV4, ≤ 7 days). Bucket egress is free; only service egress is billed. CORS rules (now configurable, Dec 2026) allow `PUT`/`GET` from the app origins for direct uploads and downloads.

**Upload flow (commit-then-upload, deadline-safe, resumable)**

1. The client captures media. The native capture plugin **re-encodes and strips all metadata** (EXIF, GPS, XMP, maker notes, QuickTime location atoms). Web: canvas/OffscreenCanvas re-encode for images, WebCodecs for video where available, otherwise the raw file (the server strips it either way). Voice messages: native `AVAudioRecorder` / `MediaRecorder` (Android) record AAC-LC mono. On the web, `MediaRecorder` gives Opus/WebM (Chromium, Firefox) or AAC/MP4 (Safari), and the server normalises it. The client computes `sha256` and makes a **320 px thumbnail** as a separate tiny object.
2. `POST /v1/media {purpose, gameId, mime, bytes, sha256, thumbSha256}` → `{mediaId, thumb: presigned PUT, upload: {kind: "single", url} | {kind: "multipart", uploadId, partSize: 8 MiB, parts: [{n, url}], expiresAt}}`. Single PUT for ≤ 8 MiB, S3 multipart above.
3. **For answers and casting costs the game intent goes immediately** with `mediaId` (e.g. `answer.send{questionId, mediaId}`). The server records it as submitted **at receipt** and binds it to the declared hash. Seekers see "Answer received, photo uploading…". A slow uplink can't make the hider miss a 10-minute deadline, and the hash commitment stops a later photo swap. If the intent itself can't reach the server (offline), the deadline risk is shown loudly (§4.6.8).
4. The thumbnail uploads first, so seekers get a preview within seconds even on poor links. Then the main object.
5. **Resume:** the client persists `{mediaId, uploadId, completedParts[]}` in its store. After a network loss or app restart it calls `GET /v1/media/{id}/upload` (the server runs `ListParts` and re-signs missing part URLs) and continues. Native uploads use background `URLSession` upload tasks (iOS) and WorkManager (Android) per part, so they continue while the app is suspended. Presigned URLs expire after 6 h and are re-signed on demand.
6. `POST /v1/media/{id}/complete {parts: [{n, etag}]}` → the server completes the multipart upload and enqueues processing. (It is in the courier allow-list.)
7. The **media-worker service** (separate container, no volume, no access to game state, bucket credentials only):
   - verifies the hash and sniffs the content type;
   - images: libvips decode, auto-rotate, AVIF + JPEG at 2048/1024/320 px, **no metadata**;
   - video: ffmpeg → H.264/AAC MP4 ≤ 1080p, `-map_metadata -1 -map_chapters -1`, poster frame;
   - audio (voice messages): ffmpeg → AAC-LC mono 48 kbps in M4A (plays everywhere, including iOS WKWebView), `-map_metadata -1`, loudness normalised (EBU R128), ≤ 5 min; plus a small waveform peaks JSON (~100 values) for `VoiceMessage`;
   - rejects files over limits; deletes the quarantine original; calls back to the api over private networking → `media.ready` event.
8. Why not tus: tus would route every byte through the singleton api, which would cost service egress, add load, and **break uploads during each deploy outage**. Direct-to-bucket multipart keeps uploading while the api restarts.
9. Moderation: no automated scanning in v1 (private groups). Report action plus admin takedown (open question on DSA, unchanged).

**Retention:** game media `delete_after = ended_at + PT720H` (30 days; room setting 7–90 days). Avatars are deleted on change or account deletion. Lobby chat media: 30 days after the room is archived.

### 3.5 Map data storage and pipeline (interface with `02_maps.md`)

- **Basemap:** Protomaps basemap PMTiles (OSM-derived), refreshed monthly into `maps/basemap/{yyyymm}/`. Per map version, the pipeline cuts a **regional extract** (`pmtiles extract` to the map bbox + margin, z0–15) that serves both online viewing and the offline pack.
- **Per-map-version artifacts** (built at publish, immutable, content-addressed `maps/pm/{mapVersionId}/{sha}.ext`): the map bundle JSON (stations, routes, POIs per category with icon points, category definitions), overlay PMTiles (admin levels, borders, coastline, water, lines), FlatGeobuf per layer for exact geometry, `geo-index.bin` for the server geo engine (§2.5.1), GTFS-derived transit tables (§16), DEM tiles if used, a pack manifest (files, sizes, sha256), and an attribution file (OSM + per-feed licences).
- **Serving:** the API returns a **map access manifest** for a map version: presigned GET URLs for each artifact, signed with an expiry **rounded to the next UTC midnight + 1 day**. Every member of a room gets the same URLs that day, so browser and HTTP caches are effective. GL JS's PMTiles protocol uses HTTP Range on those URLs. Range GETs on presigned S3 URLs are standard; spike S2 confirms it against Tigris. Small hot assets (style JSON, sprites, glyphs) ship **inside the app bundle**, which also makes them available offline.
- **Pipeline runner:** the `map-pipeline` Railway service (§10.2): osmium, GDAL/ogr2ogr, tippecanoe, DuckDB-spatial, pmtiles CLI, gtfs tools, Deno. Up to 24 vCPU / 24 GB and 100 GB of ephemeral disk per job, which covers medium maps and most countries. Jobs arrive from the api over private networking. Inputs: Geofabrik extracts and GTFS feeds from the Transitous catalog (§16). The pipeline writes artifacts to `maps` and reports back.
- **Server geo engine:** loads `geo-index.bin` and the transit tables for active map versions (§2.5).

---
## 4. API design

### 4.1 Approach: contract-first oRPC with generated OpenAPI

- `packages/api` holds the **contract**: every route defined with `oc.route({ method, path, summary, tags }).input(zod).output(zod).errors({...}).meta({ policy })`.
- The server implements the contract. oRPC enforces at compile time that every route is implemented with the exact types.
- The client uses `createORPCClient<Contract>` with an OpenAPI-link fetch transport, wrapped by `@jetlag/client`'s outbox for mutations (§4.6). **No codegen step.**
- `@orpc/openapi` generates **OpenAPI 3.1** at build time, published at `/v1/openapi.json` with a Scalar docs UI at `/docs` (admin-only in production, public in staging). The spec is committed and diffed with `oasdiff`, and CI fails on breaking changes inside `/v1`.
- Why not tRPC: less resource-oriented, OpenAPI is a bolt-on. Why not OpenAPI-first with codegen: a second type source, while the Zod schemas are needed by rules, realtime and bridge anyway.

### 4.2 Resource layout (v1 sketch)

```
POST   /v1/auth/email/start                 POST /v1/auth/email/verify   GET /v1/auth/email/link/{token}
POST   /v1/auth/passkey/options             POST /v1/auth/passkey/verify (register | authenticate)
POST   /v1/auth/apple                       POST /v1/auth/google         POST /v1/auth/refresh   POST /v1/auth/logout
GET    /v1/me                               PATCH /v1/me        DELETE /v1/me  (account deletion)
GET    /v1/me/export                        GET /v1/me/devices  DELETE /v1/me/devices/{deviceId}
PUT    /v1/me/devices/{deviceId}/push       (register/refresh push token, locale)
GET    /v1/me/entitlements
GET    /v1/unlock/editions                  POST /v1/unlock/challenges    POST /v1/unlock/challenges/{id}/answer
GET    /v1/maps?cursor=&limit=              POST /v1/maps     GET/PATCH /v1/maps/{mapId}
POST   /v1/maps/{mapId}/versions            POST /v1/maps/{mapId}/versions/{v}/publish
GET    /v1/map-versions/{id}/access         (presigned artifact + offline pack manifest, §3.5)
GET    /v1/rooms?cursor=                    POST /v1/rooms    GET/PATCH /v1/rooms/{roomId}
POST   /v1/rooms/{roomId}/invites           DELETE /v1/rooms/{roomId}/invites/{inviteId}
GET    /v1/invites/{token}                  POST /v1/invites/{token}/accept
PUT    /v1/rooms/{roomId}/members/{userId}  DELETE ...
POST   /v1/rooms/{roomId}/start
GET    /v1/games/{gameId}/view              (viewer-scoped snapshot + stream cursor)
GET    /v1/games/{gameId}/streams/{stream}?from=&limit=   (compressed catch-up, §4.6.7)
GET    /v1/games/{gameId}/feed?before=&limit=
POST   /v1/games/{gameId}/intents           (all game actions; body = discriminated union)
POST   /v1/games/{gameId}/locations         (batch uplink; location-token or session auth)
POST   /v1/media                            GET /v1/media/{id}/upload   POST /v1/media/{id}/complete   GET /v1/media/{id}
GET    /v1/app/bundle                       (live-update manifest, §1.5)
POST   /v1/telemetry                        (client counters, §9.1)    POST /v1/telemetry/errors   (JS errors, native crashes, §9.4)
GET    /v1/server/status                    (public: version, min client versions, maintenance/deploy notices)
/admin/* (admin API; unlock imports, entitlements, deploy readiness; §6, §10.4)
```

**Game actions are one endpoint carrying a typed intent union.** Intents are already a discriminated union in `@jetlag/rules`, and one endpoint keeps idempotency, ordering, the outbox and auditing uniform. OpenAPI documents the union with `oneOf` + `discriminator`.

Intents use HTTP, not the WebSocket: idempotency keys, standard retries, and they work from the outbox and the native courier. The response is `{requestId, accepted: true, receivedAt, streamSeq}`, where `streamSeq` is the seq at which the effects appear in the caller's stream. The client keeps the pending overlay until that seq arrives (§4.6.3).

### 4.3 Conventions

- **Errors:** RFC 9457 `application/problem+json`, **codes and parameters only** (V2-6):
  ```json
  { "type": "https://<domain>/problems/rule-violation", "status": 409,
    "code": "curse.blocking_curse_active", "params": { "activeCurseId": "crs_…" },
    "instance": "/v1/games/gam_…/intents", "traceId": "4bf92f…", "requestId": "…",
    "errors": [{ "pointer": "/cost/discard/0", "code": "card.not_in_hand", "params": {} }] }
  ```
  `code` is a stable string from a central enum in `@jetlag/api/problems`. Clients render `error.<code>` from the catalog with `params`. `title` and `detail` are **omitted** from responses. The developer-facing problem `type` docs are generated from `messages/en/errors.dev.json` into the OpenAPI docs. Every code must have a user-facing message (CI check, §15).
- **Pagination:** cursor-based, `?cursor=&limit=` (default 50, max 200) → `{ items, nextCursor }`.
- **Idempotency:** every non-GET carries `Idempotency-Key: <uuidv7>` (400 if missing). Results are stored for 24 h (non-game) or permanently in `intent_results` (game intents). The same key with a different body gets 422 `idempotency.key_reused`.
- **Versioning:** `/v1` changes only for breaking changes. Clients send `X-Client: ios/2026.12.3 (bundle 2026.12.20-3; bridge 3.2; os 27.3; locale de-CH)`. `/v1/server/status` and the WS `welcome` publish `minSupported` per platform. Older clients get `426` `client.too_old` and a blocking update screen.
- **Time (V2-4):** Instants, Durations and ZonedDateTimes as canonical strings (§2.6.2). **No epoch numbers anywhere.**
- **Units:** the API carries SI values for computation *and* the selected unit-set token per D8 (e.g. `{distanceToken: "radar.1mi_2km", unitSet: "imperial"}`), so the exact rules value set survives without conversion.
- **Locale:** `Accept-Language` is used only for server-rendered text (email, push), and the user's stored `locale` wins. API payloads are locale-free.
- **Caching:** `ETag` on GET resources. Map artifacts are immutable.
- **CORS:** allow-list `https://app.<domain>`, `capacitor://localhost` (iOS), `https://localhost` (Android). Credentials only for the web origin (refresh cookie).

### 4.4 Realtime protocol (WebSocket)

Endpoint: `wss://api.<domain>/v1/ws` (Railway edge: WebSockets over HTTP/1.1, exempt from duration and idle limits). Messages are JSON, one per frame, from a typed union in `@jetlag/api/realtime`.

```mermaid
sequenceDiagram
  participant C as Client
  participant S as Server
  C->>S: WS upgrade (no token in URL)
  C->>S: {t:"hello", id:1, proto:2, client:"ios/2026.12.3", token:"<access>"}
  S-->>C: {t:"welcome", id:1, sessionId, serverNow:"2026-12-22T18:11:00.123Z", minClient, heartbeat:"PT20S"}
  C->>S: {t:"sub", id:2, game:"gam_1", from:{stream:"team:tm_3", seq:4182}}
  S-->>C: {t:"subOk", id:2, stream:"team:tm_3", head:4190}
  S-->>C: {t:"evs", s:"team:tm_3", from:4183, items:[...]}
  Note over C,S: Catch-up batch. More than 200 events: fetch over HTTP instead.
  loop every 20s
    S-->>C: {t:"ping", serverNow}
    C->>S: {t:"pong"}
  end
  C->>S: {t:"loc", game:"gam_1", fixes:[...]}
  S-->>C: {t:"locs", game:"gam_1", items:[...]}
  S-->>C: {t:"drain", expectedDowntime:"PT45S", reconnectAfter:"PT2S"} (deploy, §10.4)
```

- **Auth:** the first frame must be `hello` with an access token within 5 s, otherwise close `4401`. Tokens never go in URLs. `{t:"reauth"}` → the client refreshes over HTTP and sends `{t:"auth", token}`. Session revocation closes sockets (`4403`).
- **Subscribe:** `sub {game, from?}`. The server resolves the **viewer class** (§4.5); the client can't choose it. On a role change (new run) the server sends `{t:"rebind", stream, seq:0, view}`.
- **Viewer classes and dense sequences:** one projected stream per viewer class (`team:{teamId}`, `spectator` reserved) with its own dense seq, plus `user:{userId}` for user-private items. **Seekers never see gaps or timing that reveals hidden hider activity.**
- **Resume:** the client persists `(stream, seq)` after applying each event. On reconnect it sends `from`. Up to 200 events are replayed over WS as one `evs` batch frame. Beyond that the server answers `{t:"catchup", url}` and the client fetches `GET /v1/games/{id}/streams/{s}?from=` (brotli-compressed; bounded at 5,000, else `resync` via `/view`). Clients de-duplicate by `(stream, seq)`.
- **Event frames:** `{t:"ev", s, seq, at, type, data}` with the **projected** payload.
- **Locations:** not in the event stream. `locs` frames are latest-wins per subject, coalesced to ≤ 1 Hz per viewer (≤ 1/15 s in low-bandwidth mode, §4.6.7), and dropped rather than queued under backpressure.
- **Backpressure:** bounded send queue per socket (2 MB / 2,000 frames). Overflow → close `4008`, and the client resumes.
- **Heartbeats:** ping every 20 s carries `serverNow` for clock sync (§2.6.6). Two missed pings → reconnect, with backoff and jitter (0.5 s → 30 s cap), immediately on network change.
- **Presence:** `{t:"state", fg}` decides push vs in-app (§7). Hider presence is never exposed to seekers.
- **Protocol version:** `proto` 2 (Temporal strings and batch frames); the server supports N and N−1.
- **Compression:** no `permessage-deflate` (Deno doesn't negotiate it, and frames are small). Large payloads go over compressed HTTP instead.

**Location uplink format** (WS `loc` and the HTTP batch share the schema):

```ts
type Fix = { at: string /* Instant, device clock corrected by offset */; lat: number; lng: number; acc: number; /* metres */
             spd?: number; hdg?: number; alt?: number; altAcc?: number; src: "fg" | "bg" | "sig" };
type LocBatch = { game: string; batchSeq: number; fixes: Fix[] /* ≤ 120 */;
                  clockOffset?: string /* ISO duration */; battery?: { level: number; charging: boolean } };
```

Batches are gzip-compressed (`Content-Encoding: gzip`). Repeated Instant prefixes compress to roughly 20–30 bytes per fix. The server ignores `acc > 200 m` for game logic and treats fixes that fail `FIX_MAX_AGE`/`FIX_MAX_ACCURACY` (02 §4.2.1) as stale for computed answers and conditions (§2.5.2).

### 4.5 Central authN/authZ: one policy layer that can't be skipped

Three mechanisms, each enforced by types plus a test.

**1. Every route declares a policy (compile-time required).**

```ts
type Policy =
  | { kind: "public"; rateLimit: RateLimitKey }
  | { kind: "user"; verified: true; entitlement?: "base" | "exp1"; rateLimit?: RateLimitKey }
  | { kind: "unverifiedUser"; purpose: "verifyEmail" }          // only the verification routes (V2-7)
  | { kind: "room"; param: "roomId"; role: "member" | "owner"; entitlement?: ... }
  | { kind: "game"; param: "gameId"; as: "member" | "currentHider" | "currentSeeker" }
  | { kind: "admin"; scope: AdminScope }
  | { kind: "scopedToken"; token: "location" | "courier"; param: "gameId" };
```

`policyMiddleware` at the router root resolves the viewer and puts a typed context on the handler. `game` handlers receive a `GameHandle` restricted to `view()`, `feedPage()`, `streamPage()` and `submit(intent)`. A test enumerates every route and asserts a policy, and public routes must be on a CODEOWNERS-reviewed allow-list. **A user whose email isn't verified can only reach `unverifiedUser` routes** (V2-7).

**2. Game data is only reachable through viewer-scoped projections.**

- The actor module exports only `submit`, `view`, `subscribe`, `feedPage` and `streamPage`. Raw `GameState` isn't exported (`exports` map plus `no-restricted-imports` on `server/game/internal/*`).
- Visibility is declared next to each event type as an exhaustive mapped type, so it's a **compile error** to add an event without a rule:
  ```ts
  export const visibility: { [K in GameEvent["type"]]: VisibilityRule<Extract<GameEvent, { type: K }>> } = {
    "card.drawn":               { hiderTeam: "full", seekers: "none" },
    "question.answer_proposed": { hiderTeam: "full", seekers: "none" },
    "question.answered":        { hiderTeam: "full", seekers: (e) => pick(e, ["questionId", "answer", "provenancePublic"]) },
    "move.played":              { hiderTeam: "full", seekers: (e) => ({ originalStationId: e.originalStationId }) },
    "curse.cast":               { hiderTeam: "full", seekers: (e) => omit(e, ["gildedInquiryTarget"]) },
    ...
  };
  ```
  `provenancePublic` is identical for computed and Trickster-overridden answers (§2.5.4). Inputs (hider fixes) are never projected to seekers before run end.
- Read models are folds of **projected** events, so a field that was never projected can't leak.
- Location fan-out uses `locationVisibility(state, subject, viewerClass)` per D6 (seekers → everyone; hider → hider team unless Untethered Spirit or run end; nobody during pauses, rest periods and the Move window).
- Push and email text is rendered from **projected** events for the recipient's class (§7).

**3. Canary-leak tests (§11.3)** prove it end to end over HTTP, WS, catch-up pages, push, email and media URLs.

**Rate limiting** is part of the policy: per-IP and per-user token buckets (in memory, persisted in `ephemeral.db` for auth-sensitive keys).

### 4.6 Offline-first client architecture (V2-5)

The server stays the single authority (D4) and judges deadlines by **receipt time** (R9). Offline-first therefore means: keep everything readable, capture every intent durably, deliver it as soon as any path exists, show exactly what has and hasn't been delivered, and reconcile deterministically. No CRDTs, because there are no concurrent authorities to merge.

#### 4.6.1 Layers in `@jetlag/client`

```mermaid
flowchart TB
  UI[Screens / @jetlag/ui] --> VM[View models: confirmed state ⊕ pending overlay]
  VM --> ST[(Local store)]
  VM --> OB[Outbox]
  OB --> TX[Transport: HTTP + WS]
  OB -. deadline-critical .-> CR[Native courier]
  TX --> SY[Sync: stream cursors, catch-up, resync]
  SY --> ST
  CR -. delivered/failed .-> OB
```

#### 4.6.2 Local store

| Data | Where | Rebuildable? |
|---|---|---|
| Session refresh token | Keychain/Keystore (`bridge.secureStore`); web: HttpOnly cookie | No (re-login) |
| Outbox, upload state, stream cursors, clock offset | **Durable store**: native SQLite via `bridge.store` in shells; IndexedDB with `storage.persist()` on web | **No**, never evicted |
| Per game: last view snapshot + applied stream events (by seq), feed pages, deadlines | Same durable store (cache tables) | Yes, from server |
| Media thumbnails and recent media | Cache API (web) / app cache directory (shells), LRU ≤ 200 MB | Yes |
| Offline map packs | App data (shells) / OPFS (web), §4.6.6 | Yes, re-download |
| Catalogs, content and messages | Inside the app bundle | Yes |

On cold start the app renders from the store immediately, marked with sync state (`SyncStatusIndicator`), then connects and catches up.

#### 4.6.3 Outbox and action classes

Every mutation becomes an outbox record: `{requestId (uuidv7), gameId?, route, body, createdAt (Instant, client), basedOnSeq, class, notAfter?, status: queued|sending|delivered|rejected|expired, receivedAt?, problem?}`. Per game it is FIFO, sent one at a time (ordering matters for game logic), retried with backoff, and idempotent server-side. The three classes match the 03 §9 offline matrix (03 owns the per-action list; 01 §8.6 owns the rules side):

| Class | Behaviour offline | Examples |
|---|---|---|
| **Optimistic** | Applied immediately to the pending overlay as if accepted. Rolled back with a visible notice if rejected (rare). | Chat messages, reactions, read markers, hand re-ordering (client-only), personal map notes, notification settings |
| **Queued** | Recorded and shown as **"not yet delivered"** in place (the card shows the intent, greyed, with `DeliveryStatus`). **Not** applied to game state until the server confirms, because validity or effects depend on server state, RNG, location or receipt time. | Ask question, send answer (incl. photo), veto/randomize, keep picks from an offer already received, discard, place Time Trap, start curse cost, claim clear, pause/resume approvals, game-day confirmations, thermometer start/end, declare station, end-game declaration, found claims, hangman replies / Sniper photo / Long Shot guess (judged at receipt, so short windows usually lapse) |
| **Online-only** | Disabled with a reason while offline. | Cast curse (conditions need fresh positions at receipt), play Move / Duplicate / draw powerups and anything that draws (server RNG), Prophet / Empty Mind, host force-resume, host start game day, start game, server dice rolls (a recorded physical roll can queue), room creation, unlock, sign-in, map publish (per 01 §8.2/§8.6) |

The **pending overlay** is a pure function: `render = overlay(confirmedState, outbox.pending())`. It's recomputed after every server event or outbox change, so reconciliation is deterministic. The client never merges server state.

**Conflicts:** if a queued intent's preconditions fail at receipt (e.g. the seekers already asked another question, or the curse lock is now held), the server returns a problem code. The record becomes `rejected`, the UI shows the reason from the catalog in place, and it's **never auto-retried**. Intents whose effect depends on "now" carry `basedOnSeq`, so the server can add context (`stale_basis`) to the rejection.

**Expiry:** records with `notAfter` (e.g. a Long Shot guess window) become `expired` locally once `serverNow() > notAfter`, but are still sent: the server decides and the UI says so.

#### 4.6.4 Native courier (deadline-critical delivery)

When the app goes to the background or the webview is suspended, a queued deadline-critical intent (answers, curse costs with evidence, found claims) is handed to `bridge.courier.enqueue` **with the same `Idempotency-Key`**. Native code delivers it with background `URLSession` (iOS) / WorkManager with network constraints (Android) using the scoped courier token, and reports `delivered(receivedAt)` or `failed(problem)` back to the outbox on the next resume. Either path may deliver first; idempotency makes the duplicate harmless. On the web, the service worker's Background Sync (Chromium) does the same, and other browsers deliver on next open.

#### 4.6.5 Reconnect and resume

1. Transport up (network change event, WS backoff, or HTTP success).
2. Clock re-sync (§2.6.6).
3. WS `sub` with stored `(stream, seq)` per game → `evs` batch or HTTP catch-up (§4.4).
4. Outbox drain in FIFO order per game. Responses carry `receivedAt` and `streamSeq`.
5. Native courier status merged.
6. Pending uploads resumed (§3.4).
7. The UI shows a one-line summary ("3 actions delivered; your answer was received at 14:03:12, 1 min after the deadline") when something changed while offline.

#### 4.6.6 Offline map packs (v1, whole player map)

- **Pack contents** (per map version, from the pack manifest): the regional basemap PMTiles extract, overlay PMTiles, FlatGeobuf layers needed by client-side elimination, the map bundle JSON, GTFS-derived transit tables, DEM tiles if used, and attribution. Sprites, glyphs and styles are in the app bundle. Typical sizes: 30–150 MB for a city, 300–700 MB for a Switzerland-class country (02 owns exact numbers and zoom caps).
- **When:** offered in the lobby (03) and **strongly prompted before a game starts**. Readiness checks show pack status per player. Download starts on Wi-Fi automatically if the user allows it.
- **[A] Shells:** `bridge.packs.download` (background, resumable via HTTP Range on the presigned URLs, verified by sha256 per file, atomic swap on completion). Files are served to GL JS from `capacitor://localhost/_packs/{mapVersionId}/…` (iOS `WKURLSchemeHandler` path, Android `WebViewAssetLoader` path handler) **with Range support**. `MapSurface` points PMTiles and FlatGeobuf sources at that base URL when the pack is complete, otherwise at the network URLs, so the same renderer code path is used either way.
- **[A] Web:** files are stored in OPFS. A custom PMTiles `Source` reads with `File.slice()`, and FlatGeobuf is read the same way. `storage.persist()` is requested. Quota is checked before download.
- **[B] (if chosen):** MapLibre Native PMTiles/file sources on mobile plus the OPFS implementation on web, so two pack readers.
- **Updates:** packs are immutable per map version. A room pins one version, so a pack never changes mid-game. Old packs are deleted when no joined room references them (with a size meter, 04 `StorageUsageMeter`).

#### 4.6.7 Low-bandwidth protocol choices

- **Deltas by design:** the realtime stream is already events (deltas). Full views travel only on first load or resync, brotli-compressed.
- **Catch-up batching:** `evs` batch frames and compressed HTTP pages instead of thousands of single frames.
- **Location:** uplink batched every 5–10 s while moving and 60 s when stationary, gzipped. Downlink coalesced to ≤ 1 Hz. In **low-bandwidth mode** (automatic when RTT > 1.5 s or throughput < 50 kbit/s for 30 s, or by user toggle) it drops to one update per subject per 15 s, thumbnails only, no video autoplay, and media downloads deferred until tapped.
- **Media:** a thumbnail first (§3.4), re-encoded originals (AVIF/JPEG ~300–600 KB at 2048 px), multipart resume.
- **Small payloads:** projected events carry ids, not embedded objects. Catalog and content texts are in the bundle and referenced by id. Map data comes from the pack or immutable URLs.
- **No polling:** push is the wake-up when the socket is gone (§4.6.9).

#### 4.6.8 "Not yet delivered" UX hooks

`@jetlag/client` exposes observable state that 03/04 components bind to:

- `deliveryState(requestId)`: `queued | sending | courier | delivered(receivedAt) | rejected(code, params) | expired` (04 `DeliveryStatus`).
- `outbox.summary()`: counts by class and the oldest pending item (04 `OutboxSheet`, top-bar badge).
- `deadlineRisk(questionId)`: when a queued answer exists and `serverNow()` is within 2 min of (or past) its deadline, it returns `{deadline, remaining, delivered: false}`. The UI then escalates: inline red banner, haptic, and a **local notification** if the app is backgrounded ("Your answer has not reached the server yet").
- `syncState()`: `live | catching_up | offline(since) | server_unavailable(expectedBack?)`. The last state comes from `drain` frames and `/v1/server/status` (04 `ConnectionStatusBanner`).
- `uploadProgress(mediaId)` (04 `ResumableUploadProgress`) and `packState(mapVersionId)` (04 `OfflinePackProgress`).

#### 4.6.9 Push as wake-up

- Visible pushes (turn, question, curse, deadline) deep-link into the game. Opening the app syncs.
- For players whose socket is gone, the server additionally sends a **background/data push** (APNs `content-available`, FCM high-priority data) on important seeker-visible or hider-visible changes. The app uses its short background window to catch up the stream, refresh the Live Activity and reschedule local notifications. Platforms throttle these, so they are hints only, never required for correctness.
- After an offline period, the server pushes "Your queued answer was received at …" only if the user isn't foregrounded.

#### 4.6.10 Sync engines considered

Zero, PowerSync, LiveStore, Replicache and TanStack DB were considered and **not adopted**. They replicate tables or queries with row-level permissions. Our authority model is event-sourced **per-viewer projections with hidden information** (D6), and a generic engine would put the visibility guarantee into a permission DSL we don't control. Our stream protocol already provides ordered, resumable, deduplicated sync. TanStack DB could later serve as a client-side reactive query layer over our store without changing the protocol.

---

## 5. Auth (V2-7)

### 5.1 Requirements recap

One sign-in credential, one contact credential (verified email), a display name, an optional photo. v1 methods: **email + passkey** and **social (Apple, Google)**. **No SMS in v1** (cost). The email must be **verified before the account is usable**.

### 5.2 Library choice

Own auth module on vetted primitives:

- `@simplewebauthn/server` 14.x + `@simplewebauthn/browser` (web). On native, the bridge returns the same JSON shapes.
- `jose` for Apple/Google ID tokens (JWKS cache; `iss`/`aud`/`exp`/`nonce`).
- Email: an **EU transactional email provider**: Brevo (FR), product owner decision. DKIM/SPF/DMARC on our domain. Templates are rendered by the server from catalogs (§15.5).
- **Seam for SMS later:** a `VerificationChannel` interface (`send(contact, purpose, locale)`, `verify(challengeId, code)`) with an `EmailChannel` implementation. `user_contacts.kind` reserves `phone`, and the policy and verification tables are channel-agnostic. Adding phone later means a `TwilioVerifyChannel` (or similar), new routes, and the abuse controls from the first draft (Fraud Guard, geo permissions, spend breaker). No schema rewrite needed.

**Why not Better Auth:** its session and account model would sit beside ours (per-device sessions, scoped location and courier tokens, WS re-auth, no-auto-link rules). Revisit only if the team strongly prefers it.

### 5.3 Flows

**Screen order:** Continue with Apple · Continue with Google · Continue with passkey (conditional UI/autofill on web, native modal in shells) · Continue with email.

**Email sign-up / sign-in:**

```mermaid
sequenceDiagram
  participant U as User / client
  participant S as Server
  participant E as Email provider
  U->>S: POST /auth/email/start {email, purpose, deviceId}
  S->>S: rate limits, PoW check (web), attestation (native, soft)
  S->>E: email: 6-digit code + magic link (same challenge)
  S-->>U: {challengeId} (identical response whether or not the account exists)
  alt code (primary)
    U->>S: POST /auth/email/verify {challengeId, code}
  else magic link (fallback)
    U->>S: GET /auth/email/link/{token} (universal link → app or web)
  end
  S->>S: mark contact verified, create user if new, issue session
  S-->>U: session, then passkey registration step if none yet
  U->>S: passkey options → create (native/WebAuthn) → verify
```

- **Code:** 6 digits, 10-min TTL, 5 attempts per challenge, single use.
- **Magic link (fallback):** 15-min TTL, single use, bound to the challenge. It's for when typing the code is awkward. If opened on the requesting device (universal link into the app, or the same browser), it completes sign-in there. If opened on a **different device**, it shows "Sign in on *this* device?" with an explicit confirmation, and never silently signs in the original requester. That blocks link-forwarding phishing.
- **Account usable only after verification:** until then, the session is `unverifiedUser` and may only call verification routes (§4.5).
- **Passkey registration after verification:** RP ID = apex `<domain>`, `residentKey: required`, `userVerification: preferred`. Strongly prompted, skippable. A user without a passkey signs in by email code. Recovery: email code → register a new passkey.
- **Display name** after the passkey step, then the guided unlock (03).

**Social:**

- **Apple:** native AuthenticationServices on iOS (nonce = SHA-256 of a server nonce); Sign in with Apple JS on web and Android.
- **Google:** Credential Manager (Android), Google Sign-In (iOS), Google Identity Services (web).
- The server verifies the ID token. The provider email counts as the **verified contact** only if the provider asserts it (`email_verified` for Google; Apple's emails, including private relay, are verified). If there's no verified email, the user goes through the email code flow before the account is usable. Apple private relay requires registering our sending domain with Apple.
- **Apple 4.8:** offering Sign in with Apple wherever Google is offered satisfies it.

**Account linking:** explicit only, while signed in. **Never auto-link** by matching email ("An account with this email exists; sign in with it first to link"). A user can't remove their last sign-in method or last verified email.

### 5.4 Session model

- **Access token:** opaque 256-bit, 15-min TTL, validated by an indexed lookup of the `sessions` row on every request (instant revocation with no cache to keep in sync; add a cache only if metrics show a need). Refresh requests carry an idempotency key: a retry of the same refresh token with the same key within 2 minutes returns the same response (kept encrypted under a key derived from the old token's secret); any other reuse revokes the session.
- **Refresh token:** opaque, 60-day sliding TTL (max 180 days), **rotated on every use**, with reuse detection that revokes the whole family. Web: HttpOnly, Secure, `SameSite=Strict` cookie scoped to `/v1/auth/refresh`. Native: Keychain/Keystore.
- **Devices:** one session per install. Settings lists devices. Revoking one closes its sockets and invalidates its push token.
- **Scoped tokens:** a location upload token and a courier token per `(session, game, gameDay)`, each limited to its routes and revoked with the session.
- **Step-up:** account deletion, adding or removing sign-in methods and changing the email need a fresh authentication (< 5 min).
- **CSRF:** bearer tokens for API calls. The refresh endpoint checks `Origin` plus a custom header.

### 5.5 Threat model and abuse controls (v1, email + passkey + social)

| Threat | Control |
|---|---|
| Email code brute force | 5 attempts per challenge, 10 per address per hour, 30 per IP /24 per hour. Codes are compared as HMACs in constant time. |
| Email bombing / cost abuse | Per address: 3 sends / 15 min, 10 / day. Per IP /24: 30 / hour. Per device: 10 / hour. A **self-hosted proof-of-work challenge** (ALTCHA-style, no third-party captcha, EU-only) before sends from the web. App Attest / Play Integrity as a soft signal on native. A global send-rate circuit breaker alerts and throttles. |
| Account enumeration | Identical responses and timing for existing and new addresses. Messages differ only inside the email. |
| Magic-link interception or forwarding | Short TTL, single use, explicit confirmation on a different device. Links don't contain the email address. |
| Session theft | Rotating refresh with reuse detection. Short access tokens. Device list with revocation. |
| Social token replay or mix-up | Server-issued nonce per attempt. `aud` checked against all our client ids. `iss`/`exp` checked. |
| Account takeover via provider email | No auto-linking. Only provider-verified emails count. |
| Passkey phishing | Inherent origin binding. RP ID on the apex. Android `apk-key-hash` origins allow-listed. |
| Credential stuffing | Not applicable: there are no passwords. |

### 5.6 PII minimization, profile, deletion, export

- **Stored PII:** display name, verified email, optional avatar, passkey public keys, provider subject IDs, locale. Nothing else.
- **Avatar:** media pipeline (`purpose=avatar`), square, 512/128 px, metadata stripped.
- **Account deletion** (in-app, Apple 5.1.1(v)): revoke Apple tokens, delete contacts, credentials, sessions, devices and avatar, **pseudonymize** the user in game histories ("Deleted player" from the catalog), delete their media and location data. Done within 24 h, with a confirmation email.
- **Export:** a JSON + media zip of the profile, rooms, games (as that user saw them) and own media. Async, emailed link valid 7 days.

---

## 6. Unlock verification (V2-8)

### 6.1 Threat model (honest)

Unchanged in substance. This is **soft DRM**: it makes casual use without owning the game inconvenient, not impossible. Anyone with the product can share answers, and a determined group could crowdsource a bank. Mitigations: a large bank per edition, per-user rate limits, rotating and retiring leaked entries, answers only on the server, and the bank never shipped to clients. Only one owner per room is needed (D10), which keeps the honest path cheap. We don't collect product photos, serial numbers or device binding.

### 6.2 What the product owner supplies (import format)

Two files per edition, maintained by the product owner outside the repo (encrypted, e.g. an age-encrypted file in a private store). They are needed again for normalization-profile changes and pepper rotation.

**`editions.json`** (one entry per edition):

```json
[{
  "id": "base-en-1",
  "product": "base",                 // base | exp1
  "language": "en",                  // BCP 47
  "printRunLabel": "First edition (2024)",
  "isbn": null,
  "coverImage": "covers/base-en-1.jpg",
  "components": {                    // which printed items the bank may reference + how lines are counted
    "rulebook":           { "maxPage": 64, "lineRule": "body_text_only" },
    "investigation_book": { "maxPage": 40, "lineRule": "all_text_lines" }
  },
  "minActiveEntries": 50
}]
```

`lineRule` values are ids whose explanation texts live in `messages/en/unlock.json` (V2-6), with illustrations.

**`bank-<edition>.csv`** (UTF-8, RFC 4180, header required), or the same fields as JSONL:

| Column | Type | Rules |
|---|---|---|
| `edition` | edition id | Must exist in `editions.json`. |
| `component` | enum | Must be listed for the edition. |
| `page` | int ≥ 1 | ≤ `maxPage`. |
| `line` | int ≥ 1 | Counted per the component's `lineRule`. |
| `word` | int ≥ 1 | Word index within the line. |
| `answer` | string | Exactly one word after normalization, ≥ 3 letters (warning if < 4), no digits. |
| `alternates` | string, `|`-separated, optional | Each must normalize to one word, distinct from `answer`. |
| `active` | `true`/`false`, optional (default `true`) | |
| `note` | string, optional | **Stripped by the CLI**, never sent to the server. |

### 6.3 Validation (CLI, before anything leaves the machine)

1. Schema validation (Zod) of both files. UTF-8 NFC check. No BOM surprises.
2. Uniqueness of `(edition, component, page, line, word)`, and conflicting duplicate answers flagged.
3. Normalization per the language profile (§6.4). Reject entries whose answer or alternates don't normalize to a single word, contain digits, or collide with an alternate of the same entry.
4. Plausibility: page ≤ `maxPage`, line ≤ 60, word ≤ 25 (configurable warnings).
5. Coverage: count of active entries per edition ≥ `minActiveEntries`, otherwise the edition can't be activated.
6. **Dry-run diff** against the server's current bank (the server returns the `source_row_hash`es per position): added, changed answer, retired (missing from file), reactivated. The product owner or an admin reviews this report before applying.

### 6.4 Normalization and hashing (at import, in server memory)

Profile per language, versioned:

1. Unicode NFKC.
2. Full Unicode case fold.
3. Trim.
4. Remove surrounding punctuation and quotes (`P*`), plus internal apostrophes and hyphens (`don't → dont`).
5. Strip diacritics (NFD, drop `Mn`) where the language allows it (en, de with `ß → ss`, fr, es, it). Keep them where letters differ (e.g. some Nordic letters).
6. Collapse whitespace.
7. Reject the input if it is more than one word.

**Storage:** `answer_hmac = HMAC-SHA256(pepper[kid], profileVersion || normalized)`. The pepper is a Railway **sealed variable** that never leaves the server. **Import path:** the CLI sends validated rows over TLS to `POST /admin/unlock/imports` (admin role + passkey step-up via a device-code flow). The server normalizes and HMACs in memory, stores only hashes plus a `source_row_hash` (HMAC of position + answer, for diffs), and returns the report. The request body is excluded from logs and traces by the route's log allow-list, and plaintext is never written to disk or to the DB.

### 6.5 Issuance and attempts

1. `POST /v1/unlock/challenges {product, editionId}` → `{challengeId, prompt: {component, page, line, word, lineRule}, expiresAt}`. The client renders the prompt from the catalog ("Rulebook, page {page}, line {line}, word {word}"). The entry is picked at random among active entries not issued to this user before. TTL 15 min.
2. `POST …/{id}/answer {answer}` → `{ok}`. One answer per challenge.
3. **Limits:** 3 wrong → 15-min cooldown; 6 wrong in 24 h → 24-h lockout; per IP /24, 30 attempts/day. A per-entry anomaly check (success rate far above average, which signals a leaked answer) makes the entry an auto-retire candidate for admin review.
4. Success grants an `entitlements` row (source `challenge`) and a `security_audit` row with the bank entry id.
5. UX (03): "Grab your rulebook", line-counting illustration, "Get a different question" (max 3 skips/day).

### 6.6 Admin tooling

- **CLI** (`deno task admin unlock validate|diff|import|retire|activate --env production --edition base-en-1 bank.csv`): validate runs locally; diff and import talk to the admin API. Every import is recorded in `unlock_imports` and `admin_audit`.
- **Admin web area** (`/admin`, role `admin:unlock`, passkey step-up): editions, per-entry usage stats, retire/reactivate, manual entitlement grant/revoke with an audited reason.

### 6.7 Product entitlements in game logic

- Room creation and player-map creation (incl. forking): policy `{kind: "user", entitlement: "base"}`. Locked users can't create either (R2); host transfer to any member is allowed.
- `rooms:start` requires ≥ 1 member with `base`. Enabling expansion cards requires ≥ 1 member with `exp1`, re-checked at start.
- Revocation never affects running games.

---

## 7. Push notifications

### 7.1 Channels

| Platform | Transport | Settings |
|---|---|---|
| iOS app | **APNs** HTTP/2, token auth (.p8), direct from the server via `node:http2`. | `interruption-level: time-sensitive` for deadlines, curses targeting you and turn changes; `active` for chat. `apns-collapse-id` per subject, `thread-id` per game, `relevance-score`. |
| iOS Live Activity | ActivityKit push (`apns-push-type: liveactivity`), per-activity token. | Updated on state changes only; countdowns render locally. Restarted per game day. |
| Android app | **FCM HTTP v1**. | `priority: HIGH`. Channels follow the finer list in 03 §7.2 (product owner decision: Android keeps user settings per channel id, so start fine-grained); deadline channels are HIGH. Deadline reminders use exact alarms (`SCHEDULE_EXACT_ALARM`, justified in Play Console as time-critical game reminders) with an inexact fallback. Channel names come from `strings.xml` (§15.4). `collapse_key` per subject, `ttl` = remaining deadline. Ongoing foreground-service notification shows run state. |
| Web | **Web Push** (VAPID, aes128gcm), in-house sender. | `Urgency: high` for deadlines, `TTL` = remaining deadline, `Topic` for collapse. |

### 7.2 Delivery strategy

Realtime first, push as backup, local notifications as a safety net.

1. Each recipient-relevant projected event is classified by the `notificationPolicy` table (owned with 03): `none | inApp | push | pushTimeSensitive`, plus a **message key** per notification (03 §7.2).
2. If the recipient has a foreground socket that acks within 2 s, there's no push. Otherwise push goes to all non-foreground devices.
3. **Deadline reminders** (V2-13: T−2 min, T−30 s, T+0, then every 2 min) are **scheduled on the device as local notifications** when the deadline becomes known, and cancelled on resolution. The server also sends them as pushes with the same collapse id, so a device that missed the event still gets them.
4. **Ultra-short windows** (Sniper 60 s, hangman 30 s): time-sensitive push immediately, Live Activity update, keep-awake on screen, and a "keep the app open" warning (03). Outage grace covers our own outages.
5. **Outbox:** `push_outbox` with retries up to `not_after`; retries stop when the subject resolves.
6. **Token hygiene:** delete on APNs `410` / FCM `UNREGISTERED` / Web Push 404/410. Refresh on every app start.

### 7.3 Content and privacy

- **Text is rendered on the server from the catalogs** (`push.<notificationId>.title|body`) in the **recipient device's locale** (fallback: user locale, then `en`). Arguments come only from the **projected** event for the recipient's viewer class, so hider secrets can't appear in seekers' pushes. iOS `loc-key` payloads aren't used, because one renderer for all three platforms keeps behaviour identical and reviewable.
- Lock-screen-safe by default ("Seekers asked a Radar question — 4:59 to answer"). Never station names, coordinates or photos of the hider. A "hide notification details" setting switches to a generic message key.
- Local notifications are scheduled by the client with message keys resolved in the client's catalog.
- No Notification Service Extension in v1.

---

## 8. Location pipeline

### 8.1 Native capture

**Model: "live location for the length of your run", like WhatsApp's time-limited live location or a Slopes recording.** The user turns sharing on in the foreground (implicitly, by tapping "I'm ready" / "Start seeking"; see 03 §3.4). It runs while the phone is in a pocket, with the OS indicator visible, and ends on its own at the end of the run, pause, rest period or game day. One authorization level on each platform: *When In Use* on iOS and while-in-use on Android.

**iOS (minimum iOS 18)**

How the platform works (WWDC23 "Discover streamlined location updates", WWDC24 "What's new in location authorization", checked 2026-12-22):

- **`CLBackgroundActivitySession`** (iOS 17+): while the app holds one, an app with only *When In Use* keeps getting location in the background. The system shows the **blue location indicator** (pill or status-bar bubble), and tapping it returns to the app. It has to be started while the app is in the foreground. Releasing the object ends background access.
- **A running Live Activity** also counts as "in use". Core Location delivers background updates to a *When In Use* app "with a LiveActivity or `CLBackgroundActivitySession` in effect" (WWDC24). We hold both. The session is the guarantee and the Live Activity is the visible companion, the way Slopes shows its recording.
- **`CLLocationUpdate.liveUpdates()`** (iOS 17+) is the async update stream. Each update carries diagnostics (`accuracyLimited`, `locationUnavailable`, `authorizationDenied`, `stationary`). While iterating, it implicitly holds a *When In Use* `CLServiceSession`.
- **`CLServiceSession`** (iOS 18+) declares the authorization the feature needs, e.g. `CLServiceSession(authorization: .whenInUse, fullAccuracyPurposeKey: "GamePrecise")`. It also asks for temporary full accuracy and exposes `diagnostics` (`insufficientlyInUse`, `authorizationDenied`, `authorizationDeniedGlobally`). We hold an explicit one for the run and set `NSLocationRequireExplicitServiceSession` so authorization prompts happen only through our primer. Since iOS 18, *Always* is only effective while a session is held anyway, so the API pushes towards this per-feature model.
- **Termination by the system** (memory pressure, crash) while a session is active: Core Location **relaunches the app into the background** when new locations are ready. The app must recreate the `CLBackgroundActivitySession` and `CLServiceSession` and resume `liveUpdates()` **within a few seconds** of launch. Our `AppDelegate`/scene startup reads the active run config (`gameId`, upload URL and token, `profile`, `until`) from App Group storage and does this before anything else, without waiting for the webview.
- **Force-quit by the user** (swipe up in the app switcher) is treated as "stop". We do not rely on any relaunch path after a force-quit. Significant-change and region monitoring would need *Always* and are not documented to survive it either.

**Decision: drop the *Always* upgrade entirely.**

| | *When In Use* + background activity session + Live Activity (**chosen**) | *Always* upgrade (rejected) |
|---|---|---|
| Permission UX | One prompt with a clear reason, like WhatsApp. Nothing to "upgrade". iOS never sends the later "keep allowing in the background?" nag. | Two-step prompt. iOS defers the *Always* upgrade and later asks the user to confirm continued background use. Many users downgrade. |
| Visibility | Blue indicator plus Live Activity: the user always sees that sharing is on and can return to the game. Fits "only during active game time". | Arrow icon only. Feels like covert tracking for a game app. |
| App Review | Standard `UIBackgroundModes: location` justification: "location is shared with your game group only during an active game run, which the user starts; a system indicator is always shown". Lower scrutiny. | *Always* draws extra scrutiny and needs a strong justification. |
| After the system terminates the app | Relaunched in the background while the session is active (recreate within seconds). | Same, plus significant-change relaunch. |
| After force-quit | **Sharing stops** until the user opens the app. | Significant-change *may* relaunch, but it's undocumented and unreliable, and the user meant "stop". |
| After a reboot | Stops until the user opens the app (the Live Activity is gone too). | Significant-change can relaunch after the first unlock. |
| Battery | Same GPS cost. No extra significant-change monitoring. | Similar. |

**Mitigations for the gaps** (force-quit, reboot, denied or reduced accuracy):

1. **Server-side gap detection.** The actor knows each tracked player's expected cadence for their profile. No fix for `2 × cadence + 60 s` while the player should be tracked marks them **stale** for viewers (04 `LocationSharingPill`). For the hider anchor, it also makes computed answers hider-asserted (R11).
2. **"Tap to resume" push.** After 5 min of silence (matching 03 N34), a time-sensitive push goes out ("Location sharing stopped. Tap to resume", catalog key `notif.trackerStale`, 03 N34). It repeats at most every 15 min while the run lasts. Opening the app restarts the session immediately, because the app is foregrounded.
3. **Shutdown reason.** The native layer records the last session end (`diagnostics.lastSessionEnd`: clean, crash, killed by system, user force-quit as inferred by `UIApplication` state and MetricKit exit metrics). After a force-quit, the next launch shows a one-time explainer: "Closing the app from the app switcher stops location sharing."
4. **Run Live Activity (v1, minimal).** It shows the role, run clock, pending deadline and the sharing state ("Sharing location"), and taps open the game. It starts together with the session and ends with it, and ActivityKit push updates it (§7.1). If the session dies, a server push switches it to "Sharing stopped — open to resume". Richer variants (curse timers, Dynamic Island layouts per role) stay in 03 §7.3 / 04 open question 7.
5. **Time limit.** `until` = the end of the current run or game day (Instant), whichever comes first. Pauses and rest periods stop updates entirely (`profile: paused`), and the session and Live Activity are released, so the indicator disappears. They restart when the user next foregrounds the app, after a push that says the game resumed. This means **a resume always needs one tap per player**. The V2-13 resume flow already brings everyone to the app.

**Implementation**

- `LocationRunSession` (Swift actor): holds the `CLServiceSession`, the `CLBackgroundActivitySession` and the `liveUpdates()` task, applies the profile (`liveUpdates(.otherNavigation)` for seekers in transit and `.fitness` on foot, chosen by the server profile), filters by distance (15 m, 5 m in `endgame-hider`), buffers fixes to SQLite in the App Group, and uploads with a background `URLSession`.
- Accuracy: request temporary full accuracy through the session's `fullAccuracyPurposeKey`. If the user keeps approximate location, the fix carries `acc` from the system and the server treats it as stale for computed answers (§2.5.2); 03 shows the "Precise location off" fix row.
- Purpose strings come from the generated `InfoPlist.xcstrings` (§15.4): only `NSLocationWhenInUseUsageDescription` and the `NSLocationTemporaryUsageDescriptionDictionary` entry. **No `NSLocationAlwaysAndWhenInUseUsageDescription`.** `UIBackgroundModes`: `location`, `remote-notification`. `NSSupportsLiveActivities = YES`.
- Profiles driven by the server: `active`, `endgame-hider` (60 s heartbeat, 5 m filter), `paused`/`rest` (**stop all updates, release the session**), `off`.
- **Why iOS 18 as the minimum.** iOS 17 and iOS 18 run on exactly the same iPhones (XS/XR and later), so requiring 18 drops no hardware. It gives `CLServiceSession` and its diagnostics, `liveUpdates` diagnostics, and one location code path with no `CLLocationManager` fallback. iOS 16 users are a small minority: TelemetryDeck shows iOS 26 + 27 at ~91% and iOS 18 at ~6.5% (end of Oct 2026), and iOS 16/17 devices could update to 18. Capacitor 9 allows iOS 16+, so this is our choice and not a framework limit. The Temporal polyfill is still needed on iOS 18.0–27.2 (§2.6.7).

**Android (parity)**

- **Foreground service of type `location`**, started while the app is visible at run start (Android 14+ requires that for while-in-use location FGS), with an ongoing notification. Its text comes from `strings.xml` and it is the Android counterpart of the blue indicator plus Live Activity: role, run clock, "Sharing location", and [Open] / [Stop for now] actions. **Only `ACCESS_FINE_LOCATION`/`COARSE` (while in use). No `ACCESS_BACKGROUND_LOCATION`.** The FGS keeps the app "in use" for location while it runs.
- Same lifecycle as iOS: `until` is the end of the run or game day, pauses and rest periods stop the service, and resuming needs the app to be opened (a FGS of type `location` can't start from the background without the background permission). Process death while the service runs: `START_STICKY` restart where the OS allows the FGS to come back (verify per Android version in S4). After a reboot, force-stop or a swipe-away that some OEMs turn into a kill, the same server gap detection and "tap to resume" push apply.
- `FusedLocationProviderClient`: high accuracy, 5 s interval, 15 m minimum distance (`active`), balanced in `endgame-hider`. The battery-optimization exemption is prompted only if gaps are detected on OEMs known to kill services.
- Uploads via OkHttp from the service. WorkManager flushes the backlog.
- Play Console: a foreground-service declaration (type `location`, with a short video) is required. No background-location declaration is needed because we don't request that permission.

**Both platforms**

- Fixes are buffered in a local SQLite queue (max 24 h) and uploaded as gzipped batches (§4.4) every 5–10 s while moving, every 60 s when stationary, and immediately on reconnect. Each fix's `at` is the device time corrected by the last known server offset.
- The native service emits `fix` events to the webview when it's alive, for a smooth own-position dot.

**Web:** `watchPosition({enableHighAccuracy: true, maximumAge: 5000})` while visible, uplinked over WS. On `visibilitychange → hidden`, it stops and tells the server. The server marks the location stale for viewers.

### 8.2 Server handling

- Ingest validates the policy, membership and game state, and rejects fixes from users who aren't tracked right now (e.g. a rest period). Batches reach the actor as `LocationBatch` messages.
- The actor:
  1. updates `latest[user]`;
  2. runs **location-triggered checks through the geo engine** (§2.5): seekers entered the hiding zone and are off transit → end-game detection (01 §2.4); Time Trap pass-through; Plagued Word zones; casting-cost availability previews for the hider;
  3. hands visible positions to the fan-out according to `locationVisibility`.
- **Storage:** `ephemeral.db` `location_samples`, written in batches every 2 s. Used for computed answers (inputs referenced by id), the end-of-run reveal replay, and disputes.
- **Retention:** samples are deleted 72 h after game end (room setting 0–7 days). Locations that are part of events (revealed station, thermometer pins, question origins for Rewind, answer inputs) stay with history. They are coarsened to ~100 m on the purge pass, except revealed hiding spots.
- **Never** sent to seekers for the hider except the D6/R7 reveals. During pauses, rest periods and the Move window, nothing is broadcast.
- **Gap detection** (§8.1 mitigations): the actor tracks the last fix per tracked player. Crossing the stale threshold emits a `location.stale` stream event (visible per `locationVisibility`) and schedules the "tap to resume" push. For the hider, the push is only sent to the hider team, and seekers only see what D6 allows (nothing about the hider).
- **No coordinates in logs, traces or error reports** (§9.3).

### 8.3 Fan-out cost

Location frames go only to authorized viewers' sockets, coalesced at ≤ 1 Hz. 10k games come to about 60k small frames per second, within one process's budget. The load test in §11.5 verifies this.

---
## 9. Observability

### 9.1 Stack (Railway only, EU-only; no Sentry, no Grafana Cloud)

Everything lands in the Railway project's **Observability** page and is queried with **RailQL**, which went GA on 2026-12-10 and queries logs, metrics, HTTP requests, spans and traces in one language from the dashboard, CLI, MCP and public API. No third-party observability SaaS sees our data.

| Signal | Where | Notes |
|---|---|---|
| **Logs** | Railway logs: stdout as **single-line structured JSON** (`message`, `level`, custom attributes queryable as `@key=value`, e.g. `logs{service=api level=error @event=client_error} rollup count by @fingerprint`) | Retention: 30 days on Pro. **Cap: 500 lines/s per replica** (excess dropped), so per-request logs are sampled on hot paths (location ingest, WS frames), and errors are never sampled. `OTEL_DENO_CONSOLE=ignore`, because stdout is already captured as Railway logs (OTLP is used for traces and metrics only). |
| **Traces** | **Railway Tracing**, enabled per service. Railway injects `OTEL_EXPORTER_OTLP_*` on the next deploy, and Deno's built-in OTel exports spans for `Deno.serve`, `fetch`, `node:http2` (APNs) plus our custom spans (`@opentelemetry/api`: actor processing, geo compute, SQLite tx, push send) | Retention follows log retention. Edge-to-origin spans from Railway's edge are included. Client `traceparent` propagates from the web and native layers. Every log line carries `traceId`, so logs link to traces. |
| **Infra metrics** | Railway metrics (`railway.cpu.*`, `railway.memory.*`, disk, network per replica; 90 days) | Volume disk usage included. |
| **App metrics** | Deno OTel **metrics** (`@opentelemetry/api` meters: counters, histograms, gauges) exported over **OTLP to Railway** (`OTEL_EXPORTER_OTLP_METRICS_ENDPOINT`), using Railway custom metrics, enabled on the project. | Queried and charted with RailQL on the Observability dashboard. No fallback exporter and no self-hosted Prometheus/Grafana. |
| **Client errors and crashes** | **Our own pipeline** (§9.4): web and webview JS errors, unhandled rejections, WebView process crashes, iOS MetricKit crash and hang diagnostics, Android `ApplicationExitInfo` → `POST /v1/telemetry/errors` → scrubbed structured log events (`@event=client_error`) + `client_errors` table | Stacks are resolved with source maps, dSYMs and R8 mappings stored in a private `symbols` bucket. App Store Connect and Play Console vitals (crash rate, ANR rate, hang rate) are a second, independent view. |
| **Server errors** | Unhandled exceptions and `5xx` → `level=error` log lines with `@error_code`, `@fingerprint` (hash of error class + top in-repo frames) and the span marked as error. | The `/admin/errors` page and RailQL group by fingerprint. |
| **Alerts** | Railway **Monitors** (CPU, memory, disk, egress) and **webhooks** (failed deploys, crashes, monitor alerts) → pager. **No app-level alerts in v1**: RailQL alerting doesn't exist yet, so app metrics are watched on dashboards (§9.2). An external EU uptime probe hits `/healthz` and a WS hello. | Paging: one webhook-to-push relay (Pushover-style, or our own APNs/FCM push to the on-call admins' devices). |
| **Client telemetry** | `POST /v1/telemetry` (batched every 60 s): WS reconnects, resume gaps, outbox age, courier deliveries, push-to-display latency, location upload lag and stale episodes, pack downloads | Counters only, no third-party analytics SDKs. Logged as `@event=client_metric` lines (aggregated per minute in the api before logging) and later as OTLP metrics. |

### 9.2 What we measure (key metrics → watch thresholds)

These are dashboard panels with watch thresholds, not alerts (§9.5). They become alerts once Railway supports alerting on custom metrics or RailQL queries.

| Metric | Watch threshold |
|---|---|
| `http_server_duration` p95 by route | > 500 ms for 10 min |
| Actor mailbox lag p99 | > 250 ms for 5 min |
| Event-loop lag p99 | > 50 ms for 5 min |
| Timer lateness (`firedAt − scheduledAt`) p99 | > 2 s |
| Geo compute duration p99 by query kind; geo index memory | > targets in §2.5.4; RSS > 80% of limit |
| WS sockets, reconnect rate, `4008` closes | Reconnect spike > 5× baseline (outside deploys) |
| Location ingest rate, upload lag (`receivedAt − at`) p95 | > 60 s |
| Outbox age at delivery p95 (client telemetry); intents received after their deadline | Weekly review; spike alert |
| Push sent/failed by provider; push→ack latency | Failure rate > 5% |
| Litestream replication lag | > 30 s |
| Volume disk free (Railway monitor), WAL size | < 20% free |
| Email sends/hour, verification failures | > threshold → throttle + page |
| Unlock failure ratio per edition, per-entry anomalies | Weekly report |
| Media processing queue age | Oldest > 2 min |
| Deploy gap duration (from `drain` to first successful `/readyz`) | > 120 s |
| Client errors per release (`client_error` by fingerprint); new fingerprint in the latest bundle or native build | New fingerprint with > 20 events/h or > 1% of sessions → page. A spike right after a live-update rollout → halt the rollout (§1.5) |
| Native crash-free sessions per build (our reports + store vitals) | < 99.5% → page and pause the phased release |
| Location stale episodes (§8.1 gap detection) per platform/OS version | > 3× baseline → investigate (possible OS regression) |

**Synthetic checks:** a game-simulation canary plays a bot game end to end every 15 min in production against a hidden test map, and alerts on failure.

### 9.3 Logging rules and PII scrubbing

- Structured logs only, through a `log` module with **typed field allow-lists** per log event.
- Coordinates are a branded `GeoPoint` whose `toJSON()` returns `"[geo]"`. The logger refuses `lat`/`lng` keys, and the same scrubbing runs in the client error reporters (before sending), in the `/v1/telemetry/errors` handler (again, server-side), and in an OTel span processor (drop `*.lat`, `*.lng`, `geo.*`).
- Never log tokens, OTP codes, magic-link tokens, unlock answers (or import bodies), email addresses (log the opaque user id), push tokens, signed URLs, or IPs beyond /24 or /48.
- Logs carry `traceId`, `userId` (opaque), `route`, `status`, `duration`, `gameId`. Timestamps in logs are Instant strings.
- **Audit logs** are separate: the game audit is the event log; the security audit (`security_audit`) is kept 1 year; admin actions go to `admin_audit`.

### 9.4 Client error and crash reporting (replaces Sentry)

**Capture**

| Source | Mechanism | When sent |
|---|---|---|
| Web and webview JS | `window.onerror`, `unhandledrejection`, Svelte error boundaries (`handleError` in SvelteKit), plus explicit `report(err, ctx)` from the outbox, sync and map layers. A tiny `@jetlag/client/errors` module (no SDK). | Batched every 10 s and on `pagehide` via `fetch(…, {keepalive: true})`. Persisted in the durable store if offline and sent later (≤ 50 reports, oldest dropped). |
| WebView process crash | iOS `webViewWebContentProcessDidTerminate`, Android `onRenderProcessGone`. The shell records the event, reloads the bundle and restores the route. | Native upload on the next opportunity. |
| iOS native crashes and hangs | **MetricKit**: an `MXMetricManagerSubscriber` receives `MXDiagnosticPayload`s (`MXCrashDiagnostic`, `MXHangDiagnostic`, `MXCPUExceptionDiagnostic`, `MXDiskWriteExceptionDiagnostic`). Since iOS 15 they arrive on the next launch. Also `MXAppExitMetric` counts (background exits by reason) for the location session (§8.1). | On next launch, by native code, before the webview loads. Stored in the App Group until acknowledged. |
| Android native crashes and ANRs | **`ActivityManager.getHistoricalProcessExitReasons`** (`ApplicationExitInfo`, API 30+): `REASON_CRASH`, `REASON_CRASH_NATIVE` (tombstone via `getTraceInputStream`, API 31+), `REASON_ANR` (trace), `REASON_LOW_MEMORY`, `REASON_USER_REQUESTED`. For API 26–29, and as a complement for JVM crashes, a `Thread.setDefaultUncaughtExceptionHandler` writes the stack to app storage before the process dies. | On next launch, by native code. The last processed exit timestamp is kept so nothing is reported twice. |
| Store vitals | App Store Connect (Xcode Organizer crashes, hang rate, TestFlight feedback) and Play Console Android vitals (crash and ANR rates, which affect store ranking). | Reviewed weekly, and before widening a phased release. |

**Endpoint `POST /v1/telemetry/errors`**

- Policy: `public` with a rate limit. Errors can happen before sign-in, so a session token is optional and only adds `userId`. Limits: 30 reports/min per device id, 300/min per IP /24, a 64 KB body, ≤ 20 reports per batch, and a global circuit breaker that samples per fingerprint above 1k/min.
- Schema (Zod, in `@jetlag/api`): `{kind: "js_error" | "unhandled_rejection" | "webview_crash" | "native_crash" | "hang" | "anr", platform, release: {bundleId, nativeBuild, bridge}, os, device: {model class only}, occurredAt: Instant, name, message, frames: [{file, line, col, fn} | {image, uuid, offset}], route (pattern only, e.g. "/games/:id/map"), breadcrumbs (≤ 20 event names, no params), count}`.
- **PII scrubbing, twice** (client before sending, server on receipt): drop query strings and fragments from URLs, replace tokens/JWT-like strings, emails, phone numbers, ULIDs with type prefixes (kept as `usr_…` → `usr_*`), numbers with ≥ 5 decimals (coordinates) and any `lat`/`lng` keys. `message` is truncated to 500 chars. Hider-sensitive data can't appear because breadcrumbs carry only event names.
- Processing: the api fingerprints (error name + top 3 in-app frames after resolution), upserts `client_errors` (`fingerprint, first_seen, last_seen, count, releases[], sample_report` in `ephemeral.db`, kept 30 days), and writes one structured log line per report (`@event=client_error`, `@fingerprint`, `@release`, `@kind`). The log line is sampled per fingerprint above 10/min; the counts stay exact.

**Symbolication**

- **JS source maps** are generated at build time, **not deployed** to the Website or bundle zip, and uploaded by CI to the private `symbols` bucket under `js/{bundleId}/`. A job on the `media-worker` service (it already runs bucket-reading jobs off the api) resolves new fingerprints' sample stacks with the `source-map` library and writes the resolved stack back to `client_errors` and a follow-up log line. Old bundles' maps are kept 180 days.
- **iOS dSYMs** (from the archive) and **Android R8 `mapping.txt`** and native `.so` symbols are uploaded by the store-release lane (§10.6.2) to `symbols/{platform}/{nativeBuild}/`. Native stacks are resolved **offline on demand** with `tools/symbolicate` (`atos`/`llvm-symbolizer` for MetricKit frames by binary UUID + offset, `retrace` for R8), because native crashes are rare and that keeps Xcode tooling out of Railway.
- An `/admin/errors` page (admin role) lists fingerprints with counts, releases, first/last seen, the resolved sample stack, and a "resolved in release X" marker that re-alerts on regression.

### 9.5 Alerting

| Kind | Mechanism |
|---|---|
| Infra (CPU, memory, disk, egress per service) | Railway **Monitors** on the Observability dashboard. They send email/in-app notifications and a webhook to the pager relay. Railway automations can also run on monitor alerts. |
| Platform events (failed deploy, crash loop, volume nearly full) | Railway **webhooks** → pager relay. |
| App metrics and errors (§9.2) | **No alerting in v1.** RailQL alerting doesn't exist yet, and we don't build our own. The §9.2 thresholds are pinned dashboard panels reviewed during field tests and after each release. When Railway adds alerts on custom metrics or RailQL queries, the thresholds become Railway alerts. |
| Liveness | External EU uptime probe (`/healthz`, WS hello) and the synthetic game canary (§9.2). |
| Release health | Not monitoring but app logic: the api already receives client error reports (§9.1), so it tracks new-fingerprint error rates per bundle in process and **freezes the live-update rollout** (`rolloutPercent`) when the §9.2 threshold is crossed, notifying admins through our own push. Store phased releases are paused manually from store vitals. |

---

## 10. Deployment and operations (Railway, EU only; V2-9)

### 10.1 Railway capabilities that shape the plan (checked 2026-12-22)

| Capability | What Railway offers | Consequence for us |
|---|---|---|
| Regions | EU West Metal, Amsterdam (`europe-west4-drams3a`) is the only EU region. | Every service and volume lives there. Buckets use region `ams`. |
| Volumes | One volume per service. **Replicas can't be used with volumes.** Multiple deployments can't mount the same volume, so **redeploying a volume service causes a short outage even with a healthcheck**. Volumes are mounted at container start (not during build or pre-deploy). 3,000 read / 3,000 write IOPS. Pro up to 1 TB, live resize. | The singleton `api` has a deploy outage. Migrations run at process start. SQLite I/O is fine at our write rates (batched). |
| Volume backups | Manual and scheduled backups (daily kept 6 d, weekly 27 d, monthly 89 d), incremental copy-on-write. Restore creates a new volume and redeploys. | Second backup layer beside Litestream. |
| Deploy teardown | `RAILWAY_DEPLOYMENT_OVERLAP_SECONDS` (not usable with volumes) and **`RAILWAY_DEPLOYMENT_DRAINING_SECONDS`** (SIGTERM, then SIGKILL after the drain period). | Graceful drain in ≤ 30 s. |
| Healthchecks | HTTP/TCP/command checks gate traffic on deploy (timeout default 300 s). **Continuous liveness checks** are in early access, with a restart policy. | `/readyz` gates the switch; liveness on `/healthz`. |
| Buckets | S3-compatible (Tigris on Railway metal), private only (**no public buckets**), presigned URLs, multipart, lifecycle/TTL rules, CORS, read-only credentials. $0.015/GB-month, **free bucket egress, free API operations**. No versioning or object lock. | All media, maps, bundles and backups. Reads via presigned URLs. |
| CDN / Websites | Railway CDN (28 edge locations) for services, opt-in per service, honours `Cache-Control`, purge per service, objects ≤ 512 MB. **Railway Websites**: free static hosting on the CDN, SPA fallback, `_headers`/`_redirects`, instant rollbacks, PR previews; 25 MiB per file, 1 GiB per release. | The web app, gallery and apex site (`.well-known`) are Websites. The CDN stays **off** for `api`. |
| Networking | Edge TLS (Let's Encrypt, PQ hybrid KEX), HTTP/1.1 + HTTP/2, **WebSockets unlimited duration**, HTTP requests up to 15 min while transferring (5 min idle), uploads must finish in 5 min, 32 KB headers. Private networking between services (`*.railway.internal`). Custom domains. WAF "under attack" mode. | WS gateway fine. Large uploads go to buckets, not through the api. |
| Cron | Cron services run their start command on a schedule and must exit. | Catalog sync and housekeeping jobs. |
| Observability | Logs (Pro 30 d), metrics (90 d), traces (enable per service; Deno guide), RailQL, dashboards, monitors, webhooks. | §9. |
| Limits | Pro: up to 24 vCPU / 24 GB per replica; 100 GB ephemeral storage per service; log cap 500 lines/s per replica. | Sizing in §2.4. Pipeline jobs fit for medium and most large maps. |
| Config | Service variables, shared variables, **sealed variables**, reference variables (`${{bucket.ACCESS_KEY_ID}}`), config as code / IaC (`railway config`). Environments, PR environments. Feature flags. | §10.5–10.6. |
| Pricing | Pro $20/seat/month incl. $20 usage; CPU $20/vCPU-month, RAM $10/GB-month, volume $0.15/GB-month, service egress $0.05/GB. | §10.8. |

### 10.2 Topology

```mermaid
flowchart LR
  subgraph Edge["Railway edge (TLS, CDN)"]
    WEB[web: Railway Website<br/>app.domain]
    APEX[apex: Railway Website<br/>domain, .well-known, invite links]
  end
  subgraph AMS["Railway project 'jetlag', environment production, EU West (Amsterdam)"]
    API[api service<br/>Deno + Litestream<br/>volume /data, 1 replica]
    MW[media-worker<br/>stateless, 1–3 replicas]
    MP[map-pipeline<br/>worker, sleeps when idle]
    CS[catalog-sync<br/>cron]
    TR[transit-router MOTIS<br/>optional, later]
  end
  subgraph Buckets["Railway Buckets (ams)"]
    BM[(media)]
    BP[(maps)]
    BA[(app-bundles)]
    BB[(backups)]
    BS[(symbols)]
  end
  OFF[(Off-Railway EU object storage<br/>nightly encrypted DB copy)]
  Clients --> WEB & APEX
  Clients -->|api.domain HTTPS + WSS| API
  Clients -->|presigned GET/PUT| BM & BP & BA
  API -- private network --> MW & MP & TR
  MW --> BM
  MP --> BP
  CS --> BP
  API --> BB
  MW --> BS
  API -. nightly .-> OFF
```

| Service | Kind | Size (start) | Notes |
|---|---|---|---|
| `api` | Docker image (`deno compile` binary + Litestream), **volume `/data`** (main.db, ephemeral.db, 20 GB) | ~2 vCPU / 4 GB typical, allowed up to 8 vCPU / 16 GB | Public domain `api.<domain>`. CDN off. Healthcheck `/readyz`, liveness `/healthz`. Draining 30 s. Restart on failure. Start command: `litestream replicate -exec "/app/jetlag-server"`. Migrations run inside the server at start. |
| `media-worker` | Docker (Deno + libvips + ffmpeg) | 1 vCPU / 1 GB per replica, 1–3 replicas | No public domain. The api sends it jobs over private networking (`POST /v1/process` with a bearer token; `MEDIA_WORKER_URL`, `MEDIA_WORKER_TOKEN` on the api), like the map pipeline. Bucket credentials only. No volume, so zero-downtime deploys with overlap. |
| `map-pipeline` | Docker (osmium, GDAL, tippecanoe, DuckDB, pmtiles, Deno) | Bursts up to 16 vCPU / 24 GB, 100 GB ephemeral disk | Sleeps when idle (serverless/app-sleep; verify that private-network calls wake it, otherwise the api starts runs via the Railway API). One job at a time per replica. |
| `catalog-sync` | Cron (nightly 02:00 UTC) | small | Pulls the Transitous feed catalog and Mobility Database metadata, checks feed freshness, refreshes Geofabrik extract dates, writes to `maps/sources/` (§16). |
| `web` | Railway Website | — | SvelteKit static build, SPA fallback, `_headers` for CSP/HSTS. PR previews. |
| `apex` | Railway Website | — | Landing, `/.well-known/apple-app-site-association` and `assetlinks.json` (JSON content type via `_headers`), invite and magic-link paths `/join/{token}` and `/l/{token}` that open the app (universal/app links) or fall through to the web app. |
| `gallery` | Railway Website (staging only) | — | `apps/gallery` build. |
| `transit-router` | Optional, later (§16) | 4–8 GB RAM per region set, volume | Self-hosted MOTIS. Private only. |

Domains (placeholders): `<domain>` (apex), `app.<domain>`, `api.<domain>`. There is no `maps.` or `media.` subdomain: presigned bucket URLs use the bucket endpoint.

### 10.3 Environments

- **production** and **staging** environments in one Railway project, with identical topology. Staging uses smaller sizes, push sandbox credentials, a staging email sender domain, and its own buckets and volume.
- **PR environments** (ephemeral): `api` with an empty or seeded volume (fixtures), `web` preview, and no pipeline (it uses fixture artifacts). Used for E2E and reviews.
- `--clock=sim` and `/docs` are enabled only outside production (config-validated).
- **local**: the whole system on one machine, including the simulators/emulators and the web app, against a local backend (§17).

### 10.4 Deploys: drain, outage and client resume

Railway builds the new image while the old deployment still serves. Because `api` has a volume, Railway then **stops the old deployment before starting the new one**. The outage is: drain + container start + volume mount + boot (migrations, snapshot load, replay, geo index load) + healthcheck. Target **≤ 30 s**, budget **≤ 120 s** (measured in staging on every release; alert in §9.2).

**Server side**

1. **Deploy gate (before triggering):** CI calls `GET /admin/deploy-readiness`, which lists active games with critical windows in the next 3 min: Sniper, hangman, Long Shot guess, answer deadlines < 2 min, the hiding-period end, game-day start. CI waits up to 30 min for a quiet window, then deploys anyway with a notice. Server releases are batched (≤ 1/day normally) and prefer EU night hours. Emergency fixes skip the gate.
2. **Pre-announce:** the gate sets `deployPending{expectedAt, expectedDowntime: "PT45S"}` in `/v1/server/status`, and clients show a subtle "Brief server update in ~1 min" notice.
3. **Drain on SIGTERM** (Railway sends it when tearing down; `RAILWAY_DEPLOYMENT_DRAINING_SECONDS=30`):
   1. stop accepting intents: `503` problem `server.restarting` with `Retry-After: 5`;
   2. let in-flight actor messages finish, and stop arming new timers;
   3. send `{t:"drain", expectedDowntime, reconnectAfter}` on all sockets;
   4. flush location buffers and job leases;
   5. write a final heartbeat, `wal_checkpoint(TRUNCATE)`;
   6. let Litestream sync, then exit.
4. **Start:** migrate → load actors → load geo indexes for active map versions → apply **outage grace** for the window (§2.3) → `/readyz` returns 200 → Railway routes traffic.
5. **Rollback:** with a volume, the old deployment is already stopped when the new one starts, so a failed healthcheck means downtime until fixed. The runbook is Railway's one-click rollback to the previous deployment (same volume), which costs another short outage. Migrations are expand-only, so N−1 code still runs on the migrated DB.

**Client side (what makes the outage acceptable)**

- On `drain` or connection loss: switch `syncState` to `server_unavailable(expectedBack)`, show the non-blocking banner (04 `ConnectionStatusBanner`), keep local countdowns running (marked "may be extended"), and keep the outbox queued. Writes keep working locally.
- Reconnect with jitter after `reconnectAfter`, then backoff. Resume streams from `(stream, seq)`. Drain the outbox with the same idempotency keys. Uploads to buckets are unaffected (direct to storage).
- Native location keeps buffering, and the courier retries.
- Because deadlines are judged at receipt (R9), outage grace extends player obligations that fell into the window, so nobody loses a question to a deploy.

**Not done in v1 (open question):** a stateless `edge` gateway service (replicas, zero-downtime deploys) that holds client WebSockets and queues intents while `api` restarts. It hides socket churn but not unavailability, and adds a moving part. Revisit if measured deploy gaps exceed 60 s.

**Maintenance mode** (for long migrations or a restore): the gate's `maintenance{startsAt, expectedEnd}` is announced in advance. During it, the `api` start command serves only `/v1/server/status` and 503s. Clients behave as above.

### 10.5 Configuration and secrets

- **Config as code:** `deploy/railway/` holds the IaC definition (services, volumes, buckets, domains, healthchecks, draining, cron schedules, backup schedules, regions), applied with `railway config plan/apply` from CI. Dashboard edits are discouraged and detected as drift.
- **Variables:** a `config.ts` Zod schema parses the environment at boot and fails fast with a full list of problems. Non-secret per-environment values are shared variables. Bucket credentials are injected as **reference variables** (`${{maps.READ_ONLY_ACCESS_KEY_ID}}` for the api's signing role).
- **Secrets** (APNs .p8, FCM service account, email API key, VAPID key, unlock pepper(s) with `kid`, live-update signing *public* key (the private key lives only in CI), session HMAC keys, the pager relay token, off-Railway backup credentials, age recipient key): Railway **sealed variables**, which can't be read back from the dashboard or API. A copy lives in the team's password manager for disaster recovery.
- Changing a variable **redeploys** the service. For `api` that's an outage, so secret rotations go through the same deploy gate. Key rotation uses `kid`s for session HMAC and peppers.

### 10.6 CI/CD

- **GitHub Actions.**
  - PRs: lint (incl. raw-text and time lint), format, typecheck (`svelte-check`, `deno check`), unit and property tests (native Temporal *and* forced polyfill), i18n checks (§15.7), contract and OpenAPI diff, the visibility canary suite, geo golden tests and benchmarks, Playwright (gallery visual snapshots in `en`, `en-XA`, `ar-XB`; web E2E against a PR environment or an in-process server), and bundle-size budget.
  - Native builds on PRs only when `apps/ios`, `apps/android` or `packages/bridge` change.
- `main` → **staging** auto-deploy (Railway GitHub integration on the `staging` environment). Web/gallery Websites deploy on push.
- Tag `server-v*` → **production** deploy through the deploy gate with manual approval.
- **Web bundle releases:** tag `web-v*` → build once → (a) deploy the Railway Website `web` (instant rollback available), (b) zip, sign and upload to `app-bundles`, then set `bundle_channels` via the admin API (staged rollout %) (§1.5), (c) upload the source maps to `symbols/js/{bundleId}/` (never to the Website or the zip).
- **Store releases:** tag `app-v*` → Fastlane lanes on GitHub Actions (macOS runner with Xcode 26 for iOS, Ubuntu for Android) → TestFlight and Play tracks, with dSYMs, R8 mappings and source maps uploaded to `symbols`. Full flow, signing, numbering and review prep: §10.6.2.

#### 10.6.1 Railway jobs: map pipeline and catalog sync

- `api` enqueues `map.build{mapVersionId}` and POSTs it to `map-pipeline.railway.internal`, which wakes the sleeping service. The pipeline streams progress back (`map.build.progress` events → the author's UI) and writes artifacts to `maps/pm/{id}/`. Builds are idempotent by input hash. Very large maps (whole Japan-scale) that exceed 24 GB RAM or 100 GB disk are built in tiles by region, or rejected with a clear message until a bigger runner exists (open question).
- `catalog-sync` (cron) refreshes feed catalog metadata nightly. It never rebuilds published map versions, which are immutable. Authors see "newer data available" and can publish a new version.

#### 10.6.2 Building the mobile apps

**Toolchain (Capacitor 9, checked 2026-12-22)**

| | iOS | Android |
|---|---|---|
| IDE / SDK | **Xcode 26.2+** (Capacitor 9 itself needs Swift tools 6.0, i.e. Xcode 16+; we standardise on the current Xcode 26), iOS 26 SDK. Deployment target **iOS 18.0** (§8.1). | **Android Studio 2026.1.4+**, AGP 9.4.1, Gradle 9.8.2 (Kotlin 2.2 bundled by AGP 9), JDK 21. `compileSdk`/`targetSdk` 37, `minSdk` 26. |
| Language | Swift 6 (strict concurrency), SwiftUI `App` entry (Capacitor 9 default), UIScene lifecycle | Kotlin 2.2, Jetpack (Core, WorkManager, Glance) |
| Dependencies | **Swift Package Manager only.** Capacitor 9 builds its iOS core from source out of `node_modules/@capacitor/ios`, and CocoaPods trunk has been read-only since 2026-12-02, so we take no CocoaPods plugins. | Gradle version catalogs (`libs.versions.toml`) |
| JS side | Node 24 (Capacitor CLI 9 requirement), pnpm, Vite 8 | same |

**Project structure**

```
apps/ios/
├─ App.xcodeproj               App target + WidgetExtension (Live Activity + widget) + shared App Group
├─ App/                        SwiftUI App entry, AppDelegate (session restore §8.1, MetricKit subscriber §9.4)
├─ CapApp-SPM/                 generated by `cap sync` (Capacitor + plugin packages); Package.resolved git-ignored
├─ Plugins/                    local Swift packages, one per bridge capability: NavChrome, Location, Courier,
│                              Packs, Capture, Auth, LiveActivity, Diagnostics (each with XCTests)
├─ Shared/                     code shared with the extension: generated L10n (§15.4), tokens (04), Codable bridge types (§1.7)
├─ Resources/                  Localizable.xcstrings, InfoPlist.xcstrings (generated), assets
├─ Config/                     Base/Debug/Release .xcconfig (bundle id per channel, API base URL, BRIDGE_VERSION)
└─ fastlane/                   Fastfile, Appfile, Matchfile, metadata/ (store listing text from messages/en/store.json)

apps/android/
├─ app/                        MainActivity (Capacitor BridgeActivity), predictive-back bridge, FGS, exit-info reader
├─ plugins/<capability>/       one Gradle module per bridge capability (Kotlin), unit tests with Robolectric
├─ widget/                     Glance widget + ongoing-notification layouts
├─ gradle/libs.versions.toml
└─ fastlane/                   Fastfile (gradle + supply), metadata/
```

Build variants: `dev` (bundle id `….dev`, points at staging or a local server, WebView debugging on), `beta` (`….beta`, staging API, TestFlight/internal track) and `prod`. Each has its own app icon badge, push environment and live-update channel.

**Build flow**

```mermaid
flowchart LR
  A[pnpm build:web<br/>apps/web → dist/, source maps aside] --> B[npx cap sync ios / android<br/>copies dist into the native project,<br/>updates SPM / Gradle plugin refs]
  B --> C1[xcodebuild archive<br/>fastlane gym]
  B --> C2[./gradlew bundleProdRelease<br/>AAB, R8]
  C1 --> D1[TestFlight via pilot<br/>+ dSYMs → symbols bucket]
  C2 --> D2[Play internal track via supply<br/>+ mapping.txt → symbols bucket]
```

`pnpm mobile:build ios|android --variant beta` wraps the whole chain locally and in CI.

**What ships in the binary vs via live update (§1.5)**

- Each store binary **embeds the web bundle built from the same commit** (release tag `app-v*`). The first launch therefore works offline, and the embedded bundle is the fallback for live-update rollbacks.
- After install, the live-update manifest may offer a newer bundle that is compatible with the binary's `BRIDGE_VERSION` and `nativeBuild`. Day-to-day UI, string, content and client-rules changes ship that way.
- Native code (Swift/Kotlin plugins, the Live Activity and widget UI, generated native strings, Info.plist/manifest entries, permissions, entitlements) **only** ships in a binary. A PR that touches `apps/ios`, `apps/android`, `packages/bridge` or `messages/en/native.json` is labelled `needs-binary` by CI.

**Local development**

- **One-command setup:** `mise install && pnpm i && pnpm dev:setup`. `mise` pins Node 24, pnpm, Deno, Java 21 and Ruby (for Fastlane via Bundler). `dev:setup` checks Xcode and the Android SDK, installs Fastlane gems, runs `cap sync`, generates native strings and tokens, seeds a local server with fixtures (`deno task dev:server --seed demo`), and prints the next commands. A `doctor` task (`pnpm dev:doctor`) re-checks everything.
- **Web loop:** `pnpm dev` runs the Vite dev server (apps/web) + the local Deno server + the gallery. The full local stack (S3, Mailpit, media worker, push and sign-in stand-ins, simulators) is `pnpm dev:stack` (§17).
- **On device or simulator with live reload:** `pnpm dev:ios` / `pnpm dev:android` start Vite on the LAN and run `npx cap run ios --url http://<lan-ip>:5173` (Capacitor 9 replaced `-l/--host/--port` with `--url`). On Android 17 (API 37) the dev build requests the new `ACCESS_LOCAL_NETWORK` permission for this; release builds never declare it. HMR works inside the shell, so bridge calls hit real native code.
- **Debugging:** web layer via **Safari Web Inspector** (iOS: `WKWebView.isInspectable = true` in `dev`/`beta` only) and **Chrome DevTools** `chrome://inspect` (Android: `WebView.setWebContentsDebuggingEnabled` in debug variants). Native code in **Xcode** (breakpoints in plugin packages, Instruments for Energy/Location, location simulation with GPX files from `@jetlag/fixtures`) and **Android Studio** (debugger, Logcat filtered to the app, Energy Profiler, emulator routes from GPX). `simbot` can drive other players in a local game.
- **Native-only iteration:** plugin packages have their own XCTest/Robolectric tests and a tiny host app, so plugin work doesn't need the full web build.

**Signing**

- **iOS:** an **App Store Connect API key** (`.p8`, Team "App Manager" role) used by Fastlane for everything: `match` (certificates and profiles in a private, encrypted git repo; readonly in CI), `pilot` uploads and `deliver` metadata. No Apple ID passwords or 2FA in CI. Push uses a separate APNs auth key (§7.1). The App Group, Associated Domains (`applinks`, `webcredentials`), Push, Time Sensitive Notifications and Sign in with Apple capabilities are declared in the entitlements and synced by `match`.
- **Android:** **Play App Signing**. Google holds the app signing key. We hold an **upload key** (keystore base64 in GitHub Actions secrets, password in a second secret, a backup in the team password manager; it can be reset through Play support if lost). `assetlinks.json` lists the **Play app-signing certificate** SHA-256 (passkeys, app links) plus the upload/debug certificates for internal builds. Gradle reads the signing config from environment variables only.
- CI secrets live in a GitHub **environment** `store-release` that requires approval, so PR builds can't reach them. PR builds are unsigned (simulator) or debug-signed (emulator).

**CI builds: GitHub Actions (chosen)**

| Option | Pros | Cons | Verdict |
|---|---|---|---|
| **GitHub Actions** (arm64 macOS runner with Xcode 26; Ubuntu for Android) + Fastlane | Same CI as everything else, monorepo-aware path filters, secrets in one place, no extra vendor, Fastlane is portable | macOS minutes cost ~10× Linux; we maintain the lanes | **Chosen** |
| Codemagic | Mac minis, good Capacitor templates, EU-based company | Second CI and secret store; YAML duplicates our lanes | Fallback if macOS queue times hurt |
| Xcode Cloud | Apple-native, free hours with the developer program, managed signing | iOS only, can't run our monorepo/pnpm steps naturally, separate Android CI | No |
| Capawesome Cloud native builds | Capacitor-specific, managed signing, pairs with their live updates | We self-host live updates already; vendor lock-in for signing | No |
| Ionic Appflow | — | Shutting down 2027-12-31 | Excluded |

- **PRs** (path-filtered on `apps/ios`, `apps/android`, `packages/bridge`, `messages/en/native.json`): iOS simulator build + XCTests + Maestro smoke on the simulator; Android `assembleDevDebug` + unit tests + Android Lint + Maestro on an emulator (KVM Ubuntu runner).
- **Nightly:** `beta` builds of `main` → TestFlight internal group and Play **internal testing** track.
- **Release** (tag `app-v2026.12.3`): `prod` builds → TestFlight external group / Play **closed testing** track → after QA, App Store review submission with **phased release**, and Play **production with staged rollout** (5% → 20% → 50% → 100%, halted automatically by the crash-free alert, §9.5).
- Caches: SPM (`~/Library/Caches/org.swift.swiftpm`, DerivedData keyed by `Package.resolved` hash), Gradle, pnpm store.

**Version and build numbering**

- Marketing version: `YYYY.MM.patch` (e.g. `2026.12.3`), the same on both platforms, from the tag.
- Build number: one monotonically increasing integer for both stores, `nativeBuild = <GitHub run number + offset>` → iOS `CFBundleVersion` and Android `versionCode`. The same integer is compiled into the bridge hello, the live-update manifest query (§1.5) and the telemetry `release` field (§9.4), so a crash report maps to exactly one binary and its symbols.
- CI stores the native fingerprint (hash of `apps/ios`, `apps/android`, plugin versions) per `nativeBuild`, so a forgotten `BRIDGE_VERSION` bump fails the build.

**Distribution**

- **TestFlight:** internal group (team, every nightly), external group "Playtesters" (release candidates; external builds need a short beta review). Beta builds point at staging.
- **Play:** internal testing (team, nightly), closed testing "Playtesters" (RCs), production with staged rollout.
- **Web** ships separately (§10.6) and doesn't wait for store review.

**App Store / Play review preparation**

- **Reviewer access despite unlock and email-only sign-in:** a dedicated reviewer account `appreview@<domain>` with a **pre-granted base + expansion entitlement** (`entitlements.source = admin`, audited). Reviewers can't receive our email codes, so this one account accepts a **fixed sign-in code** stored as a sealed variable, rotated after each review. It is restricted to that account, rate-limited, logged, and can't add or change sign-in methods. The review notes give the email and code.
- **Demo game:** the reviewer account owns a pre-built **sandbox room** on a small demo map (02's sandbox preview) with `simbot` players. One tap starts a short game in which the bots move along GPX tracks, ask questions and cast a curse, so every in-game feature works wherever the reviewer is. The bots use the server's simulated clock only inside that sandbox room.
- **Background location justification** (App Review notes, plus a short screen recording): "Location is shared with the user's game group only while they are actively playing a run they started; the blue location indicator and a Live Activity are always visible; sharing stops automatically at the end of the run, during pauses and rest periods." *When In Use* only, `UIBackgroundModes: location`.
- **Guideline 4.2 (minimum functionality):** list the native features in the notes (background location session, Live Activity, native passkeys and Sign in with Apple, camera capture, native tab bar, local notifications).
- **Privacy:** App Privacy labels and the Play Data safety form match §5.6/§3.3: Precise Location (app functionality, linked to the user, not used for tracking across apps), Email, Name, Photos/Videos and Audio Data (user content, voice messages), User ID, Crash Data and Performance Data (our own pipeline, §9.4; linked to the device, not used for tracking). No tracking, so no ATT prompt. A `PrivacyInfo.xcprivacy` manifest declares the required-reason APIs we use (e.g. `UserDefaults`, file timestamps).
- **Account deletion** in-app (Guideline 5.1.1(v)) is visible in Profile → Account.
- **Play:** a foreground-service declaration for type `location` with a video, and no background-location declaration (§8.1). Target API 37 meets Play's target-level rule. The content rating questionnaire covers user-generated content (chat and photos within private groups, with the report action, §3.4).

### 10.7 Backups and DR

- §3.1's three layers: Litestream to `backups`, Railway volume backups, and a nightly encrypted copy restored from the replica and pushed off-Railway (EU).
- Buckets: media isn't backed up (ephemeral, 30-day retention). Map artifacts are reproducible from map definitions plus pinned sources in `maps/sources/` (kept 1 year). Releases of `app-bundles` can be rebuilt from tags.
- **DR runbooks** (tested quarterly in a scratch environment):
  - (a) Volume corruption: restore the Railway volume backup *or* `litestream restore` into a fresh volume, then redeploy.
  - (b) Railway project loss: recreate from IaC in a new project, restore from the off-Railway copy plus Litestream (if the bucket survived), switch DNS. Target RTO 60 min.
  - (c) Railway region outage: no second EU region exists, so wait, or execute (b) on another provider from the off-Railway copy (documented, not automated).

### 10.8 Rough costs (USD/month, launch scale, production + staging)

| Item | Estimate |
|---|---|
| Railway Pro seats (2) | $40 (incl. $40 usage credit) |
| `api` average 1.5 vCPU / 3 GB | ~$60 |
| `media-worker` (bursty) | ~$10 |
| `map-pipeline` (≈ $0.5–1 per large build; ~40 builds) | ~$30 |
| Volumes + volume backups (20 GB + snapshots) | ~$6 |
| Buckets (≈ 300 GB across media/maps/bundles/backups; free egress) | ~$5 |
| Service egress (API JSON, WS, locations ≈ 200 GB) | ~$10 |
| Staging (smaller) + PR environments | ~$30 |
| **Railway subtotal** | **≈ $150–200** (after credits) |
| Email provider, uptime probe, pager relay (no Sentry, no Grafana Cloud) | ~$15–30 |
| GitHub Actions macOS minutes (iOS builds; ~10× Linux rate) | ~$20–60, depending on PR build frequency |
| Off-Railway EU object storage | ~$5 |
| Live updates (self-hosted) | $0 (bucket only) |
| Apple Developer + Google Play | ~$10 (amortized) |

### 10.9 EU data residency

- All compute, volumes and buckets are in **Amsterdam** (Railway EU West, bucket region `ams`). Backups go to the same region plus one EU off-Railway store. Observability: Railway only (same project); client error and crash reports go to our own api. Email: EU provider.
- **Caveats to disclose:** Railway and Tigris (bucket backend) are US companies, so data is EU-located but processed by US-headquartered processors (DPA + SCCs needed; we have no confirmation of Railway contractual residency guarantees). The Railway **edge/CDN is global**: TLS terminates at the nearest POP, so request metadata transits non-EU POPs for non-EU users. Static web assets are cached globally, which is fine (no personal data). APNs and FCM are inherently global (Apple/Google). The privacy policy lists all processors.
- Users outside Europe get ~150–250 ms extra RTT. That's acceptable for this game, since deadlines are minutes, and the 30–60 s windows are judged at receipt and covered by keep-open UX.

---

## 11. Testing strategy

### 11.1 Rules engine (`@jetlag/rules`)

- **Unit tests** per card, question and curse, including every clarification from `04_hiding/07_curses.md` and `07_expansion_pack_1/02_curses.md` as a named test. Examples: Drained Brain can be cast between question and answer but can't ban the pending question; Randomize means the original question counts as not asked; Overflowing Chalice changes draw counts per category; Soothsayer gives triple *sequential* draws; Duplicate copies a time bonus at end of round; percentage bonuses exclude other bonuses; Seventh Seal doubles excluding bonuses; one question- or transit-blocking curse at a time; **hider clock starts when seeking starts** (V2-3).
- **Deterministic seeded RNG** and an injected `Clock`. No `Date`, `Date.now` or `Math.random` (lint).
- **Property tests** (fast-check): card conservation; hand ≤ limit; hider clock monotonic and stopped during pauses, rest, Move windows and overdue questions; `evolve(replay(events)) == state`; snapshot round-trip; projected streams contain no hidden fields; **Duration arithmetic never introduces calendar units**.
- **Golden replays** of recorded playtests on every rules change, with explicit approval of diffs.

### 11.2 API contract tests

- Generated per route: auth (401/403, policy present; **unverified users blocked** except verification routes), validation (problem+json shape with `code` + `params`, no `title`/`detail`), idempotency replay.
- **Time schema tests:** every schema round-trips canonical strings; a fuzzer feeds non-canonical Instants (offsets, missing ms, `P1D` durations) and expects 422.
- `oasdiff breaking` in CI. Nightly Schemathesis fuzzing against staging.

### 11.3 Realtime visibility tests ("seeker never receives X")

Full simulated games run against an in-process server. Canaries are planted in hidden values: hider coordinates with sentinel decimals, `stn_CANARY…` station ids, card ids, the Gilded target, **Trickster override flags**, the RNG seed, and **geo inputs of computed answers**. **Every byte** to seeker clients is captured: HTTP, WS frames, catch-up pages, push payloads (fake APNs/FCM/WebPush sinks), **email bodies**, media URLs and EXIF. Assertions: no canary before its sanctioned reveal (Move → original station; Untethered Spirit → hider location; correct Long Shot → station; Time Trap stations; run end → everything); dense seqs with no timing correlation to hider-only events; **Trickster-overridden answers are byte-identical in shape to computed ones** for seekers; clean EXIF; hider location frames stop during pauses and rest. Every new event type joins automatically through the exhaustive `visibility` map.

### 11.4 End-to-end

All E2E suites run against the local stack (§17), locally and in CI.


- **Web:** Playwright (Chromium, WebKit, Firefox) for onboarding (email code via a fake mail sink, passkey via a virtual authenticator), unlock (fixture bank), map creation (fixture artifacts), room and invite, a full small game with 3 browser contexts on a time-accelerated server clock, and kill-the-server-mid-game resume.
- **Offline scenarios** (Playwright network emulation + fake clock): queue an answer offline → deadline passes → reconnect → assert `receivedAt` judgement, the UI "not yet delivered" escalation, and outage grace for deploy-style gaps. Multipart upload interrupted at 50% and resumed. Offline pack read with the network disabled.
- **Gallery:** visual regression for every component state × theme × look × **locale (`en`, `en-XA` pseudo, `ar-XB` RTL pseudo)** (D11, V2-6).
- **Native shells:** **Maestro** on the iOS simulator and Android emulator: permissions, push receipt, deep and universal links (invite, magic link), QR scan, camera answer, background location (GPX), native tab bar behaviour (S5), Android predictive back, the courier delivering while the app is backgrounded, pack download/resume, live-update apply and rollback. Nightly and on shell changes, plus real devices before release.

### 11.5 Load tests

`tools/simbot` (Deno, reusing `@jetlag/api` and `@jetlag/rules`) plays realistic games: GPX locations every 5 s, questions with geo computation, curses, chat with media stubs. Target: 2,000 concurrent games (12k sockets) on a production-sized staging `api`. Measure mailbox lag, event-loop lag, fan-out p99 < 500 ms, memory incl. geo indexes, SQLite latency, and **deploy gap duration under load** (zero lost intents, 100% resume).

### 11.6 Strings and content (V2-6)

- Catalog lint (§15.6): MF2 syntax and data-model validity (`messageformat` 4.x parser + `validate`), known functions and options only, argument types, no unused or missing keys, every problem code and notification id has a message.
- **Compiler equivalence:** for every message and a generated set of argument values (plural boundaries 0/1/2/5/21/100, long and short durations, both unit sets, DST-edge datetimes), the output of our compiled function must equal the reference `messageformat` runtime with the same `:jl:*` function implementations. Run in CI with native Temporal and with the polyfill.
- **Native string generation:** snapshot tests of the generated `.xcstrings`/`strings.xml`, and a check that every `native.json` message is inside the native subset (§15.4).
- A runtime "missing key" check in dev builds throws. Release builds have no missing keys by construction (typed message functions).
- Pseudo-locale E2E smoke: the app runs end to end in `en-XA`, and a screenshot diff flags untranslated literals (any ASCII-only visible text is suspicious).

### 11.7 Geo engine (V2-1)

- **Golden fixtures** per question kind and condition with hand-verified answers (incl. the rules' diagrams: radar, thermometer, matching, measuring, tentacle, coastline).
- **Property tests:** symmetry and monotonicity (radar: shrinking the radius never turns "no" into "yes"; measuring closer/further flips when positions swap); null answers when a category is empty; borderline flags when the margin is below accuracy.
- **Cross-check** against an independent implementation (GEOS/GeographicLib via `geos-wasm` in tests) on random points over real map fixtures.
- **Determinism:** same inputs → byte-identical results across native and polyfilled Temporal, server and client builds of `@jetlag/geo`.
- **Benchmarks** in CI against the §2.5.4 targets on a large-map fixture.

### 11.8 Other

Migration tests (fresh and from an anonymized snapshot), restore drills (§3.1), **error-reporting tests** (scrubbing fuzzer: reports seeded with coordinates, emails, tokens and signed URLs must come out clean on client and server; rate limits; fingerprint stability; a Maestro job that crashes a debug build on purpose and asserts the MetricKit / `ApplicationExitInfo` report arrives on relaunch and symbolicates), **metric log exporter** test (instrument → log line → RailQL query in a PR environment), unlock import tests (validation, dry-run diff, hashing, no plaintext in logs), security tests (§13): `deno audit` / `pnpm audit`, Semgrep for forbidden patterns (`Math.random` in rules, raw state import, geo logging, `Date` usage, string literals in UI).

---

## 12. Repo layout and toolchain

```
jetlagapp/
├─ apps/
│  ├─ web/                 SvelteKit SPA (adapter-static); also the bundle shipped into shells [A]
│  ├─ gallery/             Component gallery (Storybook for Svelte, 04 §6.6)
│  ├─ ios/                 Capacitor 9 iOS project (SPM, SwiftUI App entry), Swift plugins (NavChrome, location, courier, packs, capture, auth), Live Activity & widget targets
│  ├─ android/             Capacitor 9 Android project, Kotlin plugins, FGS, predictive-back bridge, Glance widget
│  └─ apex/                Static apex site (.well-known, invite/magic-link landing)
├─ packages/
│  ├─ rules/               @jetlag/rules — pure game model, decide/evolve/project/visibility, catalogs (ids, numbers, message-key refs only)
│  ├─ api/                 @jetlag/api — Zod schemas (incl. time codecs), oRPC contract, realtime types, problem codes, JSON-Schema → Swift/Kotlin
│  ├─ time/                @jetlag/time — Temporal helpers, codecs, clock, serverNow, polyfill loader
│  ├─ client/              @jetlag/client — transport, store, outbox, sync, overlay, delivery-state hooks
│  ├─ bridge/              @jetlag/bridge — TS interface + web implementation + capability detection
│  ├─ ui/                  @jetlag/ui — Svelte components, looks (ios/android/web), icons (04 §5)
│  ├─ tokens/              @jetlag/tokens — DTCG tokens → CSS/TS/Swift/Kotlin
│  ├─ fixtures/            @jetlag/fixtures — gallery/test fixtures generated from @jetlag/rules + content
│  ├─ map/                 @jetlag/map — MapSurface, MapLibre GL JS layers, styles, PMTiles sources (network/pack/OPFS)
│  ├─ geo/                 @jetlag/geo — geo engine: geodesic distance, indexes, queries, elimination geometry (server + client)
│  └─ i18n/                @jetlag/i18n — MF2 runtime (~3 KB), `:jl:*` functions (Temporal/units), compiled message modules (generated), `Msg` types, pseudo-locales
├─ messages/               UI + system strings (JSON of Unicode MessageFormat 2 strings, source locale en) + review status files (§15)
│  └─ en/                  app.json, auth.json, unlock.json, errors.json, errors.dev.json, push.json, email.json, native.json, …
├─ content/                Game content (01 §0.6): content/en/{questions,cards,conditions,effects,rules,game}.json + review status
├─ server/                 Deno: http, ws, policy, actors, geo host, auth, unlock, media, push/email, location, jobs, migrations/
├─ workers/
│  └─ media/               media-worker service (Deno + ffmpeg/libvips)
├─ pipelines/
│  └─ maps/                map-pipeline service (Dockerfile, Deno scripts, tippecanoe/GDAL/DuckDB), catalog-sync, fixtures
├─ tools/
│  ├─ simbot/              load/sim bots
│  ├─ admin-cli/           unlock validate/diff/import, entitlements, replay/verify-seed, geo audit
│  ├─ i18n/                MF2 compiler (on `messageformat` 4.x), lint, review, pseudo, native string generation (xcstrings/strings.xml)
│  ├─ symbolicate/         resolve native crash stacks (dSYM via atos/llvm-symbolizer, R8 retrace) from the symbols bucket
│  └─ codegen/             JSON Schema → Swift/Kotlin
├─ deploy/
│  └─ railway/             IaC (services, volumes, buckets, domains, crons, backups), Dockerfiles, runbooks
├─ rules/                  (existing) rulebook transcription — source material
└─ plan/
```

**Toolchain**

- **Package manager:** pnpm workspaces for npm tooling (Vite 8, SvelteKit 3, Capacitor CLI 9 (needs Node 24), Playwright). Deno 2.9 for the server and tools, reading the same workspace packages. Lockfiles: `pnpm-lock.yaml` + `deno.lock`. Versions pinned via `mise`.
- **Language:** TypeScript strict everywhere. Swift 6, Kotlin 2.x.
- **Format/lint:** `deno fmt`/`deno lint` (TS), Prettier + `prettier-plugin-svelte` + `eslint-plugin-svelte` for `.svelte`, SwiftFormat + SwiftLint, ktlint/detekt + Android Lint. Custom rules: no `Math.random`/`Date` in `packages/*`; no `server/game/internal` imports; no `console.*` in server; no raw geo logging; **no raw text** (§15.6); time-schema walker (§2.6.2).
- **Type checking:** `svelte-check`, `deno check`.
- **Tests:** Vitest, `deno test`, fast-check, Playwright, Maestro.
- **Ownership (CODEOWNERS):** `packages/rules/src/visibility.ts`, `server/policy/`, `server/auth/`, the public-route allow-list, `packages/geo/` (geo reviewers), `messages/**` and `content/**` (copy reviewers, §15.7), `deploy/railway/**`.

---

## 13. Security and privacy review checklist

**Hidden information and location (D6, V2-1)**

- [ ] Every event type has a `visibility` rule (compile-time). Every route has a `policy` (test). Public allow-list reviewed.
- [ ] Canary-leak suite green over HTTP, WS, catch-up pages, push, email and media.
- [ ] Hider location, station, zone and spot never reach seekers except the sanctioned reveals (Move original station, Untethered Spirit, correct Long Shot, Time Trap stations, run/game end).
- [ ] **Computed answers:** seekers get the answer and public provenance only, never inputs. Trickster overrides are indistinguishable for seekers. Answer proposals are hider-team-only.
- [ ] No location broadcast during pauses, rest periods or the Move window.
- [ ] Hider presence and timing never exposed to seekers. Push timing for seekers is driven only by seeker-visible events.
- [ ] Media: client strip + server re-encode, originals deleted, `exiftool` check in CI, filenames replaced by ids.
- [ ] Map access manifests and signed URLs don't encode hider data. Media URLs are viewer-scoped and short-lived.
- [ ] RNG seed committed at start, encrypted at rest, revealed at end.

**Auth and sessions (V2-7)**

- [ ] Unverified accounts can't reach anything but verification routes.
- [ ] Email codes: TTL, attempt caps, constant-time HMAC compare. Magic links: single use, short TTL, cross-device confirmation.
- [ ] Send limits, PoW challenge on web, attestation signal on native, global circuit breaker. No enumeration via responses or timing.
- [ ] Passkeys: RP ID = apex. AASA `webcredentials` + `applinks`. `assetlinks.json` with release and upload keys. `apk-key-hash` origins.
- [ ] Apple/Google ID token checks incl. nonce. Apple token revocation on deletion. No auto-linking.
- [ ] Refresh rotation + reuse detection. Revocation closes sockets and drops push tokens. Scoped location and courier tokens.

**Web app hardening**

- [ ] CSP (via Website `_headers`): `default-src 'self'; connect-src api <bucket endpoint>; img-src 'self' blob: data: <bucket endpoint>; worker-src 'self' blob:`; `frame-ancestors 'none'`. No inline scripts.
- [ ] HSTS preload, `Referrer-Policy`, `Permissions-Policy` (camera, geolocation, microphone: self).
- [ ] Invite tokens: 128-bit, hashed, expiring, revocable, rate-limited lookups. Preview, for a verified signed-in user only, shows the room name, member count, host display name, map title, size and start time (product owner decision: they help people tell a genuine invite apart).
- [ ] Chat rendered from a safe markdown subset.

**Native**

- [ ] Bridge exposes no eval/exec/generic HTTP. Courier path allow-list. `allowNavigation` restricted. WebView debugging off in release.
- [ ] Live-update bundles signature-verified, native-compat checked, auto-rollback on failed boot. No OTA change adds permissions or features beyond the reviewed purpose (§1.5).
- [ ] `Info.plist` purpose strings (from String Catalogs) precise. Android FGS type declared. Store privacy forms match reality.

**Server and infrastructure (Railway)**

- [ ] Deno permissions minimal. The media worker is a separate service with no volume and only bucket credentials.
- [ ] Per-bucket least-privilege credentials (read-only for signing roles; backups bucket read-write for `api`, since Litestream needs list and delete for retention, and read-only for the backup and restore service; product owner decision).
- [ ] Secrets as sealed variables. No secrets in logs. Key ids for rotation. IaC drift detection.
- [ ] CDN disabled on `api`. WAF under-attack mode runbook.
- [ ] Backups encrypted (off-Railway copy), restore drill monthly.
- [ ] Admin endpoints: admin role + passkey step-up, fully audited. Unlock import bodies never logged.
- [ ] Dependencies pinned, Renovate, audits in CI, SBOM per release.

**Privacy and GDPR (EU-only, §10.9)**

- [ ] Data inventory matches §3.3. Retention jobs: locations 72 h after game, media 30 d, security audit 1 y, logs 30 d (Railway Pro).
- [ ] In-app deletion and export work end to end.
- [ ] Processor list and DPAs: Railway (incl. Tigris; also hosts all observability data), email provider (Brevo, EU), off-Railway storage (EU), Apple, Google. Disclosure of global edge and US-headquartered processors.
- [ ] No third-party analytics, ads or error-tracking SDKs. Error reports are scrubbed on device and on the server (§9.4), carry no IPs beyond /24, no user content and no coordinates, and are kept 30 days.
- [ ] Source maps, dSYMs and R8 mappings are never public (private `symbols` bucket only).
- [ ] Store privacy labels list Crash Data and Performance Data (our own pipeline), and they match what MetricKit / `ApplicationExitInfo` reports contain.
- [ ] Locations never in logs, traces or error reports (log-scan test).

---

## 14. Version and status notes

Checked 2026-12-22 (npm registry `latest` tags, vendor docs, Railway docs/changelog). Re-verify at kick-off.

| Item | Status found | Source |
|---|---|---|
| Capacitor | **9.0.0 released 2026-11-30**, 9.2.0 latest (2026-12-11). Requires Node 24, Swift tools 6.0 (Xcode 16+; checked in `Package.swift`, 2026-12-23), iOS 16+ (we require **iOS 18**, §8.1), Android minSdk 26/target 37, Android Studio 2026.1.4+, AGP 9.4.1, Gradle 9.8.2. `cap run --url` replaces `-l/--host/--port` for live reload. SwiftUI App entry, Swift-only core from source via SPM, Cordova optional, edge-to-edge + native insets, R8 default. CocoaPods trunk read-only since 2026-12-02. | [Capacitor 9 upgrade guide](https://capacitorjs.com/docs/updating/9-0), [Road to Capacitor 9](https://ionic.io/blog/?p=6904), npm `@capacitor/core` |
| Capacitor live updates | `@capawesome/capacitor-live-update` 9.1.0; `@capgo/capacitor-updater` 9.1.x; `@capacitor/live-updates` 0.6.0 (Appflow SDK). Appflow: no new sales since Feb 2025, shutdown 2027-12-31. | npm, [Capawesome self-hosting](https://capawesome.io/docs/cloud/live-updates/self-hosting/), [Capgo on Appflow shutdown](https://capgo.app/blog/appflow-shutdown-alternative/) |
| Expo / RN | Expo SDK 58 (2026-10-15; RN 0.88; native tabs/toolbars stable in Expo Router; `expo-location/next`). SDK 59 beta 2026-12-16. RN 0.89.1 latest. Hermes V1 default since RN 0.84. | [Expo SDK 58](https://expo.dev/changelog/sdk-58), [RN 0.84](https://reactnative.dev/blog/2026/02/11/react-native-0.84) |
| EAS Update | Free 1k MAU; Starter $19 (3k MAU); Production $199 (50k MAU); ~$0.005/MAU overage. Fingerprint runtime versions. | [Expo pricing](https://expo.dev/pricing), [runtime versions](https://docs.expo.dev/eas-update/runtime-versions/) |
| MapLibre | GL JS 6.23; `@maplibre/maplibre-react-native` 11.5. | npm |
| Svelte / SvelteKit | Svelte 5.63; SvelteKit 3.6. | npm |
| Temporal | Deno: stable since 2.7 (Deno 2.9.10 current). Chrome 144, Firefox 139, **Safari 27.3 (2026-12-14, incl. iOS)**, Samsung 31. Hermes: no confirmed support. `temporal-polyfill` 1.0.9. | [Deno 2.7](https://deno.com/blog/v2.7), [caniuse](https://caniuse.com/temporal), [Safari 27.3 notes](https://developer.apple.com/documentation/safari-release-notes/safari-27_3-release-notes) |
| Unicode MessageFormat 2 | **Spec stable since CLDR 47 (2025-03-13)**; LDML 48.2 (2026-03) current for `messageformat`. Required functions: `:string`, `:number`, `:integer`, `:offset`, `:currency`, `:percent`; `:date`/`:time`/`:datetime`/`:unit` are still **Draft** (no stability guarantee). TC39 `Intl.MessageFormat`: **Stage 1** (no advance since 2024). ICU4J MF2 is still draft/tech preview (ICU 78/79). W3C "message resources" file format: incubating (`@messageformat/resource` 0.1.0, spec as of 2026-10-07). TMS support: Locize has a native MF2 project format (2026-10-21); Crowdin, Lokalise, Phrase and Transifex announced none that we found. | [CLDR 47 / MF2 stable](https://blog.unicode.org/2025/03/unicode-cldr-47-release-messageformat-2.html), [proposal-intl-messageformat](https://github.com/tc39/proposal-intl-messageformat), [ICU MF2 guide](https://unicode-org.github.io/icu/userguide/format_parse/messages/mf2.html), [locize MF2 notes](https://www.locize.com/blog/messageformat-2-i18next) |
| i18n libraries | `messageformat` **4.1.0** (2026-10-12; MF2 parser, data model, `validate`/`visit`, CST tools, runtime and `Intl.MessageFormat` polyfill; Apache-2.0). `@messageformat/resource` 0.1.0. `@inlang/paraglide-js` 3.5.1 reads inlang's MF2-*inspired* format (`@inlang/plugin-message-format` 4.6), not MF2 syntax; it has a fixed function registry and no MF2 import plugin, so **not used**. `@formatjs/icu-messageformat-parser` 3.5 and Lingui are MF1-only. | npm registry |
| iOS location | `CLBackgroundActivitySession` and `CLLocationUpdate.liveUpdates()` (iOS 17), `CLServiceSession` + diagnostics (iOS 18). Background delivery for *When In Use* apps needs a background activity session or a Live Activity in effect. Background relaunch after system termination needs the session recreated within seconds. | WWDC23 10180, WWDC24 10212 |
| iOS adoption | Apple (2026-06-07): 86% of iPhones from the last four years on iOS 26. TelemetryDeck (end of Oct 2026): iOS 26 55%, iOS 27 36%, iOS 18 6.6%. iOS 17 and 18 support the same devices. | Apple developer site, TelemetryDeck |
| Observability | Railway OTLP: traces, plus custom metrics (enabled on the project by the product owner, 2026-12-22). No alerting on custom metrics or RailQL yet. RailQL GA 2026-12-10. Monitors cover CPU/memory/egress/disk; RailQL panels can't carry monitors. MetricKit diagnostics delivered on next launch (iOS 15+). `ApplicationExitInfo` API 30+, native tombstones API 31+. | Railway docs and changelog 2026-12-04/12-11 |
| Mobile CI | GitHub Actions macOS runner image with Xcode 26 (pick the exact label when `PLAT-10` starts). | GitHub runner images |
| Store policies | Apple Guideline 2.5.2, 4.7, 4.2; DPLA §3.3.1(B) interpreted-code carve-out; Google Play Device and Network Abuse policy (interpreter exception). | [App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/) |
| Railway | EU West Metal (Amsterdam) only EU region; volumes: no replicas, deploy outage, 3k IOPS, backups daily/weekly/monthly; draining seconds; Buckets (Tigris, `ams`, private, free egress, CORS/TTL/read-only creds Dec 2026); Websites + CDN (28 POPs, Dec 2026); RailQL GA; tracing; continuous health checks (early access); Pro 24 vCPU/24 GB per replica. | [Railway docs](https://docs.railway.com), changelog 2026-12-11, 2026-12-18 |
| Transitous | MOTIS 2 API at `api.transitous.org`; usage policy: FOSS non-commercial only, heavy use > 720 routing req/day, User-Agent with contact, attribution link. Feeds in `feeds/*.json` (mobility-database / transitland-atlas / http, SPDX licence). MOTIS 2.11.4 (2026-10-21). | [Transitous API policy](https://transitous.org/api/), [docs](https://transitous.org/doc/) |
| Litestream | 0.5.21 (2026-12-15). | GitHub releases |
| SimpleWebAuthn / oRPC / Zod | 14.2 / 1.17 / 4.6. | npm |
| Background geolocation | Transistorsoft Capacitor plugin 9.10 (commercial). | npm |

---

## 15. Strings and content (V2-6, Unicode MessageFormat 2)

### 15.1 Principles

- **No visible string literal in code**: not in the client, the native shells, or server-generated push, email and errors. Every visible string is a message in a catalog, keyed by a stable id.
- **One source locale (`en`)**, written in **Unicode MessageFormat 2 (MF2)**, ready for translation later.
- **Human review per message** before release, enforced by CI.
- **Game content** (cards, questions, conditions, effects, rule clarifications, lyrics) lives in `content/`, separate from UI strings in `messages/` (01 §0.6 defines content keys). Both use MF2.
- **User-generated text** (chat, map names, curated category definitions written by map authors, display names) is data, not app strings.

**Why MF2 and its status (checked 2026-12-22).** MF2 is the Unicode successor to ICU MessageFormat ("MF1"), specified in LDML Part 9. It became **stable in CLDR 47 (2025-03-13)**, and LDML 48.2 (2026-03) is the version current implementations target. The syntax, data model and the *required* functions (`:string`, `:number`, `:integer`, `:offset`, `:currency`, `:percent`) carry stability guarantees. `:date`, `:time`, `:datetime` and `:unit` are still **Draft**. Compared with MF1 it gives us a real data model (declarations, multi-selector `.match`, `*` catch-all variants), **markup** (`{#b}…{/b}`) for rich text without HTML in messages, and **namespaced custom functions** with options. Those cover Temporal durations and the game's paired distance values (D8, V2-2) cleanly. The TC39 `Intl.MessageFormat` proposal is still at **Stage 1**, so nothing native is coming to browsers soon. We use the reference JS implementation for tooling and compile messages ourselves.

### 15.2 Catalog format

- **Files:** `messages/en/<area>.json` and `content/en/<file>.json`. Each is a flat JSON object `key → MF2 message string`, with an optional `"$schema"`. Keys are dot-separated and stable (`question.category.radar.name`, `error.curse.blocking_curse_active`, `push.question_asked.body`). Renaming a key is a migration (`i18n mv`).
- **Why JSON with MF2 strings** instead of a dedicated file syntax: the W3C/Unicode "message resources" format (`.mf2` resource files with comments and metadata) is still incubating (`@messageformat/resource` 0.1.0, breaking changes expected). JSON-of-strings is what the TMSs that support MF2 already import (e.g. Locize's MF2 format), diffs well, and our tooling can convert it to resource files once that spec is stable. Review metadata and translator context notes live **beside** the catalog, not inside messages.
- **Message shapes we use** (examples):

```json
{
  "game.answerSheet.sendButton": "Send answer: {$answer}",
  "game.question.deadline": "{$remaining :jl:duration style=narrow} left to answer",
  "card.curse_bridge_troll.cost": "Seekers must be at least {$distance :jl:distance} from you.",
  "lobby.readiness.waiting": ".input {$count :integer} .match $count one {{Waiting for {$count} player}} * {{Waiting for {$count} players}}",
  "game.gameDay.startsAt": "Game day starts {$start :jl:datetime dateStyle=medium timeStyle=short}",
  "feed.question.summary": ".input {$answer :string} .match $answer yes {{Answered {#b}yes{/b}}} no {{Answered {#b}no{/b}}} * {{Answered}}",
  "notif.trackerStale.body": "Location sharing stopped. Tap to resume."
}
```

- **Selectors and plurals:** `.input`/`.local` declarations + `.match` on `:integer`/`:number` (plural categories) or `:string` (enum-like `select`). Multi-selector matches replace nested MF1 `select`/`plural`. Every `.match` must have a `*` variant (MF2 requires one).
- **Markup:** only a fixed set of tags is allowed, mapped to `@jetlag/ui` components at render time: `{#b}`, `{#i}`, `{#nowrap}` (keeps its content on one line where it fits, e.g. an email address), `{#link to=…}`, `{#term id=…}` (glossary popover), `{#card id=…}`, `{#question id=…}`, `{#unit/}`. Unknown markup fails lint. Server-rendered email maps the same tags to HTML, push strips them to plain text.
- **Custom functions** (namespaced `jl:` as MF2 recommends for non-default functions). They're implemented once in `@jetlag/i18n`, used by clients and server, and declared in a function registry file the linter reads:

| Function | Operand | Options | Behaviour |
|---|---|---|---|
| `:jl:duration` | `Temporal.Duration` (or ISO string) | `style` (`long`/`short`/`narrow`/`digital`), `largestUnit`, `smallestUnit` | Rounds and balances (exact units only, §2.6), then `Intl.DurationFormat` in the message locale. |
| `:jl:distance` | A `PairedLength` token resolved against `GameContext.units`, or a computed metres value + unit system | `display` (`value`/`fraction`/`long`) | Picks the rules' **paired value** for the game's unit set (never converts, D8/V2-2), keeps rulebook fractions (¼ mi, ½ mi), and formats with `Intl.NumberFormat` `style: "unit"`. Computed distances (e.g. "seekers are 3.2 km away") use the game's unit system with the 02 §8 rounding rules. Outside games, the locale default applies. |
| `:jl:datetime` | `Temporal.Instant` / `ZonedDateTime` / `PlainTime` | `dateStyle`, `timeStyle`, `zone` (`room` default / `device`) | Formats in the **room's time zone** inside games, via `Intl.DateTimeFormat` (Temporal's `toLocaleString`). With `secondary=device` it appends the device-zone line where 04 `ZonedTime` needs it. We use it instead of the Draft `:datetime` so Temporal types are first-class and we don't depend on Draft semantics. |

`:string`, `:number`, `:integer`, `:percent` and `:offset` are used as specified.

- **Review metadata:** `messages/en/_review.json` and `content/en/_review.json` map `key → {hash: sha256(normalized MF2 data model), status: "draft" | "reviewed", reviewer, at, context?}`. The hash is computed from the **parsed data model**, not the raw string, so whitespace-only reformatting doesn't reset review. If the hash differs from the recorded one, the status is `draft`.

### 15.3 Runtime and compile approach

| | **[A] Svelte + Deno (chosen)** | **[B] React Native** |
|---|---|---|
| Parse / validate | `messageformat` **4.1** (Eemeli Aro's reference implementation and the `Intl.MessageFormat` polyfill): `parseMessage`, `validate`, `visit`, and CST tools for precise lint locations. Build and test time only. | Same. |
| Runtime | **Compile to functions.** `tools/i18n compile` walks each message's data model and emits a typed, tree-shakable ES module per catalog area: `export const game_question_deadline = (a: { remaining: Temporal.Duration }, ctx) => …`. Selectors compile to `switch` over `Intl.PluralRules`/string keys, and placeholders to calls into the `:jl:*` registry. Markup compiles to a parts array (`[{text}, {open:"b"}, …]`) that a Svelte `<Msg>` component renders. Plain-text callers (push, aria) get the string form. Runtime: ~3 KB gzip (function registry + `Intl` caches + parts renderer). The **same output** is imported by the Deno server for push, email and server-rendered texts. | Same compiler; `Intl` polyfills on Hermes for `PluralRules`, `DurationFormat` and time zones. |
| Why not the alternatives | **Paraglide JS** (previous choice): it compiles inlang's own MF2-*inspired* JSON format, not MF2 syntax, and its function registry is fixed (`plural`, `number`, `datetime`, `icu:pound`), so `:jl:*` would need a fork. **`messageformat` runtime directly** (`new MessageFormat(locale, dataModel, {functions})`): fully correct and ~15–20 KB gzip, but untyped keys and slower first format. It's our **oracle in tests** (§11.6) and the fallback if the compiler slips (S7). **`Intl.MessageFormat`**: Stage 1, not available. **Svelte-specific MF2 libraries** (`svelte-dialect`, `@sveltekit-i18n/parser-mf2`): young, small user bases, runtime-parsing. | |
| Types | Generated `MessageKey` union and per-key argument types (`Temporal.Duration` for `:jl:duration`, `PairedLengthRef` for `:jl:distance`, string-literal unions for `:string` selectors from the variant keys). | Same. |
| Formatting helpers | `@jetlag/i18n` exposes the same `:jl:*` implementations as plain functions (`formatDuration`, `formatDistance`) for places that format a value outside a message (e.g. a timer digit display), so formatting stays identical. | Same. |
| Lint | Custom `jetlag/no-raw-text` for Svelte (§15.6). | `eslint-plugin-i18next/no-literal-string`. |

UI components accept a branded `Msg` type (a resolved message, possibly with markup parts) or `MsgRef` (`MessageKey` + typed args), never `string`, for visible props (04 DS12).

### 15.4 Native shell strings

Native code shows few strings: permission purpose strings, the Android foreground-service and channel names, Live Activity and widget labels, native tab titles, native alert buttons, and some local notification templates. These messages live in `messages/en/native.json` and must stay inside a **native-safe MF2 subset**, enforced by lint:

| MF2 feature | In `native.json`? | Mapping |
|---|---|---|
| Plain text, `{$name}` / `{$name :string}` | Yes | iOS `%@` positional (`%1$@`), Android `%1$s` |
| `{$n :integer}` / `{$n :number}` placeholders | Yes | `%lld` / `%1$d` (`:number` → `%f` with formatting done natively) |
| `.match` on **one** `:integer` selector, plural keys only (`zero one two few many other` + `*`) | Yes | iOS `.xcstrings` plural variations; Android `<plurals>` |
| `.match` on `:string` (select), multiple selectors, nested matches | **No** | Split into separate keys (`…title.hider`, `…title.seeker`); native code picks the key |
| `:jl:duration`, `:jl:datetime`, `:jl:distance` | **No** in strings | Native formats with `Duration.formatted()` / `Date.FormatStyle` (iOS) and `MeasureFormat`/`DateTimeFormatter` (Android) and passes the result as a `:string` argument. Countdowns use `Text(timerInterval:)` / `Chronometer` and no message at all. |
| Markup | **No** | Native surfaces render plain text |

- `tools/i18n native` parses `native.json` with `messageformat`, rejects anything outside the subset, and generates:
  - **iOS String Catalogs**: `Localizable.xcstrings` (plural `.match` → plural variations; named args → positional with a stable order recorded in a sidecar), and `InfoPlist.xcstrings` for `NSLocationWhenInUseUsageDescription`, `NSLocationTemporaryUsageDescriptionDictionary`, `NSCameraUsageDescription`, `NSMicrophoneUsageDescription` etc. They are shared with the widget/Live Activity extension through target membership.
  - **Android**: `res/values/strings.xml` with `<string>` and `<plurals>` (positional `%1$d`), `values-<lang>/` later.
  - A Swift enum and Kotlin object of typed accessors (`L10n.locationOngoing(minutes:)`), so native code never uses string literals for visible text.
- **Rich content stays on the web side.** Anything that needs selectors on strings, markup or game formatting is rendered by the compiled JS messages. That covers in-app UI, the client-resolved local notifications (the webview schedules them with resolved text via `bridge.push.scheduleLocal`, §1.7) and server pushes. The **Live Activity and widget** get **pre-rendered strings** from the server (ActivityKit push payload) or from the webview (App Group snapshot) for their dynamic lines. Only their static labels come from `.xcstrings`. We don't embed a JS engine or an MF2 runtime in native code.
- Generated files are committed so native builds are reproducible. CI fails if they're out of date.

### 15.5 Server strings

- **Errors:** codes + params only (§4.3). Developer-facing problem docs (`errors.dev.json`) are separate and English-only, never shown to users.
- **Push and email:** rendered on the server from `messages/<locale>/push.json` and `email.json` by the same compiled MF2 modules, in the recipient's locale (§7.3). Email layouts are HTML templates containing only placeholders for message functions. Markup parts map to HTML for email and are stripped to text for push. Subject, preheader and body all come from the catalog. There's a plain-text alternative.
- **System feed items** (e.g. "The game is paused") are events with a type + params. Clients render them from `content/en/game.json`, so history re-renders in a future locale.

### 15.6 Lint rules (fail CI)

| Where | Rule |
|---|---|
| `.svelte` (apps, ui) | `jetlag/no-raw-text`: no text nodes containing letters outside `{…}` expressions; no string literals in `aria-*`, `title`, `alt`, `placeholder`, `label` and component props typed `Msg`. Allow-list for non-visible attributes (`class`, `data-*`, `id`) and symbols-only text. |
| TS (apps, ui, client) | `jetlag/no-literal-msg`: a string literal can't be assigned or passed where `Msg`/`MessageKey` is expected (type-aware rule). `MessageKey` is a union type generated from the catalogs, so unknown keys don't compile, and wrong argument types don't either. |
| Server | `problem()`, `push()`, `email()` builders accept only `MessageKey` + typed args. Semgrep rule: no string literal reaching `Response` bodies except JSON keys. |
| Swift | SwiftLint custom rule: no `Text("…")`, `String(localized: "literal")`, `UILabel.text = "…"`; use generated `L10n`. |
| Kotlin/Android | Android Lint `HardcodedText` and `SetTextI18n` as errors; detekt rule for string literals in `setText`/`NotificationCompat` builders. |
| Catalogs (`tools/i18n lint`) | **MF2 parse and data-model validation with `messageformat` 4.x** (`parseMessage` + `validate`; errors reported with CST ranges, line/column in the JSON file). Only registered functions and options (`:string :number :integer :percent :offset` and `:jl:*`). Only allowed markup tags, balanced open/close. Every `.match` has a `*` variant and covers the source locale's plural categories. No duplicate declarations. Argument names and inferred types consistent across a key's usages and with the TS call sites. No unused keys. Every `ProblemCode`, notification id, card id, question id and condition id has its messages. `native.json` stays in the native subset (§15.4). No literal number followed by a unit (01 §0.6). Length hints per key prefix (tab titles, buttons). |
| Editor | A JSON schema for catalogs, plus an MF2 syntax-highlighting grammar for the editor and a `tools/i18n fmt` formatter that normalizes whitespace in `.match` messages. |

### 15.7 Review workflow and release gate

1. A developer adds or changes a message → its status becomes `draft` automatically (data-model hash mismatch).
2. The PR touching `messages/**` or `content/**` requests review from **CODEOWNERS** (copy reviewers; game-content reviewers for `content/`).
3. The reviewer runs `deno task i18n review --pr` (or uses a small review page in the gallery that lists changed messages in context: screenshots from Playwright, every `.match` variant rendered with sample args). Approving marks keys `reviewed` with reviewer and Instant.
4. **CI gate:** `staging` builds allow drafts and render them with a subtle marker in pseudo mode. **Release builds** (`web-v*`, `server-v*`, store builds) **fail** if any message reachable from the build is `draft`. Reachability comes from the compiler's module graph after tree-shaking, plus server and native key lists.
5. **Translation later.** TMS support for MF2 is still thin. Locize has a native MF2 format. Crowdin, Lokalise, Phrase and Transifex had announced none as of late 2026, and we couldn't confirm Weblate's or Pontoon's status. Plan: (a) prefer a TMS with native MF2 when we translate (Locize, or Weblate/Pontoon if they've added it by then); otherwise (b) export **XLIFF 2** where each MF2 message is one unit, placeholders and markup protected as inline codes, and variants exposed per plural category, generated and re-imported by `tools/i18n` and validated with the same linter. Per-locale review status works the same way.

### 15.8 Pseudo-localization

- Locales `en-XA` (accented, +40% length, bracketed `⟦…⟧`) and `ar-XB` (RTL mirrored) are **generated from the MF2 data model** at build time with `visit`. Only text parts are transformed; placeholders, function options, variant keys and markup stay intact, so plurals and formatting keep working. They are never committed.
- The gallery renders every story in `en`, `en-XA` and `ar-XB`. Playwright visual tests include them (§11.4). Android supports `en-XA`/`ar-XB` natively for `strings.xml`. iOS uses Xcode's pseudolanguage schemes for native strings.
- A dev-menu toggle switches the running app to a pseudo-locale.

---

## 16. Transit data and Transitous (V2-10)

### 16.1 What Transitous is (checked 2026-12-22)

- A community-run, MOTIS 2-based routing service over an open catalog of GTFS / GTFS-RT / SIRI / GBFS feeds. API at `https://api.transitous.org/api/`. Region files in the repo `public-transport/transitous` under `feeds/<ISO code>.json`, each with `maintainers` and `sources`. Static sources have `type` `mobility-database` (`mdb-id`), `transitland-atlas` (`transitland-atlas-id`), `http` or `ftp`, plus `license` (`spdx-identifier`, `url`, optional attribution fields) and fix flags (`fix`, `fix-csv-quotes`, `use-gtfsclean`, `skip`, `extend-calendar`, scripts). Realtime sources are `type: url` with `spec` `gtfs-rt`/`siri`/`siri-json`. Processed GTFS zips are also published at `api.transitous.org/gtfs/`.
- **Usage policy:** free use **only for FOSS, non-commercial, resource-light projects**. "Heavy" is > 720 requests/24 h to `/plan`, `/one-to-many` or `/one-to-all`, or many users or automated requests, and needs a prior conversation with the maintainers. A `User-Agent` with app name, version and contact (or `Referer` in browsers) is required. A visible link to `transitous.org/sources/` and compliance with each source's licence and OSM attribution are required. The service is best-effort and may cut off any consumer. Commercial use is not allowed (charities can ask).
- **MOTIS endpoints** used by the ecosystem: `plan` (itineraries), `one-to-many`/`one-to-all`, `stoptimes` (departures/arrivals at a stop), `trip` (full trip with stops), `geocode`/`reverse-geocode`, `map/trips`, `map/stops`. Versioned paths (`/api/v{n}/…`). Pin a version if self-hosting.
- **Hosting:** the docs don't state the provider or location. We can't assume EU residency for the public API.
- **Repo licence:** GitHub reports no top-level licence for the repository; per-feed data licences are explicit. Licensing is ignored for now (V2-12); we still record licences and show attribution.

### 16.2 Decisions

| Need | Decision |
|---|---|
| **Feed discovery for the map pipeline** | Use the **Transitous `feeds/*.json` catalog as the primary curated list** for regions it covers. It's maintained per region, carries SPDX licences and attribution, and records known feed fixes. Fall back to the **Mobility Database** catalog (bbox search, licence URLs) and Transitland for regions Transitous lacks. `catalog-sync` (cron) pins the Transitous repo commit nightly and stores the snapshot in `maps/sources/`. |
| **Feed download** | From the **original publisher URLs** (resolved via mdb/transitland ids or `http` sources), not from `api.transitous.org/gtfs/`, to respect their bandwidth. We reuse their fix flags as hints (running `gtfsclean` where they do). Each map version records feed ids, versions, licences and attribution (§3.3 `source_snapshot_json`). Licence-based blocking is not enforced in v1 (V2-12; 02 §2.7 records it as a future concern). |
| **Runtime transit facts in v1** (Transit Line question stop list, U-Turn "next station" and "served by another transit in the next S0.5/M0.5/L1 h", Data Leak route plausibility, Time Trap pass-through, end-game "off transit", Freewheeler "moving transit") | **No runtime routing service in v1.** The map pipeline precomputes from static GTFS: ordered stop patterns per route/direction, station → patterns served, departures per stop per weekday and time band, and route shapes. These are in the map artifacts (02) and loaded into the geo engine (§2.5.1). Location + speed + shape matching gives "on transit / which line / next stop" **hints**. Where the rules depend on real-time facts (delays, skipped stops), the condition stays hider- or seeker-asserted with the computed hint shown (01 levels C/H). |
| **Public Transitous API** | **Not used in production**, because the product's commercial status is open and the policy forbids commercial use and heavy automated traffic. Allowed only for development experiments, server-side, with `User-Agent: <app>/<version> (+contact)` and attribution. If the product owner confirms the project is FOSS and non-commercial, a low-volume, cached, server-side use (e.g. `stoptimes` for U-Turn hints) can be discussed with the maintainers first. Never called from clients: queries about the hider's station would leak information to a third party and break D6's spirit. |
| **Self-hosted MOTIS (v1.x option)** | A `transit-router` service on Railway (Amsterdam, private networking only), importing only the regions of active player maps from the same feeds + OSM extracts (per the Transitous self-hosting steps: `motis import`, `motis server`). Gives `stoptimes`/`trip`/`plan` with GTFS-RT for better U-Turn and Data Leak hints. Memory and disk grow with region size (a country-sized import needs several GB). Trigger: playtests show static-GTFS hints are too weak. |
| **Giving back** | Feed fixes we discover are contributed upstream to the Transitous catalog. The app's credits screen links `transitous.org/sources/` when we use their catalog. |

### 16.3 Assumptions for `02_maps.md`

- 02's pipeline uses the Transitous catalog as the first feed source (catalog only; files from publisher URLs) with Mobility Database/Transitland as fallback (02 §1.5, §2.9 now match).
- 02 produces the GTFS-derived tables listed above (02 already lists stop patterns, departures per stop per weekday and shapes) in a format the geo engine loads (`transit.bin` or Parquet → binary).
- 02 owns attribution display (map credits) and the per-feed licence flags.
- No client calls any routing service. Elimination uses only map artifacts and public answers.

---

## 17. Running the whole system locally

Requirement: the entire product runs on one developer machine, end to end.
That means the backend and all its services, the web app on localhost, and
the iOS and Android apps on simulators/emulators, all connected to the local
backend. It also has to work without an internet connection once set up.
CI runs the same stack, so "works locally" and "passes E2E" mean the same
thing.

### 17.1 Principles

- **Same code, different drivers.** Every external dependency sits behind an
  interface with a production driver and a local driver: `BlobStore`,
  `Mailer`, `PushProvider`, `IdentityProvider`, `Clock`, `MetricsExporter`.
  CI calls the deploy-gate and release routes with a short-lived credential exchanged from a GitHub Actions OIDC token, with separate `deploy` and `release` scopes (product owner decision); there is no static deploy token.
  Email in staging and production goes through Brevo (FR; product owner decision, `MAIL=brevo`, replacing the earlier Postmark choice).
  The local stack changes configuration, not code paths. The game server,
  rules engine, geo engine, media worker, web bundle and native shells are the
  real artifacts.
- **Local drivers can't reach production.** Production config validation
  refuses any local driver (`IDP=dev`, `PUSH=local`, `MAIL=mailpit`,
  `CLOCK=sim`). Debug-only native code (the dev push receiver and the dev
  sign-in entry, §17.4) only exists in `debug` build variants and is
  stripped from release builds. CI checks this.
- **Offline after setup.** Setup downloads everything once: container
  images, the fixture basemap extract, fixture map artifacts, the Transitous
  catalog snapshot. After that the stack needs no network. Tests never call
  external services.
- **One command.** `pnpm dev:stack` starts everything for web development.
  `pnpm dev:stack --ios`, `--android` and `--all` also boot simulators/emulators,
  install the debug shells and connect them.

### 17.2 Production service → local substitute

| Production | Local | Notes |
|---|---|---|
| `api` on Railway (Deno, SQLite on a volume) | The same `server/` process, `deno task dev:server`, with `main.db` / `ephemeral.db` in `.local/data/` | Same binary and migrations. Litestream off by default; `--litestream` replicates to the local S3 to test restores. `--seed demo` loads fixture users, an unlocked account, maps and a lobby. |
| Railway Buckets (Tigris, S3 API) | A local S3-compatible server in a container (candidates: Garage, SeaweedFS, versitygw. MinIO's community edition stopped shipping binaries and images in 2025, so check its status at kick-off) | Must support SigV4 presigned PUT/GET, multipart upload with `ListParts`, CORS and HTTP Range, because the clients upload and read directly (§3.4). Buckets created by `dev:setup`. |
| `media-worker` | The same worker, run natively (`deno task dev:media`) with `ffmpeg` and `libvips` from `mise`/Homebrew, or the production container image | Same processing, including EXIF/GPS stripping and voice message transcoding. |
| `map-pipeline` | Prebuilt fixture artifacts by default (in `@jetlag/fixtures`, published to the local S3 on seed). `pnpm dev:pipeline --map <fixture>` runs the real pipeline container on a cached small OSM extract and the cached Transitous catalog snapshot | Fixture maps: one real small city map (S size) and one synthetic test map with known geometry for geo golden tests. |
| Protomaps basemap on the CDN | A PMTiles extract covering the fixture maps, in the local S3 | The same `pmtiles://` protocol path as production and offline packs. |
| Railway Website (web app) | Vite dev server for `apps/web` (HMR), or `pnpm preview` for the built bundle | `preview` serves exactly what ships to Railway and inside the shells. |
| Live-update manifest + bundles | Served by the local `api` from the local S3. `pnpm dev:bundle` builds, signs with a dev key and publishes to a `local` channel | Lets us test apply, rollback and native-compat checks on simulators. |
| Transactional email | **Mailpit** (SMTP sink with web UI and HTTP API) | Verification and sign-in codes are read from Mailpit's UI by developers and from its API by tests. |
| APNs / FCM / Web Push | `PushProvider=local` (§17.4) | Real providers stay available with internet and dev credentials (`PUSH=sandbox`). |
| Sign in with Apple / Google | `IdentityProvider=dev`: a small OIDC issuer built into the dev server that issues Apple- and Google-shaped ID tokens for fixture identities | The server's ID-token verification runs unchanged against the dev issuer's JWKS. Real providers work with `IDP=real` and internet. |
| Railway logs, tracing, metrics | Pretty console logs by default. Optional `--otel` starts an OTel collector and a local trace/metrics UI in a container | Same OTel instrumentation and export config. |
| Transitous catalog (pipeline input) | Cached snapshot in `pipelines/maps/fixtures/` | No runtime Transitous calls exist in any environment (§16). |

Third-party services (S3, Mailpit, optional OTel UI) run in containers
through a `compose.yaml` (Docker or Podman). Our own services run natively
for fast reloads. A small supervisor script (`tools/dev-stack`, Deno) starts
everything in order, waits for health checks, seeds data, streams prefixed
logs, and prints the URLs.

### 17.3 Networking, TLS and simulators

- **One origin scheme everywhere.** All services listen on `localhost` with
  fixed ports (table below). The api's public base URL and the presigned URL
  host are `https://localhost:<port>`, so signed URLs are valid on the host,
  in the iOS simulator and on the Android emulator.
- **iOS simulator** shares the host's network stack, so `localhost` works as
  is.
- **Android emulator:** `dev:stack --android` runs `adb reverse` for every
  port, so `localhost:<port>` inside the emulator reaches the host. No
  `10.0.2.2` special-casing, and URLs stay identical across platforms.
- **TLS:** `dev:setup` creates a local CA and certificates with `mkcert`
  and trusts them in the macOS keychain and browsers, in each booted iOS
  simulator (`xcrun simctl keychain <device> add-root-cert`), and on the
  Android emulator (user CA, trusted only by the debug variant's
  `network_security_config.xml`). HTTPS everywhere avoids mixed-content
  blocking in the Android WebView (`https://localhost` origin) and matches
  production behaviour for secure cookies, service workers and WebAuthn.
- **Physical devices** on the same Wi-Fi are supported as a secondary mode
  (`--lan`). It uses the machine's LAN IP and needs the mkcert root installed
  on the device. Simulators are the default.

| Service | Port |
|---|---|
| `api` (HTTP + WebSocket) | 8443 |
| Web (Vite dev / preview) | 5173 / 4173 |
| Gallery (Storybook) | 6006 |
| Local S3 | 9443 |
| Dev OIDC issuer (inside the dev server) | 8443, under `/dev/oidc` |
| Mailpit UI / SMTP | 8025 / 1025 |
| OTel UI (optional) | 3000 |

### 17.4 Auth, push and location locally

**Sign-in**

- **Email code:** the real flow. Codes land in Mailpit.
- **Passkeys on the web:** real WebAuthn with RP ID `localhost`, which
  browsers treat as a secure context. Playwright uses a virtual authenticator.
- **Passkeys in the native shells:** native passkeys need an associated
  domain (iOS `webcredentials:`) and Digital Asset Links (Android), and both
  need a public HTTPS domain. They can't work against `localhost`. Locally,
  shells sign in with an email code, or through the dev sign-in entry (debug
  builds only) that uses the dev OIDC issuer. Native passkeys are tested on
  staging, or with the opt-in tunnel profile (open question 19).
- **Apple / Google buttons:** in debug builds with `IDP=dev`, they open the
  dev issuer's account chooser (fixture identities) instead of the native
  SDK. The server path that verifies the ID token and creates or links the
  account is the same code.

**Push** (`PushProvider=local`)

- **iOS simulator:** the provider calls `xcrun simctl push <device>
  <bundle-id> <payload.json>` with the exact APNs payload production would
  send (title and body from the catalogue, `interruption-level`, deep-link
  data). Notification handling, deep links and tap actions run through the
  real native code.
- **Android emulator:** the provider calls `adb shell am broadcast` to a
  debug-only `DevPushReceiver`. It hands the FCM-shaped data payload to the
  same `FirebaseMessagingService` handler that production uses, so channels,
  importance and tap routing are exercised. Real FCM also works on emulators
  with Google Play images when online (`PUSH=sandbox`).
- **Web:** with internet, real Web Push from `localhost` works in Chromium
  and Firefox. Offline, and in tests, Playwright delivers the payload straight
  to the service worker through the DevTools protocol
  (`ServiceWorker.deliverPushMessage`).
- **Local notifications** (deadline reminders scheduled on the device)
  behave the same as in production.

**Location**

- **iOS simulator:** `xcrun simctl location <device> start` with waypoints
  from the fixture GPX routes (walking, train, endgame approach). Background
  location sessions, the blue indicator and the Live Activity behave as on
  devices, so the §8.1 flows can be tested.
- **Android emulator:** routes played through the emulator console
  (`adb emu geo fix` per step, driven by `tools/dev-stack route`), with the
  foreground service running.
- **Web:** browser geolocation, overridden in Playwright.
- **`simbot`** drives extra players (hider or seekers) over the real API with
  scripted routes and behaviour, so one developer can play a full game: for
  example, they play the hider on the iOS simulator while bots seek.
- **Time:** `--clock=sim` (non-production only, §10.3) speeds up game time, so a
  30-minute hiding period or a 5-minute deadline can be tested in seconds.

### 17.5 What stays outside the local stack

These need real third parties or Railway and are covered by staging, PR
environments and the pre-release device pass:

- native passkeys (associated domains and asset links need a public domain);
- real APNs/FCM delivery and Live Activity push updates;
- real Sign in with Apple / Google;
- the Railway deploy outage and drain behaviour (§10.4), drilled on staging;
- store review, TestFlight and Play tracks.

Everything else, including offline behaviour, uploads, map packs, live
updates and every game flow, runs and is tested locally.

### 17.6 End-to-end tests on the local stack

- `pnpm e2e:web`: Playwright (Chromium, WebKit, Firefox) against the local
  stack. Email codes come from Mailpit's API and passkeys from the virtual
  authenticator.
- `pnpm e2e:ios` / `pnpm e2e:android`: Maestro flows on the simulator and
  emulator against the same stack. They cover push via the local provider,
  location via GPX, deep links, camera (simulator test images), voice recording
  (simulated microphone input) and live-update apply/rollback.
- `pnpm e2e:mixed`: one game across platforms. The hider is on the iOS
  simulator, one seeker on the Android emulator, one in a Playwright browser,
  and `simbot` adds more players. It checks the visibility rules across
  devices (seekers never receive hider data), deadlines on the sim clock, and
  reconnects after the api is restarted mid-game.
- CI runs the same commands. Web and Android run on Linux runners (Android
  emulator with KVM), iOS on the macOS runners from §10.6.2. Failing runs keep
  the stack logs, the Mailpit messages, the server event log and screen
  recordings as artifacts.

## Open questions

1. **Map performance gate (S1).** If GL JS in the WebView fails on low-end Android, does the product owner accept a native map view for the in-game screen on mobile (two renderers), or do we raise the minimum device bar? A "yes" to two renderers would also reopen §1.3.
2. **Deploy outage tolerance.** Is a measured 15–60 s outage per server deploy (Railway volume rule), gated to quiet windows, acceptable? Or should v1 add a stateless edge gateway that holds sockets (§10.4)?
3. **Commercial status of the product.** This decides whether the public Transitous API can ever be used (§16.2), and affects the EAS/Capgo/Capawesome plan choice and store categories.
4. **Very large map builds.** Maps beyond Railway's 24 GB RAM / 100 GB disk per job (Japan-scale with full streets) need region tiling in the pipeline or an external build runner. Acceptable to cap v1 map size?
5. **Own background-location module vs Transistorsoft licence.** Recommendation: build our own; buy if S4 fails.
6. **Force-quit gaps without *Always*.** iOS (*When In Use* + session) and Android (while-in-use FGS) both stop sharing after a force-quit or reboot until the player taps the "resume" push (§8.1). Acceptable for v1? If playtests show frequent gaps, an *opt-in* "Keep sharing even if I close the app" (*Always* / `ACCESS_BACKGROUND_LOCATION`) could be added later. Default: no.
7. **Outage grace scope.** The exact list of timers extended after server downtime needs sign-off from 01. Should physical-world timers ever be extended?
8. **Media retention default** (30 days after game end) vs "game memories".
9. **Moderation and DSA.** No automated scanning in v1 (private groups). Legally acceptable in launch jurisdictions?
10. **Hangman and Sniper UX.** Require both sides to keep the app foregrounded during those curses, with a warning when they don't?
11. **Spectator / safety-contact viewer** (the rules recommend sharing location with a non-player). In scope for v1?
12. **EU residency strictness.** Are US-headquartered processors (Railway, Tigris) with EU data location and SCCs acceptable, or must processors be EU companies too (§10.9)?
13. **Borderline geo answers.** When the decision margin is below GPS accuracy (§2.5.2), should the computed answer still be the default, or should the hider choose? (Shared with 01.)
14. **Mandatory passkey?** Should passkey registration after email verification be required (blocking) rather than strongly prompted? Default: prompted and skippable; users without a passkey sign in with an email code.
15. ~~Railway custom metrics timing~~ (resolved: custom metrics enabled on the project; no app-level alerting until Railway supports it).
16. **App Review sign-in.** The reviewer account accepts a fixed, rotated sign-in code (§10.6.2). Acceptable, or should reviewers get a magic link sent to an address we monitor? Default: fixed code, restricted to that one account.
17. **Translation tooling (later).** MF2 support in TMSs is thin (Locize yes; Crowdin/Lokalise/Phrase not announced). When we translate: pick an MF2-native TMS, or use our XLIFF 2 export (§15.7)?
18. **iOS minimum 18.** It drops iOS 16/17 users. Those devices can all update to 18, and iOS 16/17 users are a small share (§8.1). Confirm.
19. **Native passkeys and real social login in the local stack.** They need a public domain (§17.5). Accept testing them on staging only, or add an opt-in tunnel profile (`pnpm dev:stack --tunnel`) for developers who need them on a simulator?
20. **Local S3 server.** Which S3-compatible server runs locally (§17.2)? Pick at kick-off after checking presigned multipart, CORS and Range support.

## Dependencies on other sections

- **`01_game_model.md`:**
  - the event catalog, intent union, `decide/evolve`, `nextDeadlines`, and the **visibility rule for every event type** (this section defines the mechanism);
  - which questions and conditions are `computed` (geo engine contract, §2.5) and the `borderline`/stale rules (`FIX_MAX_AGE`, `FIX_MAX_ACCURACY`, owned by 02 §4.2.1);
  - the player-obligation deadlines eligible for outage grace;
  - the offline classes per intent (§8.6 there ↔ §4.6.3 here);
  - Temporal types per field (§0.5 there ↔ §2.6 here);
  - content file keys (§0.6 there ↔ §15 here).
- **`02_maps.md`:**
  - artifact formats incl. `geo-index.bin`, GTFS-derived transit tables, DEM (if any), the pack manifest and sizes (§3.5, §4.6.6);
  - adopts the Transitous catalog as primary feed source (§16.3);
  - in-game layer list per role and `MapSurface` sources (network, pack, OPFS);
  - category definitions and icon-point semantics used by the geo engine.
- **`03_app_layout_and_flows.md`:**
  - the notification policy table with message keys (§7);
  - the offline action matrix (§4.6.3) and the "not yet delivered" escalation UX (§4.6.8);
  - onboarding order (email code → passkey → name → unlock); location permission is **When In Use / while-in-use only**, no *Always* upgrade (§8.1), and the "tap to resume" push and force-quit explainer;
  - invite and magic-link routes (`/join/{token}`, `/l/{token}`);
  - offline-pack prompts in the lobby and readiness checks;
  - deploy/maintenance banners.
- **`04_design_system.md`:**
  - Svelte 5 components in `@jetlag/ui` with `ios`/`android`/`web` looks; navigation components that render web chrome or defer to the **native iOS tab bar** (§1.4);
  - Android predictive-back preview animation driven by native progress events;
  - `Msg`-typed props (no raw text, MF2 markup parts rendered by a `<Msg>` component); pseudo-locale and RTL stories;
  - `PermissionPrimer` copy for the single *When In Use* location prompt (no *Always* variant), the run Live Activity / Android ongoing-notification templates, and the `LocationSharingPill` stale state driven by server gap detection (§8.1);
  - components bound to §4.6.8 hooks (`DeliveryStatus`, `OutboxSheet`, `SyncStatusIndicator`, `ResumableUploadProgress`, `OfflinePackProgress`, `StorageUsageMeter`, `ConnectionStatusBanner`);
  - answer UIs for computed answers (`ComputedAnswerPanel`, `AnswerProvenance`, `TricksterOverride`, `StaleLocationFlag`).
- **`00_brief.md`** decisions D4, D6, D7, D10 and V2-1, V2-4–V2-10, V2-14, V2-15 are implemented here.
- **Parts that depend on the framework choice** (for the integrator): §1.4 navigation, §1.5 OTA tooling, §1.7 bridge implementation, §4.6.6 offline pack reader, §10.6.2 mobile build flow, §11.4 native test tooling, §12 `apps/*` layout, §15.3 i18n lint and `Intl` polyfills, and the gallery tooling in 04 §6.6. Everything else (backend, API, realtime, time model, geo engine, auth, unlock, Railway) is framework-independent.
