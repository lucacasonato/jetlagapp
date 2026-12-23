# JetLag App — Plan

A companion app for playing *Jet Lag: The Game — Hide and Seek* in the real
world. It runs on Web, iOS and Android from one codebase. It replaces the
paper investigation book and the physical hider deck with a server-authoritative
digital version. It runs every game timer and carries chat and the rich question
and curse cards between teams. It also shares seeker locations with the hider
and uses **one authoritative game map** to compute question answers and narrow
down the hider's possible location. The hider's location is never leaked.

This file is the overview. The detail lives in `plan/`:

| Section | What's in it |
|---|---|
| [`plan/00_brief.md`](plan/00_brief.md) | Shared brief: requirements, base decisions D1–D12, glossary, and **§4 Revision 2** (V2-1…V2-15, the product owner's binding feedback). Read this first. |
| [`plan/01_game_model.md`](plan/01_game_model.md) | Rules → software. Entities, events, state machines, the three clocks, the 80-question and 180-card catalogs as data, per-category answer semantics, hand rules, scoring, validation and visibility matrices, offline intent rules, 60 edge cases. |
| [`plan/02_maps.md`](plan/02_maps.md) | Player-map authoring and curation, the data pipeline (OSM + Transitous catalog), exact answer computation, elimination, layers per role, hider tools, live location, offline packs, rendering. |
| [`plan/03_app_layout_and_flows.md`](plan/03_app_layout_and_flows.md) | Navigation per platform, every screen with wireframes, onboarding and unlock, room setup and invites, step-by-step in-game flows, feed, notification catalog, multi-day play, offline/sync UX, copy workflow. |
| [`plan/04_design_system.md`](plan/04_design_system.md) | Visual language based on the real Jet Lag look, tokens, platform adaptation, accessibility, no-literal-strings rule, the full component inventory, the Storybook gallery that gates screen work, build order. |
| [`plan/05_tech_stack.md`](plan/05_tech_stack.md) | The framework comparison (RN + Expo vs Svelte + Capacitor 9), native navigation, OTA updates, backend, geo engine, Temporal time model, offline-first client, API and realtime, auth, unlock import, push, location, strings tooling, Railway (EU) hosting, testing, repo layout. |
| [`plan/06_work_breakdown.md`](plan/06_work_breakdown.md) | The work split into 134 testable tasks with dependencies, lanes, milestones, waves of parallel work and the critical path. |

---

## 1. The product in one page

**Pre-game:** only for users who have unlocked the game, and fully usable on
the web.

- **Account:** sign in with email (verified with a one-time code) + passkey, or
  with Apple/Google. Only a display name is required; a photo is optional.
- **Unlock:** a guided page/line/word challenge from the physical materials. The
  challenge bank is supplied by the product owner. The expansion has its own
  unlock.
- **Player maps:**
  - Set borders and exclusion zones. Transit comes from the Transitous feed
    catalog plus OSM routes.
  - Curation is a first-class step: per-category definitions, review queues,
    bulk actions and per-feature provenance.
  - Validation shows which questions each map supports.
  - Drafts autosave with undo. Each publish creates an immutable version with a
    changelog note and can be previewed in a sandbox room first. Maps can be
    shared and forked.
- **Rooms:** pick a map version, size (S/M/L), units (one setting for the whole
  game), rotations, whether the expansion is on, deck customization, game-day
  schedule (in the room's time zone), hard-out time and rule settings.
- **Invites:** an anonymous link, the share sheet, a QR code or a join code.
- **Lobby:** form teams, readiness checks (permissions, location, an unlocked
  owner present, **offline map pack downloaded**), random hiding order.

**In-game:** every player, unlocked or not.

- **Runs:** each team hides in turn. The hiding period counts down (it **does
  not count** toward hiding time). Seeking follows, then the end game
  (detected by the server). When the hider is found, both sides confirm, a
  10-minute planning break follows, and the next team hides.
- **Questions:**
  - Seekers browse the catalog, which shows costs, repeat multipliers, which
    questions are disabled and why, and *which map features this question will
    use*.
  - For radar, thermometer, matching, measuring and tentacle questions, **the
    app computes the answer** from the pinned map version. The hider reviews it
    with an explanation map and sends it.
  - The hider can only send a different answer under Curse of the Trickster, or
    when their location is stale (then the answer is flagged as asserted).
    Photo questions stay manual.
  - Veto and randomize work as in the rules. Each answer triggers the draw N
    keep K picker.
- **Hand:** the hider manages a hand with a limit and forced discards, plays
  powerups, and casts curses. Most casting costs are checked against the map
  and live locations; the rest use honor-system evidence.
- **Curse tracking:** seekers see active curses with their timers, clear them
  with evidence, and use built-in dice and coin rollers.
- **Feed:** chat with formatting, reactions, photos, videos, voice messages
  and location pins, plus rich
  question and curse cards, team-private channels and a pinned "active" strip.
  Delivery state is very visible.
- **Map:** one MapLibre renderer everywhere.
  - The hider sees seekers, their own zone and tools for choosing a station and
    hiding spot.
  - Seekers see exact elimination computed from what seekers know.
  - Everyone can read the "Map rules" page.
- **Time and scoring:** scores show each team's best single run with a full
  breakdown. Game days, rest periods and safety pauses stop the clocks.
  - **Resume:** the player who paused plus one member per side confirm, or the
    host forces a resume with an explicit confirmation.
  - **Starting a game day:** the host can always start it; otherwise one
    confirmation per team.
- **Notifications:** a catalog of 39, including deadline reminders at T−2 min,
  T−30 s, T+0, then every 2 minutes. Push text never contains anything
  hider-sensitive.
- **Offline:** full offline map packs. Intents wait in an outbox with
  idempotency keys. The UI is optimistic where it's safe. A native courier
  delivers deadline-critical intents. Media uploads can resume. The server judges
  deadlines by when it receives an intent, so "not yet delivered" is shown
  loudly.

---

## 2. Key decisions

| # | Decision | Where |
|---|---|---|
| 1 | The app digitizes the hider deck and question book. The server deals cards with a seeded RNG that is committed at game start and revealed at the end, so draws can be audited. | brief D1, 01 §8.4 |
| 2 | **The pinned player-map version is the referee (V2-1).** The server computes answers and condition checks with a deterministic geo engine. There is no external maps app and no Google rules. | V2-1, 01 §4, 02 §4, 05 §2.5 |
| 3 | The server is authoritative. Clients send intents. Things the app can't observe run on the honor system with evidence and an audit trail. Corrections are new events that need approval, never edits. | D4/D5, 01 §8 |
| 4 | Hidden information is enforced server-side. Each viewer class gets its own projected stream. Every event type must declare its visibility or the code doesn't compile. A test suite plants unique values and checks they never reach seekers. EXIF is stripped twice. Push text is never sensitive. | D6, 01 §9, 05 §4.5 |
| 5 | Three clocks: wall (hard-out), game (deadlines and curse timers; stops for pauses and rest periods), hider (score; starts at seeking start, and also stops for the Move window and overdue questions). | 01 §3, V2-3 |
| 6 | **Temporal everywhere (V2-4):** Temporal types in code and ISO 8601 / RFC 9557 strings on the wire and in SQLite. Never epoch numbers. | 05 §2.6, 01 §0.5 |
| 7 | **Units are a game setting (V2-2).** Each room picks the rulebook's imperial or metric values, which are separate paired values and never converted from one another. | V2-2, 01 §0.1 |
| 8 | **Client: Svelte 5 + SvelteKit 3 (SPA) + Capacitor 9** with in-house Swift/Kotlin plugins behind `@jetlag/bridge`. It scored 4.07 against 3.67 for React Native + Expo (see §3). | 05 §1 |
| 9 | **Native navigation:** iOS has a native tab bar driving the web router over a single webview, with web-rendered iOS-style bars, stacks and sheets and interactive swipe-back. Android has web-rendered Material 3 chrome with native predictive back. Alerts, menus, share and pickers are native on both. | 05 §1.4, 04 §3.5 |
| 10 | **OTA:** the Capawesome Live Update plugin with self-hosted signed bundles. The live bundle is the same build as the web release, so the whole UI, client logic, strings and content can update without store review. Bundles declare which native bridge versions they need. | 05 §1.5 |
| 11 | Map: MapLibre GL JS behind `MapSurface`, a self-hosted Protomaps basemap, and per-version artifacts (FlatGeobuf/PMTiles/bundle) built by a batch pipeline. There is no geo database. | 02 §2, §7 |
| 12 | Transit: **Transitous's feed catalog** is the primary GTFS source list, and feeds are fetched from the publishers. Stop patterns are built into the map bundle, which works offline and is deterministic. No production dependency on the public Transitous API. | 02 §2.9, 05 §16 |
| 13 | Backend: TypeScript on Deno 2.x, a singleton with one in-memory actor per game. Every change is stored as an event in SQLite + Litestream. The rules engine (`@jetlag/rules`) is shared with clients. | 05 §2–3 |
| 14 | API: oRPC + Zod with generated OpenAPI 3.1, RFC 9457 errors carrying **codes + params only**, and an idempotency key on every write. One WebSocket with per-viewer streams and resume by sequence number. | 05 §4 |
| 15 | **Offline-first (V2-5):** a local store per game, an outbox, three action classes (optimistic / queued / online-only), a native courier, resumable direct-to-bucket uploads, full offline map packs in v1. | 05 §4.6, 03 §9, 01 §8.6 |
| 16 | **Strings (V2-6): Unicode MessageFormat 2** catalogs (`messages/`) and game content (`content/`), JSON files of MF2 strings. They're validated with the reference `messageformat` 4.x and compiled to typed functions (with `:jl:duration`, `:jl:distance` and `:jl:datetime`) for clients and server. Native `.xcstrings`/`strings.xml` are generated for a plural-only MF2 subset. Lint blocks raw text, and a CI gate blocks unreviewed messages from shipping. | 05 §15, 03 §12, 04 §4.7 |
| 17 | **Auth (V2-7):** email + verification code → passkey, or Sign in with Apple/Google. No SMS in v1. | 05 §5 |
| 18 | **Hosting (V2-9): Railway, EU West (Amsterdam) only.** Runs a volume-backed `api` service, a media worker, the map pipeline, a cron, and the web app as a Railway Website. Railway Buckets store data. Observability is **Railway only** (no Sentry, no Grafana): logs, tracing and OTLP custom metrics, plus our own client error and crash endpoint (MetricKit, `ApplicationExitInfo`). Alerting is Railway infra monitors and platform webhooks only; no app-level alerts until Railway supports alerting on custom metrics. | 05 §9–10 |
| 19 | Every UI element comes from `@jetlag/ui`, documented in Storybook (`apps/gallery`) with iOS/Android/web frames, themes, RTL, pseudo-locales and font scaling. CI blocks screens from using `draft` components or raw styles. | 04 §6–7 |
| 20 | **The look is based on the real Jet Lag identity (V2-11):** navy and off-white badge frames, amber/orange/red hexagon emblem, tilted banners, heavy uppercase display type, rulebook-style map diagrams, and show-style cut motion. Card and book colours get confirmed against the physical game. | 04 §2 |
| 21 | **Location sharing works like live location in a chat app.** iOS 18+ asks only for *When In Use*. During your run it holds a background activity session and a run Live Activity, so the blue indicator shows. Android uses a while-in-use foreground service. No *Always* permission. Force-quits are caught by server gap detection and a "tap to resume" push. | 05 §8.1, 03 §3.4 |
| 22 | **Mobile builds:** `apps/ios` (Xcode 26+, SPM) and `apps/android` (Gradle) built by GitHub Actions + Fastlane → TestFlight and Play tracks. Each binary embeds its release's web bundle. Store review gets a pre-unlocked reviewer account and a bot-driven demo game. | 05 §10.6.2 |
| 23 | **Everything runs locally (V2-16):** backend, local S3, Mailpit, media worker, and stand-ins for push (`simctl push`, a debug-only Android receiver), sign-in (a dev OIDC issuer) and the clock. The web app runs on localhost and the shells on simulators/emulators, all over trusted local TLS. E2E suites run on this stack locally and in CI. Native passkeys and real APNs/FCM need a public domain or provider, so they are tested on staging. | 05 §17 |

### Reconciliation decisions

The sections were written in parallel. These decisions settle where they
conflicted:

- **R1** Whether the end game is announced to seekers is a room setting
  `announceEndGameToSeekers`, **default off**.
- **R2** Users who haven't unlocked cannot create player maps or rooms in v1.
  Workaround: an unlocked user creates the room and transfers host.
- **R3** No PostgreSQL/PostGIS anywhere.
- **R4** When the hider team has several players, the `isLocationAnchor`
  member's device is "the hider's location". It starts as whoever confirmed the
  station, can be switched, and switches are logged.
- **R6** `04_design_system.md` is the canonical component inventory. Other
  sections' names are mapped in 04 §5.10.
- **R7** A correct Long Shot guess confirms the hider's station to seekers.
- **R8** Every timer UI states which clock it shows. A deadline that is pending
  during a Move window is frozen.
- **R9** Rule fixes:
  - Move is allowed while a question is pending.
  - Veto and Randomize can only be played before the deadline.
  - The station locks at the end of the hiding period.
  - Untethered Spirit reverses the tracker from the moment it is cast.
  - Time Traps grow on the hider clock.
  - A server outage extends deadlines; it does not pause the game.
  - Deadlines are judged by server receipt time.
- **R10** Package names: `@jetlag/ui`, `@jetlag/tokens`, `@jetlag/fixtures`.
  "Waypoint" is a placeholder brand name.
- **R11** A location fix counts as usable for computed answers if it is at most
  `FIX_MAX_AGE = PT60S` old and accurate to within `FIX_MAX_ACCURACY = 50 m`.
  Otherwise the answer is hider-asserted and flagged.
- **R12** Trickster is cast openly, so seekers know it is active. Every answer
  during its window carries the same "may be false" marker, so the lie can't be
  singled out. The override is revealed when the run ends.
- **R13** Balanced expansion preset: 12 base curses plus 24 expansion curses
  (about 25% curses, per the rulebook's 50/25/25 guidance). Both subsets leave
  out curses that need a map layer, money, props, two seekers or the hider's
  home address.
- **R14** Hiding spot: the hider may correct the hiding-spot pin once, by up to
  30 m, inside the zone, audited (for GPS or pin error, not to move). Station
  distance: warn the hider at 150 m, audit-flag at 300 m.
- **R15** Outage grace extends only timers where the player must act in the
  app: answer deadlines, the Long Shot guess, the Sniper photo, Hangman
  replies, found-claim auto-confirm and draw-keep picks. Real-world timers are
  not extended (hiding period, Move window, curse durations and cooldowns,
  Time Trap growth, planning break), and scheduled times never are (game days,
  hard-out).

---

## 3. Framework: React Native + Expo vs Svelte + Capacitor 9

The full analysis is in 05 §1. In short:

| Criterion (weight) | Svelte + Capacitor 9 | RN + Expo |
|---|---|---|
| Native feel and navigation (12) | 3 | **5** |
| One map renderer (12) | **5** | 2 |
| Map performance on mobile (6) | 3 | **5** |
| Web/desktop quality for map authoring (10) | **5** | 2 |
| Offline-first incl. map packs (8) | 4 | 4 |
| i18n tooling, MF2 (5) | 4 | 4 |
| Temporal support (5) | **4** | 2 |
| Background location, push, Live Activities, camera (8) | 3 | **4** |
| OTA updates (8) | 4 | **5** |
| Component gallery (5) / testing (4) / code sharing with server (4) | **5 / 4 / 5** | 3 / 3 / 4 |
| Other (passkeys, velocity, store risk, deep links) (13) | ≈ | ≈ |
| **Weighted total (of 5)** | **4.07** | **3.67** |

**Updating without a new binary.** Both options can ship JavaScript updates
under Apple's licence-agreement carve-out for interpreted code and Google Play's
interpreter exception. Neither may add permissions, change the app's purpose or
ship native code that way.
- **Capacitor:** the live-update bundle *is* the web app. Every screen, the map,
  strings, content and the client rules engine update together on all three
  platforms. Only Swift/Kotlin plugins, Live Activity/widget UI and permission
  strings need a store release.
- **Expo:** EAS Update is more mature (fingerprint runtime versions, rollouts),
  but native modules and config-plugin changes still need a binary, and EAS is
  US-hosted unless we self-host the protocol.

**What would flip the decision:** spike S1 (GL JS map performance in the
WebView on low-end Android) fails *and* you accept two map renderers.

---

## 4. Architecture at a glance

```mermaid
flowchart LR
  subgraph Clients
    W[Web SPA<br/>SvelteKit · Railway Website]
    I[iOS shell<br/>Capacitor 9 + Swift plugins]
    A[Android shell<br/>Capacitor 9 + Kotlin plugins]
  end
  subgraph Railway["Railway · EU West (Amsterdam)"]
    subgraph API["api service (Deno, volume)"]
      HTTP[oRPC HTTP API<br/>policy layer]
      WS[WebSocket gateway<br/>per-viewer projections]
      ACT[Game actors<br/>@jetlag/rules]
      GEO[Geo engine<br/>per map version]
      SCH[Timer scheduler]
      AUTH[Auth + unlock]
      PUSH[Push: APNs / FCM / Web Push]
      LOC[Location ingest]
      DB[(SQLite main + ephemeral<br/>Litestream)]
    end
    MEDIAW[media-worker<br/>EXIF strip, transcode]
    PIPE[map-pipeline<br/>OSM + Transitous catalog]
    CRON[catalog-sync cron]
    BKT[(Railway Buckets<br/>media · map artifacts · app bundles · backups)]
  end

  W & I & A --> HTTP
  W & I & A <--> WS
  I & A -- background location / courier --> LOC
  HTTP & WS & LOC --> ACT
  ACT --> GEO
  ACT --> DB
  SCH --> ACT
  ACT --> PUSH
  CRON --> PIPE --> BKT
  W & I & A -- presigned GET: tiles, bundles, live updates --> BKT
  W & I & A -- resumable upload --> BKT
  BKT --> MEDIAW
```

The repo is a monorepo (05 §12): `apps/{web,gallery,ios,android}`,
`packages/{rules,api,client,bridge,ui,tokens,fixtures,map,geo}`, `messages/`,
`content/`, `server/`, `workers/media`, `pipelines/maps`, `tools/`, `deploy/`,
plus the existing `rules/` folder as source material.

**A Railway limitation to know about:** a service with a volume can't run
replicas or overlapping deploys, so every `api` deploy causes a short outage
(budgeted at 15–60 s). Mitigations:
- a deploy gate that waits for a quiet moment in active games;
- a drain message to clients, with clients resuming from their last sequence
  number;
- automatic deadline extensions for the outage (05 §10.4).

---

## 5. Roadmap

The component gallery is built first and gates all screen work. Backend, rules
engine, geo engine and map pipeline run in parallel with it. Week numbers are
rough estimates for a small team (2–4 engineers + 1 designer).

### Phase 0 — Groundwork and spikes (weeks 0–3)

- Local stack (`pnpm dev:stack`, 05 §17) working from day one: web, iOS simulator and Android emulator against a local backend.
- Monorepo, CI and lint rules:
  - no raw styles or visible string literals in UI code;
  - no `Math.random`, `Date.now` or epoch numbers;
  - no coordinates in logs.
- Railway project (EU), environments and buckets.
- **Spike gates** (05 §1.6):
  - S1: map performance in the WebView with a large-game fixture;
  - S2: offline PMTiles inside the shell;
  - S3: native passkey + Apple/Google sign-in;
  - S4: 8-hour background-location battery test;
  - S5: native iOS tab bar over the webview.
- Gallery foundations (04 P0):
  - token pipeline, fonts, icons;
  - message-catalog plumbing and pseudo-locales;
  - the triptych frame and visual-regression CI.
- Catalogs:
  - `@jetlag/rules` with machine-readable question and card catalogs;
  - `content/en/*.json` and `messages/en/*`;
  - `@jetlag/fixtures` generated from them.
- Design research: get the physical game (cards, investigation book) to confirm
  colours and card anatomy ("TC" items in 04).
- You supply the unlock challenge bank; we build the import CLI.

### Phase 1 — Gallery primitives + platform core (weeks 2–8)

- Gallery P1/P1b (primitives, navigation host) → P2 (game atoms, timers, lobby,
  unlock, auth).
- Server:
  - auth (email code, passkey, Apple, Google), sessions, policy layer, oRPC
    contract;
  - WebSocket protocol, event store, actors, scheduler;
  - push, unlock import and verification.
- Client core: local store, outbox, sync, Temporal clock sync. Shells: bridge v1,
  native tab bar, live-update manifest.
- **Milestone M1, accounts & unlock:** on web, iOS and Android.

### Phase 2 — Maps and pre-game (weeks 5–13)

- Map pipeline:
  - borders and exclusion zones;
  - Transitous catalog + OSM transit, station merging, stop patterns;
  - admin levels, POI categories with curation signals;
  - coastline, DEM, validation, versioned artifacts and offline packs.
- Geo engine (`@jetlag/geo`): exact answer computation for every question
  variant, plus condition checks, with fixture-based golden tests.
- Map authoring UI (web-first): curation review queues, category definitions,
  versioning, sandbox preview.
- Room creation, deck builder, invites, lobby with readiness and offline pack
  download.
- **Milestone M2, pre-game:** curate and publish a real map (e.g. Zurich), create
  a room, invite, start.

### Phase 3 — Playable core (weeks 9–17)

- Gallery P3 (feed, delivery states) and P4 (questions, computed answers).
- Rules engine:
  - runs, the three clocks, station lock;
  - questions with computed answers, veto and randomize, repeat costs;
  - draw/keep, hand limit, time bonuses, scoring.
- Feed with resumable media uploads. In-game map with zones, live seekers,
  exact elimination and Map rules.
- Notifications and deadline reminders.
- **Milestone M3, playable core:** a full small game without curses, with an
  offline field test (trains and tunnels).

### Phase 4 — Full base deck and multi-day (weeks 14–21)

- Gallery P5: cards, curses, dice, pause and rest periods.
- All base powerups and the 24 base curses with computed or asserted costs, the
  curse lock, timers, cooldowns and penalty watches.
- Game days with zoned schedules, pause and resume per the settled rules,
  hard-out, corrections and disputes, Android ongoing notification.
- **Milestone M4, base game complete:** a field test of a medium game across
  2 days.

### Phase 5 — Expansion, polish, launch prep (weeks 18–25)

- The expansion entitlement and its 80 cards (Time Traps, percentage bonuses,
  Trickster, Soothsayer…).
- Gallery P6/P7 finished.
- Accessibility audit, outdoor usability tests, a human review pass on all
  copy.
- Load tests, security and privacy checklist (05 §13), observability dashboards,
  deploy-gate drills.
- Store submission and live-update channels. Web Push and PWA install.
- **Milestone M5, public beta.**

### Later (v2+)

SMS sign-in, richer iOS Live Activities, translations, cars/on-foot mode, two seeker
teams, spectator / safety-contact viewer, a self-hosted MOTIS for live
routing, long-term "game memories".

---

## 6. Open questions

You've settled most of the earlier questions. These still need your decision,
roughly in priority order. Each section's own list has defaults for everything
else.

**Product and infra**

1. **Framework:** confirm Svelte + Capacitor 9 (§3). The alternative is
   accepting two map renderers for React Native's native feel.
2. **Deploy outage:** is a 15–60 s outage per server deploy acceptable (with the
   gate, drain and deadline extension)? The alternative is a small connection
   gateway service in v1. (05)
3. **US-headquartered processors with EU data location** (Railway, Tigris):
   acceptable? (05)
4. **Is the product commercial?** This decides whether the public Transitous API
   could ever be used, and affects other data licences. (05 §16)
5. **Map size cap for v1:** the pipeline's resource budget on Railway may not fit
   Japan-scale maps (~8,500 stations). This needs measuring; we may cap or
   offload very large builds. (05)
6. **Physical game for design:** can you supply scans or photos of the cards and
   investigation book, so the colours and card anatomy can be confirmed? Should
   we use the official wordmark or our own name? (04)
7. **Passkey mandatory**, or optional with email-code sign-in as the fallback?
   (05, 03)

**Rules and geo** (01/02 have defaults for each):

8. ~~Hiding spot correction distance and station-distance thresholds~~ (resolved: R14). (Still
   open from your last answers.)
9. The hider isn't at a station when the hiding period ends. Default: they
   declare one, seekers wait up to 5 minutes.
10. Is the zone clipped to the map border and exclusion zones? Default yes.
11. End game detection: does *any* seeker in the zone start it, or *all*
    seekers? How long must they be off transit? (Q-RULE-28)
12. Borderline answers, where the margin is smaller than GPS accuracy: still
    default to the computed answer? (Q-RULE-30)
13. Transit Line question: the whole route, or only stops still ahead?
    Tentacle semantics when the nearest feature is outside the radius.
14. Curses relying on data we don't have (Shrewd Critic's ratings, Unguided
    Tourist's Street View): keep as honor-system, or leave them out of the
    deck by default? Also: leave map-dependent curses out automatically, or only
    flag them? (Q-RULE-29, Q-PROD-5)
15. Post Office curse (requires the hider's home address): leave it out of the
    default deck? Recommended yes.
16. Curse-lock strictness and which curses count as blocking. Default strict.
    (Q-RULE-3/4)
17. What users who haven't unlocked see in the Rules tab (03 proposal: the
    quickstart and glossary, plus everything a game they're in uses).
18. **Curse casting offline:** online-only (01, current default, so the server
    can check costs and the curse lock), or queued so the hider stays usable on
    trains (03's preference)?
19. **iOS Live Activities:** a minimal run Live Activity is now v1, because it
    goes with *When In Use* background sharing (05 §8.1). Confirm its content;
    richer variants stay v2.
20. **Resume countdown:** should there be a 10 s countdown before clocks restart
    after a pause (03), or none (01)?
21. **Off-Railway EU backup provider** for the nightly encrypted copy.
22. **Native passkeys and real Apple/Google sign-in locally:** they need a
    public domain, so the local stack uses email codes and a dev sign-in
    issuer instead. Test them on staging only, or add an opt-in tunnel profile?
    (05 §17.5)
23. **Local S3 server:** which S3-compatible server to run locally (Garage,
    SeaweedFS, versitygw; MinIO's community edition stopped shipping
    binaries and images in 2025). (05 §17.2)
