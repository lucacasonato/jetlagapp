# 06 — Work breakdown

This splits the plan in `PLAN.md` and `plan/00`–`05` into tasks for a team of
engineers. Each task points at the spec sections it implements, says what
"done" means in a way that can be tested, and lists the tasks that must be
finished before it can start.

The work is meant to be done by agents (or engineers) working in parallel,
so nothing here is estimated in time. §1–3 explain how the tasks were cut. §4
has the milestones, §5 the lanes, §6 every task, §7 the waves of parallel work
and the critical path, and §8 the dependency graphs.

## 1. Rules for tasks

- **Size** is scope, not time. S is one focused change, M is one module or
  feature, L is a subsystem slice with several parts that only make sense
  together. Nothing is bigger than L. Anything that looked bigger was split
  along a line where the two halves can be tested separately.
- **Testable on its own.** Every task has a "Done when" that can be checked
  without the tasks that come after it: unit, scenario or property tests for
  rules and geo, API and protocol tests for the server, `stable` status in the
  gallery for components, and E2E against the local stack (05 §17) for
  screens.
- **Hard dependencies only.** "Needs" lists tasks that must be merged before
  this one starts. There are no soft "can start early" dependencies. Where
  starting early mattered, the shared part was pulled out into its own small
  contract task instead (§2). Dependencies implied through another dependency
  are left out, so every edge in the graphs is a direct one.
- **Lanes.** Every task belongs to a lane (§5). One agent session (or
  engineer) owns a lane and works through its tasks in order, so each area's
  context stays in one place. Moving a task to another lane is allowed when that lane is idle, but
  it costs context, so §3 lists the places where that trade was made on
  purpose.

### Definition of done (all tasks)

On top of the task's own "Done when":

- Tests run in CI and pass. Rules and geo changes include property tests where
  the spec has invariants.
- New domain events have visibility rules (`RULES-12`), so seekers can't
  receive hider data by accident. The canary suite (`TEST-02`) stays green once
  it exists.
- No visible strings in code. New copy is added to the message catalogs with
  the key naming from 03 §12.4 in `draft` status. A human reviews and rewrites
  it before release (03 §12.2–12.3).
- UI work only uses `stable` or `beta` gallery components (04 §7.1). If a
  component is missing, it becomes a design-system task first.
- Times use Temporal and the wire formats from 05 §2.6. Distances use the
  game's unit set (V2-2).
- It runs on the local stack (05 §17). Screen tasks add E2E tests for their
  flows.
- If the implementation differs from the plan, the plan section is updated in
  the same PR.

## 2. Keeping dependencies small

Most of the parallelism comes from a few small tasks that fix a contract early,
so other lanes can build against it with fakes instead of waiting for the full
implementation:

| Contract task | What it fixes | Who builds against it |
|---|---|---|
| `RULES-01` | Temporal types, unit and size constants, the `decide`/`evolve` harness, `FakeClock` | Server actors, i18n functions, design system, geo |
| `RULES-12` | The visibility mechanism and projections | Realtime gateway, canary suite |
| `RULES-06` `GeoPort` | The interface the rules engine uses to ask for computed answers and conditions | Geo lane implements it in `SRV-10`. Rules tests use a fake. |
| `SRV-03` | The API contract, error codes, policy layer | Client, auth, maps API, simbot |
| `MAP-01` | Map bundle and layer formats, plus a synthetic map generator | Geo engine, map rendering, spikes, fixtures |
| `CLI-03` | The bridge interface and its schema | Native plugins |
| `TEST-01a` | Typed fixtures from the catalogs | Gallery stories and tests |

Other ways dependencies were cut:

- **Spikes come first and only gate what they affect.** `SPK-S1` gates the
  map components, `SPK-S4` gates location sharing, and so on. A failed spike
  changes one lane, not the whole plan.
- **Room creation and the deck builder are separate** (`SCR-05`, `SCR-05b`).
  The lobby and the game don't wait for the card components.
- **Fixtures come in two steps.** Catalog fixtures (`TEST-01a`) are ready early
  for the gallery. Game-state fixtures (`TEST-01b`) follow once the run
  lifecycle exists.
- **Screens don't wait for the screens before them.** A screen task's E2E
  tests set up their starting state through the API, fixtures and `simbot`
  (`TEST-03`), not by clicking through earlier screens. The answer screen
  doesn't need the ask screen, and the lobby doesn't need room creation.
  Several agents can work on in-game screens at once. They share context
  through the game shell (`SCR-07a`) and the spec, which costs some
  consistency review, but it removes the longest single-file chain in the
  plan.
- **The gallery skeleton doesn't wait for the message compiler.** `DS-02`
  needs only the tokens. Components that render text (`DS-03` on) need
  `I18N-01`.
- **The server can run games before geo is done.** Questions work against a
  fake `GeoPort` until `SRV-10` connects the real geo engine.

## 3. Context vs. speed decisions

Places where a split or a lane move was weighed:

| Decision | Why |
|---|---|
| Location sharing is split by platform (`NAT-04a` iOS, `NAT-04b` Android) | The two implementations share a contract but no code, and need different platform knowledge. Splitting costs little context. |
| Answer computation stays with one engineer across `GEO-03`, `GEO-04`, `GEO-05`, `GEO-06` | They share geometry code and fixture conventions. Splitting them across people would mean constant cross-checking. |
| Base curses are two tasks (`RULES-10a`, `RULES-10b`) in the same lane | Smaller reviewable units. Same engineer, so no context lost. |
| Expansion rules stay in the rules lane | They build directly on the curse framework. Moving them to an idle lane was faster on paper, but the curse lock and cost logic are the most intricate code in the project. |
| Map rendering (`DS-10a`, `DS-10b`) and the in-game map screen (`SCR-08`) are in the geo lane | The same person understands the geometry, elimination and the rendering. That's the hardest part to keep consistent. |
| Map authoring UI (`SCR-04a`, `SCR-04b`) is in the maps lane | It's a thin UI over the pipeline and curation API that the same person builds. |
| Map authoring components (`DS-11`) are in the design-system lane | The maps lane was the longest queue before M2, and the components are generic enough to build without pipeline context. |
| The feed (`SCR-09`), multi-day (`SCR-14`), notifications (`SCR-16`) and run end (`SCR-07b`) are in the client lane | They lean on the outbox, sync and deep-link code the client engineer writes. That frees the screens lane for the question → hand → curse chain, which is on the critical path. |
| Content checking (`I18N-04`–`I18N-06`) is with the product owner | It needs the physical game in hand. An engineer reviews the file format. |

### Decisions needed before tasks start

Some open questions from `PLAN.md` §6 block specific tasks. They should be
settled before the task starts, not during it:

| Decision | Blocks |
|---|---|
| Confirm Svelte + Capacitor 9 (PLAN Q1) | `NAT-01`, `CLI-01`, `DS-02` |
| Local S3 server (PLAN Q23) | `PLAT-03` |
| Hiding-spot correction distance and station-distance thresholds (PLAN Q8) | `RULES-05` |
| Borderline geo answers (PLAN Q12) | `GEO-03` |
| Curse casting offline or online-only (PLAN Q18) | `CLI-02b`, `RULES-13` |
| Live Activity content (PLAN Q19) | `NAT-04a` |
| Deploy outage tolerance (PLAN Q2) | `PLAT-06` |
| Map size cap (PLAN Q5) | `MAP-02` |
| Passkey mandatory or optional (PLAN Q7) | `SCR-01` |


## 4. Milestones

A milestone is reached when its gate tasks, the gate tasks of every earlier milestone, and everything they depend on are done. **Wave** is the earliest wave (§7) in which that can happen.

| Milestone | Meaning | Gate tasks | Tasks included | Wave |
|---|---|---|---|---|
| **M0 Spikes decided** | Every architecture spike passed or has a decided fallback. | `SPK-S1`, `SPK-S2`, `SPK-S3`, `SPK-S4`, `SPK-S5`, `SPK-S6`, `SPK-S7` | 12 | 4 |
| **M1 Accounts and unlock** | Sign up, sign in and unlock on web, iOS and Android against staging. | `SCR-02`, `NAT-06`, `NAT-03`, `PLAT-05` | 41 | 9 |
| **M2 Pre-game** | Curate and publish a real map, create a room, invite, form teams, start. | `SCR-04b`, `SCR-06`, `MAP-08` | 58 | 9 |
| **M3 Playable core** | A full small game without curses, offline field test included. | `SCR-07b`, `SCR-08`, `SCR-09`, `SCR-11`, `SCR-12`, `SCR-16`, `NAT-04a`, `NAT-04b`, `NAT-07a`, `TEST-02` | 96 | 9 |
| **M4 Base game complete** | All base cards, multi-day play and corrections. Two-day field test. | `SCR-13`, `SCR-14`, `SCR-15`, `RULES-14`, `NAT-07b` | 105 | 10 |
| **M5 Public beta** | Expansion, release pipelines, quality gates and store submission. | `SCR-17`, `RULES-15`, `TEST-04`, `TEST-05`, `TEST-06`, `NAT-08`, `NAT-09`, `PLAT-06`, `PLAT-07`, `PLAT-11`, `PLAT-12`, `I18N-02`, `I18N-03`, `SCR-03`, `AUTH-05`, `SRV-12` | 132 | 11 |

## 5. Lanes

Each task belongs to a lane: a stream of related work owned by one agent session (or one engineer), so context stays together. Whoever builds the questions engine also builds powerups and curses. A lane works through its tasks as their dependencies complete. More agents can work in one lane at once by taking tasks from the same wave, at the cost of shared context.

| Lane | Tasks | S / M / L | Waves active |
|---|---|---|---|
| **Platform** | 22 | 10 / 12 / 0 | 1–8 |
| **Rules** | 22 | 6 / 12 / 4 | 2–9 |
| **Server** | 32 | 12 / 18 / 2 | 2–12 |
| **Geo and map rendering** | 13 | 1 / 8 / 4 | 3–9 |
| **Maps and map authoring** | 15 | 4 / 7 / 4 | 2–9 |
| **Design system** | 24 | 3 / 15 / 6 | 2–9 |
| **Client** | 24 | 11 / 11 / 2 | 3–13 |
| **Screens** | 8 | 2 / 4 / 2 | 8–11 |
| **Native A (iOS-leaning)** | 11 | 3 / 7 / 1 | 2–8 |
| **Native B (Android-leaning)** | 12 | 7 / 5 / 0 | 3–11 |
| **Content (product owner)** | 3 | 2 / 1 / 0 | 4–5 |

Total: 186 tasks (61 S, 100 M, 25 L) in 13 waves.


## 6. Tasks

**Size** is scope, not time: S is one focused change, M is one module or feature, L is a subsystem slice with several parts. **Needs** lists the tasks that must be merged before this one starts. **Wave** is the earliest wave the task can run in (§7).


### PLAT — Platform, infra and tooling

| ID | Task | Lane | Size | Spec | Done when | Needs | Wave |
|---|---|---|---|---|---|---|---|
| `PLAT-01` | Monorepo scaffold and CI basics | Platform | S | 05 §12, §10.6 | Workspace with empty packages from 05 §12 builds; `deno task check` and `pnpm check` run format, lint, typecheck and an empty test suite on every PR. | — | 1 |
| `PLAT-13` | Gallery CI under 3 minutes again | Platform | S | Product owner rule: gallery CI < 3 min; firefox step hit its 6-min timeout on #152 and #169 | The firefox (and webkit, if needed) gallery interaction runs are sharded so every gallery job finishes in under 3 minutes on a busy runner, without raising any timeout, measured on three consecutive PR runs. | — | 1 |
| `PLAT-02` | Custom lint rules | Platform | S | 05 §12, §15.6; 04 §7.1 | Lint fails on: visible string literals in UI code, raw colours/sizes/inline styles in screens, `Math.random`/`Date.now`/epoch numbers in `packages/rules` and `server/`, coordinates in log calls. Each rule has a failing and a passing fixture test. | `PLAT-01` | 2 |
| `PLAT-03` | Local stack v1 (web profile) | Platform | M | 05 §17.1–17.3 | `pnpm dev:stack` starts the local S3 server (choice made, 05 open question 20), Mailpit and the api with mkcert TLS on the fixed ports, waits for health checks and seeds. A smoke script does a presigned multipart upload and reads it back with a Range GET. | `SRV-01` | 3 |
| `PLAT-05` | Railway environments | Platform | M | 05 §10.2–10.3, §10.5 | Production and staging environments exist in EU West with the 05 §10.2 topology, volume, buckets, sealed secrets and the web Website. `main` auto-deploys the api to staging and `/readyz` passes. | `SRV-01` | 3 |
| `PLAT-10` | Mobile build CI and signing | Platform | M | 05 §10.6.2 | Tagging a native release builds and signs both apps on GitHub macOS runners with Fastlane (match, App Store Connect API key, Play upload key) and uploads to TestFlight internal and the Play internal track. PRs touching native code get the `needs-binary` label. | `NAT-01` | 3 |
| `PLAT-04` | Local stack with simulators | Platform | M | 05 §17.3–17.4 | `pnpm dev:stack --all` boots an iOS simulator and an Android emulator, installs the mkcert root, sets up `adb reverse`, installs the debug shells and loads the web bundle against the local api. GPX routes play on both. | `PLAT-03`, `NAT-01` | 4 |
| `PLAT-07` | Backups and restore drill | Platform | S | 05 §10.7, §3.1 | Litestream replicates to the backup bucket, Railway volume backups are scheduled, the nightly encrypted off-Railway copy runs. A scripted restore into a fresh staging volume replays to the same state hash. | `PLAT-05`, `SRV-02` | 4 |
| `PLAT-08` | Observability | Platform | M | 05 §9.1–9.3, §9.5 | Traces and OTLP custom metrics from the api reach Railway. Log lines follow the field allow-list. The 05 §9.2 dashboard panels exist. Infra monitors and platform webhooks reach the pager relay (tested with a forced alert). | `PLAT-05` | 4 |
| `PLAT-09` | Client error telemetry (server + web) | Platform | M | 05 §9.1, §9.4 | `POST /v1/telemetry/errors` accepts rate-limited, scrubbed reports. Web JS errors and rejections are captured. Source maps are uploaded at build and stacks resolve on the admin errors page. The scrubbing fuzzer passes. | `SRV-03`, `PLAT-08` | 5 |
| `PLAT-12` | E2E harness | Platform | M | 05 §11.4, §17.6 | `pnpm e2e:web`, `e2e:ios`, `e2e:android` and `e2e:mixed` run a smoke flow against the local stack with the sim clock, Mailpit code reading and a WebAuthn virtual authenticator. CI keeps logs, event log and recordings on failure. | `PLAT-04`, `SRV-04` | 5 |
| `PLAT-06` | Deploy gate and drain | Platform | M | 05 §10.4 | A staging deploy waits for a quiet window, sends `drain`, and clients resume from their last sequence number. Measured outage is recorded. Deadlines are extended for the outage (asserted in a staging drill with a running game). | `PLAT-05`, `SRV-05` | 6 |
| `PLAT-11` | Live-update release pipeline | Platform | M | 05 §1.5 | `web-v*` builds once, deploys the Website, signs and uploads the bundle, and the manifest endpoint serves it per channel and rollout percentage with native-compat filtering. A forced boot failure on a device rolls back within the 10 s boot timeout plus about 3 s (product owner decision: keep the 10 s timeout to avoid wrong rollbacks on slow phones). New-fingerprint error spikes freeze the rollout. | `NAT-02`, `PLAT-09` | 6 |
| `PLAT-11b` | Live-update follow-ups | Platform | S | 05 §1.5; PLAT-11 gaps | The update channel comes from the native shell instead of being baked into the bundle, the rollout freeze also uses the 1%-of-sessions rule and persists its counts, admins are pushed on a freeze, and error symbolication runs on a schedule. | `PLAT-11`, `CLI-01` | 8 |

### SPK — Spikes (architecture gates)

| ID | Task | Lane | Size | Spec | Done when | Needs | Wave |
|---|---|---|---|---|---|---|---|
| `SPK-S1` | Spike S1: map performance in the WebView | Native B (Android-leaning) | M | 05 §1.6 | Large-game fixture meets the S1 criteria on the reference devices, or the fallback decision is written down and the product owner has signed off. | `NAT-01`, `MAP-01` | 3 |
| `SPK-S2` | Spike S2: offline packs in the shell | Native A (iOS-leaning) | M | 05 §1.6, §4.6.6 | A 500 MB pack downloads resumably, verifies, and GL JS reads it through the native scheme handler with Range support at ≥ 30 fps offline. Same pack works on the web via OPFS. | `NAT-01`, `MAP-01` | 3 |
| `SPK-S3` | Spike S3: native passkeys and social sign-in | Native B (Android-leaning) | S | 05 §1.6 | Passkey register/sign-in on iOS 18 and Android against a staging RP ID, the same passkey works on the web, and Apple/Google ID tokens are obtained natively. | `NAT-01` | 3 |
| `SPK-S4` | Spike S4: 8 h background location soak | Native A (iOS-leaning) | M | 05 §1.6, §8.1 | *When In Use* only, iOS 18 and 27 and Android: 8 h pocket test meets the gap and battery criteria, or the fallback is decided. | `NAT-01` | 3 |
| `SPK-S5` | Spike S5: native tab bar over the WebView | Native A (iOS-leaning) | S | 05 §1.4, §1.6 | No layout jump on show/hide or keyboard, correct glass over web content, no visible chrome lag on tab switch, correct safe areas on iPad and landscape. Or the web tab bar fallback is chosen. | `NAT-01` | 3 |
| `SPK-S6` | Spike S6: live-update round trip | Native B (Android-leaning) | S | 05 §1.5–1.6 | A signed bundle from a bucket applies on cold start through our manifest, a forced boot failure rolls back, an incompatible bundle is never offered. | `NAT-01` | 3 |
| `SPK-S7` | Spike S7: Temporal and MF2 runtime in WebViews | Client | S | 05 §1.6, §2.6, §15.3 | Rules output and locale-free MF2 messages are identical on iOS 18 WKWebView (polyfill), current iOS, Android WebView and Deno, and compiled messages equal the reference runtime in each engine. Locale-formatted text may differ per platform. | `NAT-01`, `I18N-01` | 4 |

### RULES — Rules engine (`@jetlag/rules`)

| ID | Task | Lane | Size | Spec | Done when | Needs | Wave |
|---|---|---|---|---|---|---|---|
| `RULES-01` | Rules foundations | Rules | M | 01 §0.1–0.2, §0.5, §2.1, §8.4; 05 §2.6 | Temporal types and Zod codecs (ISO 8601 / RFC 9557), size and unit constant tables, seeded RNG with commit/reveal, the `decide`/`evolve`/`nextDeadlines` harness and a `FakeClock` exist with unit and property tests. No `Date`/epoch use (lint). | `PLAT-01` | 2 |
| `RULES-02` | Question catalog data | Rules | M | 01 §4.1–4.5 | All 80 questions with per-size availability, both unit value sets, answer types, costs, deadlines and preconditions are typed data. Tests check counts per size (58/71/80) and repeat-cost multiplication. | `RULES-01` | 3 |
| `RULES-03a` | Base card catalog and deck composition | Rules | M | 01 §5.1–5.4, §5.6 | All 100 base cards with S/M/L values, cost and effect taxonomy and blocking classification are typed data. Deck builder logic (counts, removals, ratio, map-driven advisories) is tested. | `RULES-01` | 3 |
| `RULES-04` | Game lifecycle, clocks, pauses and game days | Rules | L | 01 §2.3, §2.8, §3.1–3.2, §3.7–3.8; 00 V2-13 | Game, pause and game-day state machines and the three clocks follow the what-pauses-what matrix. Resume needs the pauser plus one member per side or a confirmed host force-resume. Game-day start by host or one confirmation per team. Hard-out ends the game. Each transition has scenario tests on the `FakeClock`. | `RULES-01` | 3 |
| `RULES-12` | Visibility rules and projections | Rules | M | 01 §9; 05 §4.5, §11.3 | Exhaustive `Record<EventType, Visibility>` and per-viewer-class projections exist. A new event type without a rule fails to compile. Every later rules task adds its entries. | `RULES-01` | 3 |
| `RULES-03b` | Expansion card catalog data | Rules | S | 01 §5 | All 80 expansion cards are typed data with the same schema. Combined-deck composition tests pass. | `RULES-03a` | 4 |
| `RULES-05` | Run lifecycle | Rules | M | 01 §2.4, §3.3, §3.9, §1.4 | Hiding order, hiding period, station declare and lock, seeking start (hider clock starts here, V2-3), end-game start from the detection event, found claim and dispute, planning break and rotation all pass scenario tests. | `RULES-04` | 4 |
| `RULES-03c` | Balanced expansion preset per R13 | Rules | S | PLAN R13; 01 §5.6 | The balanced preset keeps 12 base curses and 24 expansion curses (about 25% curses), both chosen by the R13 filter, with tests for the resulting ratio. | `RULES-03b` | 5 |
| `RULES-05b` | Hiding-spot correction, station flags and run outage grace | Rules | S | PLAN R14, R15; 01 §3, §8.2 | `CorrectHidingSpot` works once per run within 30 m and inside the zone, station distance warns at 150 m and audit-flags at 300 m, and the run machine handles the outage-grace intent for found-claim auto-confirm only. Scenario tests cover each. | `RULES-05`, `SRV-04` | 5 |
| `RULES-06` | Questions engine | Rules | L | 01 §2.5, §3.4, §4.3–4.8 | Ask validation (one pending, disabled reasons, repeat cost), deadlines with reminders at T−2 min, T−30 s, T+0 and every 2 min, overdue pausing the hider clock, computed/asserted/human answers through a `GeoPort` interface, veto and randomize, two-phase thermometer, null and cannot-answer. Scenario tests use a fake `GeoPort`. | `RULES-02`, `RULES-05` | 5 |
| `RULES-07` | Deck, hand, rewards and scoring | Rules | M | 01 §6, §7 | Shuffle and draw-keep offers, hand limit with forced overflow, reward modifier order, settlement and the exact score formula order, winner and tie rules pass tests, including Duplicate at round end. | `RULES-03a`, `RULES-05` | 5 |
| `RULES-03d` | Catalog values for numbers still literal in content | Rules | S | 01 §0.6; 00 V2-6 | The card and question catalogs hold the values content currently states literally (high-speed rail speeds, Cairn and Runner durations, coastline width, zoom factors, Tiny/Prosperous Home percentages, Impenetrable Fog duration), content binds them as MF2 arguments, Blind Wanderer gets its own condition arguments, and `KNOWN_LITERAL_UNITS` shrinks to prose examples only. | `I18N-06` | 6 |
| `RULES-08` | Powerups and the Move window | Rules | M | 01 §2.7, §5.3, §6.5 | Veto, randomize, discard/draw, expand, duplicate and Move (window state machine, hider clock paused, seekers frozen, station reveal, pending deadline frozen) pass tests. | `RULES-06`, `RULES-07` | 6 |
| `RULES-09` | Curse framework | Rules | L | 01 §2.6, §3.5, §5.4 | Curse state machine, all casting-cost types (discards, minutes of time bonuses, evidence, computed or asserted conditions via ports), the curse lock, timers, cooldowns, clear conditions, penalty watches and next-question constraints work with two reference curses. | `RULES-06`, `RULES-07` | 6 |
| `RULES-10a` | Base curses: question-gating and next-question | Rules | M | 01 §5.5 | Every base curse that blocks questions until cleared or constrains the next question is implemented with its edge cases from 01 §10. | `RULES-09` | 7 |
| `RULES-10b` | Base curses: timed, run-scoped and penalty | Rules | M | 01 §5.5 | Every remaining base curse (timed restrictions, rest-of-run effects, penalty watches, reward modifiers) is implemented and tested. | `RULES-09` | 7 |
| `RULES-11a` | Expansion non-curse cards | Rules | M | 01 §5, §3.6, §7.1 | Time traps (growth on the hider clock, pass-through award), percentage bonuses, Discard Me, Nothing, Draw 2 Expand 2 and Discard 3 Draw 4 pass tests including scoring. | `RULES-08`, `RULES-03b` | 7 |
| `RULES-11b` | Expansion curses | Rules | L | 01 §5.5, §4.8 | All expansion curses are implemented, including Trickster (uniform marker, run-end reveal), Soothsayer, Gilded Inquiry, Void/Chasm, Untethered Spirit (tracker reversal), Long Shot (station reveal), Seventh Seal and Tiny/Prosperous Home. | `RULES-09`, `RULES-03b` | 7 |
| `RULES-13` | Corrections, disputes and late intents | Rules | M | 01 §8.3, §8.5–8.6 | Corrections as replacing events with approval, disputes, audit trail, receipt-time judging, the queued/online-only intent classes and stale-location downgrades pass tests. | `RULES-09` | 7 |
| `RULES-11c` | Remaining expansion curse effects | Rules | S | 01 §5.5, §2.5 | 5-Minute King, Prophet and Empty Mind work through new deck operations (remove from deck, reorder the top, search and pick), and Sniper ends the run as sniped with the right scoring; the server's CurseConditionPort adapter (constraint, seekerCentroid) is implemented on the geo engine, SRV-10's `availableLayers` reads MAP-05's `layerStates` from the bundle (the `TODO(MAP-05)`), and the server's TimeTrapPort adapter wraps geo `detectPassThrough` (seeker samples filtered by `since`). | `RULES-11b`, `RULES-11a`, `SRV-10`, `MAP-05`, `GEO-07` | 8 |
| `RULES-14` | Base edge cases and simulated games | Rules | M | 01 §10 | All base-game edge cases from 01 §10 are scenario tests. A seeded simulator plays 1,000 random full games without invariant violations. | `RULES-08`, `RULES-10a`, `RULES-10b`, `RULES-13` | 8 |
| `RULES-15` | Expansion edge cases | Rules | S | 01 §10 | Expansion edge cases are scenario tests and the simulator includes the expansion deck. | `RULES-11a`, `RULES-11b`, `RULES-14` | 9 |

### GEO — Geo engine (`@jetlag/geo`)

| ID | Task | Lane | Size | Spec | Done when | Needs | Wave |
|---|---|---|---|---|---|---|---|
| `GEO-01` | Geo foundations and bundle reader | Geo and map rendering | M | 02 §4.2.1, §8; 05 §2.5 | Geodesic distance, exact paired unit value sets, spatial indexes, map bundle reader for the MAP-01 format and the `FIX_MAX_AGE`/`FIX_MAX_ACCURACY` usability check, with unit tests and deterministic results across Deno and browsers. | `RULES-01`, `MAP-01` | 3 |
| `GEO-02` | Geo golden fixtures and benchmarks | Geo and map rendering | M | 02 §4.2; 05 §11.7 | A synthetic test map with hand-computed expected answers for every question variant, boundary and tie case, plus benchmarks on the large-game fixture. | `MAP-01` | 3 |
| `GEO-03` | Answers: radar, thermometer, measuring, admin divisions | Geo and map rendering | M | 02 §4.2; 01 §4.4 | These variants match the golden fixtures, including ties, boundaries, null answers, sea level from the bundled DEM and borderline flags. | `GEO-01`, `GEO-02` | 4 |
| `GEO-04` | Answers: nearest-feature matching, landmass, streets, transit, tentacles | Geo and map rendering | L | 02 §4.2, §4.8; 01 §4.4 | Remaining matching variants and tentacles match the golden fixtures, and every answer returns its explanation data for `AnswerExplanationVisual`. | `GEO-03` | 5 |
| `GEO-05` | Curse conditions and classifiers | Geo and map rendering | M | 02 §5.4–5.6 | Computable curse conditions from 02 §5.5, on/off-transit and in-zone classifiers, end-game detection with debounce, U-Turn next station and time-trap pass-through match fixtures. | `GEO-03` | 5 |
| `GEO-06` | Seeker elimination engine | Geo and map rendering | L | 02 §4.1, §4.3–4.5 | In a Web Worker, station-level elimination from public answers (per-constraint overlap, strict mode after end game, implicit constraints) and mask polygons match fixtures. It never takes hider data as input (type-level). | `GEO-04` | 6 |
| `GEO-07` | Layer file readers for the geo engine | Geo and map rendering | M | 02 §2.5; 05 §2.5 | `@jetlag/geo` reads the pipeline's FlatGeobuf layer files, the street file and the Terrarium PMTiles DEM into the `AnswerMap` the answer engine uses, with tests against fixture artifacts produced by the map pipeline. | `GEO-04`, `MAP-04b` | 6 |

### MAP — Map pipeline and authoring backend

| ID | Task | Lane | Size | Spec | Done when | Needs | Wave |
|---|---|---|---|---|---|---|---|
| `MAP-01` | Map artifact contract and synthetic map generator | Maps and map authoring | M | 02 §1.1, §2.5–2.6 | Schemas for the map bundle, layer files and manifest are published in a package, with a generator that emits a synthetic map (small and Japan-scale) in that format. | `PLAT-01` | 2 |
| `MAP-02` | Pipeline skeleton and job protocol | Maps and map authoring | M | 02 §2.1, §2.4; 05 §10.6.1 | The pipeline container runs a build job from the api's request, streams progress, caches extracts, writes content-addressed artifacts to S3 and produces a basemap extract. Runs locally against the local S3. | `MAP-01`, `PLAT-03` | 4 |
| `MAP-03` | Transit layer | Maps and map authoring | L | 02 §1.5–1.7, §2.9 | From the Transitous catalog snapshot and OSM routes: GTFS fetched from publishers, stations merged, stop patterns built, author overrides re-applied on rebuild. Station counts are checked on two real regions. | `MAP-02` | 5 |
| `MAP-04a` | Admin divisions and POI categories | Maps and map authoring | L | 02 §1.8–1.10, §2.3 | Per-map admin level rule lists and every question/curse category with tag mapping and curation signals (OSM, Wikidata, Overture) are built, with review-queue candidates flagged. | `MAP-02` | 5 |
| `MAP-04b` | Coastline, water, DEM, streets and borders | Maps and map authoring | M | 02 §2.3, §2.5 | Coastline by morphological opening, water bodies, the DEM tile set, named streets and border/exclusion clipping are built as layer artifacts. | `MAP-02` | 5 |
| `MAP-07` | Offline map packs | Maps and map authoring | M | 02 §7.4 | Each published version gets a pack (basemap extract, all layers, bundle) with manifest, size estimate and delta updates between versions. | `MAP-02` | 5 |
| `MAP-04c` | Remaining map layers and feature index | Maps and map authoring | M | 02 §2.3–§2.6 | Landmass and admin_border_1/2 layers, the coastline ±20% review segments, the per-station feature_index (distances and elevation extrema), the body-of-water review queue, and builds no longer fail on regions without railway stations (MAP-02 `countRailStations`). | `MAP-03`, `MAP-04a`, `MAP-04b` | 6 |
| `MAP-05` | Validation report and question availability | Maps and map authoring | S | 02 §1.11 | Each build produces the validation report, per-question availability (`available`/`alwaysNull`/`disabled` with reason) and deck advisories. | `MAP-03`, `MAP-04a`, `MAP-04b` | 6 |
| `MAP-06a` | Drafts, publish, versions and sharing API | Maps and map authoring | M | 02 §1.12 | Draft autosave and undo, publish with changelog into an immutable version, sandbox rooms, sharing, forking and room pinning work through the API with entitlement checks. | `AUTH-04`, `MAP-02` | 6 |
| `MAP-04d` | Metro line layer and layer validation | Maps and map authoring | S | 02 §2.3–§2.6, §1.11 | The metro_line layer files and `metro_line:<id>` nearest entries in the feature index are built; MAP-05's `buildFacts` reports empty layers separately from layers not built (its `TODO(MAP-04c)`); coastline and body-of-water review counts appear as validation warnings. | `MAP-04c`, `MAP-05` | 7 |
| `MAP-06b` | Curation API | Maps and map authoring | M | 02 §1.9–1.10 | Review queues, accept/reject in bulk, add/rename/merge/split features, category definitions and per-feature provenance work through the API and survive a rebuild. | `MAP-06a`, `MAP-03`, `MAP-04a` | 7 |
| `MAP-08` | Real fixture map | Maps and map authoring | S | 05 §17.2 | One small real city map is built end to end, curated and published to `@jetlag/fixtures` for local and CI use. | `MAP-05` | 7 |
| `MAP-06c` | Curation API follow-ups | Maps and map authoring | S | 02 §1.9–1.10; MAP-06b gaps | Coastline and body-of-water review decisions are applied by the physical pipeline, the "new since vN" queue exists, station bulk tools (remove by route, by border distance, by departures per day) work through the API, and decisions with an unknown category are rejected instead of ignored. | `MAP-06b` | 8 |

### SRV — Server runtime and API

| ID | Task | Lane | Size | Spec | Done when | Needs | Wave |
|---|---|---|---|---|---|---|---|
| `SRV-01` | Server skeleton and driver interfaces | Server | M | 05 §2.1–2.3, §17.1 | Deno HTTP server with config validation (local drivers refused in production), health and readiness, structured logging, OTel init, and the `BlobStore`, `Mailer`, `PushProvider`, `IdentityProvider`, `Clock` interfaces with local drivers. | `PLAT-01` | 2 |
| `SRV-02` | SQLite storage and event store | Server | M | 05 §3.1–3.3 | `main.db` and `ephemeral.db` with migrations, an append-only event store with snapshots, and migration tests from an empty and a seeded database. | `SRV-01` | 3 |
| `SRV-03` | API contract, policy layer, errors and idempotency | Server | M | 05 §4.1–4.3, §4.5 | `@jetlag/api` oRPC contract with generated OpenAPI, RFC 9457 errors with codes and params only, required `Idempotency-Key`, and a policy declaration on every route (a route without one fails to build). | `SRV-01`, `RULES-01` | 3 |
| `SRV-04` | Game actors, scheduler and sim clock | Server | M | 05 §2.3 | One actor per game as single writer, load by snapshot and replay, timers rebuilt from the log on boot, `--clock=sim`, and deadline extension after downtime. A kill-and-restart test resumes a game with identical timers. | `SRV-02`, `RULES-01` | 4 |
| `SRV-07a` | Media upload API | Server | M | 05 §3.4 | Presigned single and multipart uploads, hash commit before upload, `ListParts` resume and complete work against the local S3, including an interrupted-at-50% test. | `SRV-03`, `PLAT-03` | 4 |
| `SRV-05` | Realtime gateway | Server | L | 05 §4.4 | WebSocket hello and auth, subscribe with server-chosen viewer class, dense per-stream sequences, resume and HTTP catch-up, heartbeats, drain and location frames, with protocol tests. | `SRV-03`, `SRV-04`, `RULES-12` | 5 |
| `SRV-07b` | Media worker | Server | M | 05 §3.4 | Images, video and voice messages are processed (metadata stripped, AAC voice with waveform), the hash is verified, and retention deletion runs. A fixture with GPS EXIF comes out clean. | `SRV-07a` | 5 |
| `SRV-08` | Push service and notification rendering | Server | M | 05 §7; 03 §7.2 | APNs, FCM, Web Push and local drivers, the token registry, and server-rendered notifications from the catalog per recipient locale. A test asserts no hider-sensitive data in any seeker-bound payload. | `SRV-04`, `I18N-01` | 5 |
| `SRV-06` | Rooms, teams, invites and lobby | Server | M | 03 §4.2–4.4; 05 §4.2 | Room CRUD and settings, team assignment, invite links, QR tokens and join codes, readiness checks, entitlement checks and game start with the hiding order work through the API. | `SRV-05`, `RULES-04`, `AUTH-04` | 6 |
| `SRV-09` | Location ingest and fan-out | Server | M | 05 §8.2–8.3; 02 §6 | Batched uploads, freshness, short retention, fan-out only to allowed viewers, no broadcast during pauses and rest, gap detection with a resume push. | `SRV-05` | 6 |
| `SRV-10` | Server geo integration | Geo and map rendering | M | 05 §2.5; 01 §4.7 | Per-version in-memory indexes load on demand, the rules `GeoPort` is implemented with the geo engine, and computed answers and conditions are logged with inputs for replay. | `SRV-04`, `GEO-04`, `GEO-05`, `RULES-06` | 6 |
| `SRV-11` | Feed and chat backend | Server | M | 03 §6; 05 §4.2 | Channels, text with the markdown subset, media, voice and location messages, reactions, edits and deletes, read and played markers and the Zipped Lip soft block work through the API and realtime. | `SRV-05`, `SRV-07a` | 6 |
| `SRV-12` | Admin CLI | Server | S | 05 §6.6 | Unlock bank import (validate, dry run, diff), game replay and seed verification work against staging. | `AUTH-04`, `SRV-04` | 6 |
| `SRV-14` | Postmark mailer driver | Server | S | 05 §5.3; product owner decision (Postmark) | A `MAIL=postmark` Mailer driver sends sign-in codes, magic links and account emails through Postmark's API with a server token from a sealed Railway variable, message streams for transactional mail, bounce and error handling, and no addresses or codes in logs; staging and production use it, and the deploy docs list the domain verification steps for the product owner. | `AUTH-02`, `AUTH-05` | 6 |
| `SRV-14b` | Brevo mailer driver | Server | S | 05 §13 P3; product owner decision (Brevo replaces Postmark) | A `MAIL=brevo` driver replaces the Postmark driver: sign-in codes, magic links and account emails go through Brevo's transactional API (EU) with the same guarantees as SRV-14 (no tracking, retries, permanent failures logged with a keyed hash only, config validation); railway.ts and deploy/railway/mail.md switch to Brevo, and the Postmark driver is removed. | `SRV-14` | 7 |
| `SRV-13` | Game runtime integration | Server | L | 05 §2.5, §4.2–4.4, §8, §10.4; 01 §8 | The server runs games on the full play machine: a GameDefinition with the cards, questions, curses and time-trap ports (geo adapters from SRV-10/RULES-11c), outage grace, correction refold with RescoreRuns, and a stateSchemaVersion bump; the realtime gateway uses the real session verifier and room membership; location ingest, the feed, push (with the foreground check) and the media worker's ready hook are constructed in main.ts; `GET /v1/games/{id}/view` serves the per-viewer state for resync; and the PLAT-06 deploy drill passes on staging with a running game. | `SRV-06`, `SRV-07b`, `SRV-09`, `SRV-11`, `RULES-13`, `RULES-11c`, `PLAT-06`, `AUTH-02` | 9 |
| `SRV-15` | Load-test cleanup and location fan-out index | Server | S | TEST-04 findings | An audited admin command ends games in bulk (for load-test cleanup on staging), and RealtimeGateway location fan-out uses an index from game to sockets instead of scanning every connection per batch, with a benchmark showing the gain at 12,000 sockets. | `TEST-04` | 9 |
| `SRV-13b` | Game runtime follow-ups | Server | M | 05 §4, §10.4; 01 §8; SRV-13 gaps | The server runs DetectEndGame and CheckAssertedAnswer, pins resumeFixes into Pause and EndGameDay, fills the run clock's hider bonuses, honours room-chosen position retention, releases the geo map lease at game end, streams map.build.progress to the map author, and `game.rule_violation` has a catalog message. | `SRV-13` | 10 |
| `SRV-16` | Map version access route for clients | Server | S | 05 §4.6.6; SCR-07a finding (unowned) | `GET /v1/map-versions/{id}/access` returns short-lived, scoped URLs for a map version's bundle files (stations, layers, tiles) to members of a room pinned to that version and to the map's owner, served from the maps bucket, with tests; the web app's station list and SCR-08 use it instead of the preview-server shim. | `SRV-13`, `MAP-06a` | 10 |
| `SRV-13c` | Log position on stream items for corrections | Server | S | CLI-04c finding; 05 §4 | Stream items carry an optional log position (the game log seq) only for viewers who already receive non-redacted CorrectionApplied targets (the hider team stream and revealed items), never in a way that lets seekers or spectators count hidden events; the canary suite checks this; contract, wire, catch-up pages and /view include it. | `SRV-13b` | 11 |
| `SRV-13d` | Second game on a map fails with map_unavailable | Server | S | NAT-07c finding | Reproduce and fix: on one stack, starting a second game on the same map after (or while) another game runs fails with room.map_unavailable; games on the same map version can run concurrently and back to back, with a test covering both. | `SRV-13b` | 11 |

### AUTH — Accounts, auth and unlock

| ID | Task | Lane | Size | Spec | Done when | Needs | Wave |
|---|---|---|---|---|---|---|---|
| `AUTH-01` | Accounts and sessions | Server | M | 05 §5.4, §5.6 | Users with display name and avatar, opaque access tokens, rotating refresh tokens, per-device sessions and revocation pass API tests. | `SRV-02`, `SRV-03` | 4 |
| `AUTH-02` | Email code and passkeys | Server | M | 05 §5.3, §5.5 | Email verification code (magic-link fallback) through the mailer drivers, then passkey registration and sign-in with SimpleWebAuthn, with rate limits. Tested with Mailpit and a virtual authenticator. | `AUTH-01`, `I18N-01` | 5 |
| `AUTH-03` | Apple and Google sign-in | Server | M | 05 §5.3, §17.4 | Apple and Google ID tokens are verified with `jose`, accounts are created without automatic linking, and the dev OIDC issuer works locally. | `AUTH-01` | 5 |
| `AUTH-04` | Unlock and entitlements | Server | M | 05 §6 | Bank import format and validation, keyed hashing, challenge issuance, attempts and lockout, and base/expansion entitlements in the policy layer. | `AUTH-01` | 5 |
| `AUTH-05` | Account deletion and export | Server | S | 05 §5.6 | Deletion removes or anonymises all personal data and media. Export returns a complete archive. Tested end to end. | `AUTH-01`, `SRV-07a` | 5 |
| `AUTH-06` | Admin roles and step-up auth | Server | M | 05 §5.4, §6.6 | Admin scopes come from `admin_users` instead of the hardcoded empty list; sensitive actions (account deletion, admin routes) require a recent sign-in (passkey or email code within 5 minutes); and the admin CLI signs in with a device-code flow instead of a pasted token. The AUTH-04 unlock routes and SRV-12 game routes work on staging with a real admin. | `AUTH-02`, `AUTH-04`, `AUTH-05` | 6 |

### I18N — Strings and content

| ID | Task | Lane | Size | Spec | Done when | Needs | Wave |
|---|---|---|---|---|---|---|---|
| `I18N-01` | MF2 compiler, runtime and custom functions | Client | M | 05 §15.2–15.3; 00 V2-6 | Catalog JSON is validated with `messageformat` 4.1 and compiled to typed functions with the small runtime. `:jl:duration`, `:jl:distance` (paired unit values, never converted) and `:jl:datetime` (Temporal, room time zone) pass golden tests against the reference runtime on Deno and in the browser. | `RULES-01` | 3 |
| `I18N-02` | Catalog tooling and release gate | Platform | M | 05 §15.6–15.8; 03 §12 | Per-message review status is tracked, release builds fail on any reachable unapproved message, unused/missing keys fail CI, `en-XA` and `ar-XB` pseudo-locales build, and `messages/VOICE.md` exists with the reviewer checklist. | `I18N-01` | 4 |
| `I18N-04` | Game content files: questions and base cards | Content (product owner) | M | 01 §0.6, §4, §5; 03 §12.1 | `content/en/` holds every base question and card text keyed by catalog ID, checked against the printed game (01 Q-CAT items closed or listed). CI fails if a catalog ID has no content or content has no ID. | `RULES-02`, `RULES-03a`, `I18N-01` | 4 |
| `I18N-05` | Rules articles content | Content (product owner) | S | 03 §2.4; 01 §0.6 | Rule chapters for the Rules tab exist as content files with size- and unit-aware placeholders, rendered in a test page. | `I18N-01` | 4 |
| `I18N-03` | Native string generation | Native B (Android-leaning) | S | 05 §15.4 | The lint-enforced MF2 subset generates `Localizable.xcstrings`, `InfoPlist.xcstrings` and `strings.xml`. A message outside the subset fails lint. Generated files build in both shells. | `I18N-02`, `NAT-01` | 5 |
| `I18N-06` | Expansion content files | Content (product owner) | S | 01 §5; 03 §12.1 | Every expansion card text and clarification exists in `content/en/` keyed by catalog ID, checked against the printed expansion. | `RULES-03b`, `I18N-01` | 5 |

### DS — Design system and gallery (`@jetlag/ui`)

| ID | Task | Lane | Size | Spec | Done when | Needs | Wave |
|---|---|---|---|---|---|---|---|
| `DS-01` | Tokens, themes, fonts and icons | Design system | M | 04 §2, §2.11–2.12 | DTCG tokens build to CSS, TS, Swift and Kotlin, light/dark/sunlight themes pass the contrast checks, fonts and the icon pipeline (category hexagons, card icons) are in place. | `PLAT-01` | 2 |
| `DS-02` | Gallery app and its CI | Design system | M | 04 §3.4, §6 | Storybook in `apps/gallery` with the iOS/Android/web triptych, theme, locale (incl. pseudo), RTL and font-scale toggles, status metadata, and visual-regression and a11y checks in CI. | `DS-01` | 3 |
| `DS-03` | Foundations and providers | Design system | M | 04 §5.1, §4.7 | Theme, look, game-context (units, time zone) and messages providers, `Msg` types, Text, Icon, layout primitives, Surface, Pressable, Announcer and formatters, each `stable` in the gallery. | `DS-02`, `I18N-01` | 4 |
| `DS-04a` | Primitives: actions and inputs | Design system | M | 04 §5.2 | Every 04 §5.2 component reaches `stable` (all states, three looks, themes, RTL, font scale, a11y). | `DS-03` | 5 |
| `DS-04b` | Primitives: display, feedback and containers | Design system | L | 04 §5.3 | Every 04 §5.3 component, including Sheet with detents, Dialog, Toast, Banner, Menu and EmptyState, reaches `stable`. | `DS-03` | 5 |
| `DS-10a` | Map surface, base layers and markers | Geo and map rendering | L | 04 §5.7; 02 §7 | MapSurface on MapLibre GL JS with the PMTiles protocol and token-driven styles, player (stale tiers), station, zone, POI, admin and transit layers, legend, layer toggle and controls reach `stable` on the fixture map. | `DS-03`, `SPK-S1` | 5 |
| `DS-04c` | Remaining 04 §5.3 components | Design system | M | 04 §5.3 | FlowStepper, FullScreenTakeover, CoachMark, RulesSnippet, MediaViewer, ReturnToGameBar, LocationSharingPill and QrScanner reach beta with stories and interaction tests, and DS-04b's internal ActionButton and GlyphButton stand-ins are replaced by DS-04a's Button and IconButton. | `DS-04a`, `DS-04b` | 6 |
| `DS-05` | Navigation host components | Design system | M | 04 §3.5; 05 §1.4 | TabBar (with native-chrome placeholder), NavigationBar, TopBar, StackScreen with interactive swipe-back, BackHandler, AppShell and Sidebar reach `stable` in all three looks. | `DS-04b` | 6 |
| `DS-06` | Game atoms, time, lobby and onboarding components | Design system | L | 04 §5.4–5.5 | SizePill, DynamicUnit, ZonedTime, Countdown and TimerChip (clock basis), RunClock, team and player components, LobbyTeamBoard, InviteQR, UnlockChallenge, PermissionPrimer, auth components and sync/connection indicators reach `stable`. | `DS-04a`, `DS-04b`, `TEST-01a` | 6 |
| `DS-10b` | Map overlays | Geo and map rendering | M | 04 §5.7; 02 §4.5, §4.8 | Question geometry overlays, EliminationMask and AnswerExplanationVisual reach `stable` with fixture geometry. | `DS-10a` | 6 |
| `DS-11` | Map authoring components | Design system | L | 04 §5.7; 02 §1 | Border and exclusion editors, StationCurator, curation queue items, provenance, bulk actions, category definition editor, publish dialog, sandbox controls, version diff and build progress reach `stable`. | `DS-10a`, `DS-04a` | 6 |
| `DS-06b` | Room summary components | Design system | S | 04 §5.4 | RoomSettingsSummary, HidingOrderList and RoomCard reach beta with stories, interaction tests and axe coverage, and the Apple and Google sign-in buttons use the providers' official marks once those assets are added. | `DS-06` | 7 |
| `DS-07` | Feed components | Design system | L | 04 §5.6 | Feed list, message bubbles, media and voice messages, VoiceRecorder, location pins, system events, rich-card shell, reactions, Composer, attachments, DeliveryStatus, OutboxSheet and upload progress reach `stable`. | `DS-06` | 7 |
| `DS-08` | Question and computed-answer components | Design system | L | 04 §5.6, §5.9 | Question tiles, catalog, composer with the "uses" block, QuestionCard in every state, AnswerControls modes, ComputedAnswerPanel, provenance, Trickster and stale flags, history, ActiveStrip and MapRulesView reach `stable`. | `DS-06`, `TEST-01b` | 7 |
| `DS-09` | Card, curse, dice and pause components | Design system | L | 04 §5.6, §5.9 | HiderCard, DrawKeepPicker, HandTray, deck and discard, CurseCard, CurseCastFlow, PowerupPlayFlow, EvidenceCapture, DiceRoller, CoinFlip, PauseOverlay, RestPeriodScreen and GameDayTimer reach `stable`. | `DS-06`, `TEST-01b` | 7 |
| `DS-12` | Scoring and results components | Design system | M | 04 §5.6 | ScoreBoard, RunSummary with ScoreBreakdown, RunTimeline and the celebration motion reach `stable`. | `DS-06`, `TEST-01b` | 7 |
| `DS-13a` | Content bugs, text wrapping and keyboard-only focus | Design system | M | plan/reviews/2026-12-24-storybook.md (Content bugs, Shared causes 2 and 5) | Every content bug in the review is fixed (UnlockChallenge param, generic passkey wording, official sign-in logos and Google-first order on Android, calm resend countdown, no mail-app button on web, Countdown copy order, working CoachMark action); UI text is never hyphenated and emails, URLs and codes wrap without inserted hyphens; narrow layouts reflow instead of breaking words; the focus ring shows only for keyboard focus, never on click, tap, overlay open or programmatic heading focus. | `DS-09`, `DS-12` | 8 |
| `DS-13b` | Pressable and buttons per platform | Design system | M | plan/reviews/2026-12-24-storybook.md (Shared cause 1 (Pressable), Buttons) | Pressable gives iOS a soft dim with no corner change and Android a spring-animated corner morph that fires on every tap from the real pill radius, with ripple and hover layers that fill every shape; it exposes a state-layer primitive other components can use; every item under Buttons is fixed, including HoldToConfirm as a hold on desktop and a swipe-to-confirm slider on iOS and Android, the two-step destructive button, button groups per platform, the toggle IconButton and no FAB on iOS. | `DS-09`, `DS-12` | 8 |
| `DS-13c` | Fields per platform | Design system | M | plan/reviews/2026-12-24-storybook.md (Shared causes 3 and 4 for fields, Fields) | Every item under Fields is fixed: hover states, no outline through the Android floating label, stable heights, per-platform search (iOS grey fill with Cancel; Android filled bar with back arrow, clear and placeholder), Select dropdown anchored to the field, DateTimePicker and DurationInput usable at phone width with native pickers on iOS. | `DS-09`, `DS-12` | 8 |
| `DS-14` | Card styling, mobile carousels and draw animation | Design system | M | Product owner feedback 2026-12-25; reference https://www.lifack.ch/cards/ (layout cues only, no assets) | Cards follow the physical game's layout cues (5:7 portrait, white face, heavy all-caps title, icon area, body text, S/M/L chips for size-dependent values, casting cost at the foot) with our own icons; the hand and the draw/keep picker use a swipeable carousel with readable full-size cards on phones instead of a 2×2 grid; drawing from the deck plays a card flip; reduced motion and screen readers get equivalents. | `DS-09` | 8 |
| `DS-15` | Design pass on merged components | Design system | M | Product owner feedback 2026-12-25; plan/reviews/2026-12-24-storybook.md | An Opus design reviewer has screenshotted and reviewed every story from DS-05, DS-06b, DS-07, DS-08 and DS-09 (outside the cards DS-14 owns) and fixed spacing, density, hierarchy and platform fidelity; the dice roll and coin flip look and move realistically with reduced-motion equivalents. | `DS-09` | 8 |
| `DS-13d` | Selection controls per platform | Design system | M | plan/reviews/2026-12-24-storybook.md (Selection controls) | Every item under Selection controls is fixed using DS-13b’s state layer: Switch, Checkbox and Radio match each platform with hover and press feedback, RadioGroup, SegmentedControl, Slider (with discrete ticks), Stepper, chips, SizePill, ChecklistItem and the location-sharing checkboxes lay out correctly at phone width and don’t shift on selection. | `DS-13b` | 9 |
| `DS-13e` | Feedback, display and overlays per platform | Design system | M | plan/reviews/2026-12-24-storybook.md (Feedback and display, Overlays, Shared cause 6) | Every item under Feedback and display and Overlays is fixed: per-platform Progress, Spinner, Toast, Dialog actions and destructive confirmations; Banner, Countdown, TimerChip, Divider, KeyValue, PlayerAvatarStack and ErrorState spacing and contrast; Popover, CoachMark (arrow and spotlight), MediaViewer and FullScreenTakeover respect safe areas and render in the three-platform view; tooltips never show on touch and are never clipped. The spinner-vs-bar rule is documented. | `DS-13b` | 9 |
| `DS-13f` | Navigation, lists and game components per platform | Design system | M | plan/reviews/2026-12-24-storybook.md (Navigation and lists, Game and lobby components) | Every item under Navigation and lists and Game and lobby components is fixed: Tabs with a sliding indicator and no shifting, consistent list corners, iOS row highlight and aligned separators, Menu and Accordion press feedback, a per-platform back control, FlowStepper with tappable earlier steps, readable PlayerRow and RoleBanner at phone width, a calmer LobbyTeamBoard, and aligned status banners and chips. | `DS-13b` | 9 |
| `DS-14b` | Card carousel arrow buttons for mouse users | Design system | S | Product owner feedback 2026-12-25 (no mouse drag) | When a mouse is in use (hover and a fine pointer), the card carousel shows small previous and next buttons beside the cards that move one card at a time, hidden at the ends, keyboard accessible with labels from the catalog, and never shown on touch; screenshots reviewed per the brief. | `DS-14` | 9 |
| `DS-16` | Design system fixes from the screen reviews | Design system | S | Opus design review of SCR-06 (2026-12-26) | The solid SizePill stays visible on dark raised surfaces; the InviteQR band keeps its own colour on dark sheets; Layout's padding custom properties no longer inherit into nested Stacks; cards nested in cards use a lighter treatment than 2 px outlined boxes; screenshots of the affected stories pass the design review. | `DS-15` | 9 |

### CLI — Client core (`@jetlag/client`, `@jetlag/bridge`, `apps/web`)

| ID | Task | Lane | Size | Spec | Done when | Needs | Wave |
|---|---|---|---|---|---|---|---|
| `CLI-03` | Bridge interface and web implementations | Native A (iOS-leaning) | M | 05 §1.7 | Versioned `@jetlag/bridge` TS interface with capability detection and web implementations (geolocation, Web Push, capture, share, haptics), plus the JSON Schema export for Swift/Kotlin codegen. | `PLAT-01` | 2 |
| `CLI-02a` | HTTP and WebSocket clients, clock sync | Client | M | 05 §4.4, §2.6 | Typed HTTP client from the contract, WebSocket client with resume and backoff, and server clock offset as `Temporal.Duration`, tested against the local server. | `SRV-05` | 6 |
| `CLI-01` | Web app skeleton and routing | Client | M | 03 §1.1–1.4; 05 §1.8 | SvelteKit SPA with the route tree and deep links from 03 §1.4, the app shell from DS-05, error boundaries and catalog-driven copy, deployed as a preview. | `DS-05` | 7 |
| `CLI-02b` | Local store, outbox and reconciliation | Client | L | 05 §4.6; 03 §9; 01 §8.6 | Durable store per game, intent outbox with idempotency and the optimistic/queued/online-only classes, catch-up and reconciliation, low-bandwidth mode. Offline Playwright scenarios pass. | `CLI-02a`, `RULES-06` | 7 |
| `CLI-01b` | Safe areas in the app shell and connection banner state | Client | S | Product owner bug on a real iPhone (2026-12-26) | Top-anchored surfaces (connection banner, top bars, full-screen screens) respect the iOS safe area under the status bar and Dynamic Island, and the connection banner only shows when a connection is expected and lost or changes are queued, verified on a notched simulator and the web. | `CLI-01` | 8 |
| `CLI-04` | Client rules and geo worker host | Client | S | 05 §2.5; 02 §4.7 | The client runs `@jetlag/rules` for previews and hosts the elimination worker. The hider's proposed answer is computed on device offline and matches the server. | `CLI-02b`, `GEO-06` | 8 |
| `CLI-05` | Web service worker | Client | M | 05 §7, §4.6; 03 §7, §9. Offline map packs also work on the web: downloaded resumably into OPFS with per-chunk verification (SPK-S2: Safari needs seek() then write()) and served to GL JS with Range support. | A service worker for the web app handles Web Push while the tab is closed (shows the notification from the server payload, routes taps to the deep link), and caches the app shell and static assets for offline start. Tested with Playwright, including a push delivered through the DevTools protocol and an offline reload. | `CLI-03`, `SRV-08`, `CLI-01` | 8 |
| `CLI-05b` | Web push key delivery and web app manifest | Client | S | CLI-05 gaps; 05 §1.8 | The web app receives the VAPID public key (via config.json or an API route) and enables web push registration, and a web app manifest with icons lets iOS users add the app to the Home Screen for web push; icons come from the product owner's brand assets (placeholders until then). | `CLI-05` | 9 |
| `CLI-02c` | Client game sync on the view endpoint | Client | S | 05 §4; SRV-13 handoff | `packages/client` game sync resyncs from `GET /v1/games/{id}/view` and sends intents to `POST /v1/games/{id}/intents` (courier tokens for background sends), replacing its `TODO(SRV-13)` stubs, with tests against the real server stack. | `SRV-13`, `CLI-02b` | 10 |
| `CLI-04b` | Client fold on redacted events | Client | S | 05 §4; CLI-02c finding | `playFold` in `packages/client` handles every redacted event a viewer can receive from the real server (starting with `DeckShuffled` without `order`) without throwing, with tests that fold each viewer class's real projected streams from the SRV-13 e2e game. | `CLI-04`, `SRV-13` | 10 |
| `CLI-04c` | Client refold on corrections and hidden cards | Client | S | 05 §4; CLI-04b findings | The client keeps its stream log and refolds on a targeted `CorrectionApplied` like the server's refold, so hands and piles match after corrections, and every client consumer of card definitions tolerates hidden cards (`defId: "hidden"`), with tests. | `CLI-04b` | 11 |
| `CLI-04d` | Client refold on targeted corrections | Client | S | CLI-04c gap | The client keeps its stream log with log positions and refolds through the rules' effective-events logic on a targeted CorrectionApplied, so hands, piles and scores match the server after fix_answer, restore_card, adjust_bonus, change_station and revert_curse_clear; the property test compares hands and piles for games with targeted corrections too. | `SRV-13c`, `CLI-04c` | 12 |
| `CLI-04e` | Re-record the client's e2e stream fixture | Client | S | CLI-04d finding | `packages/client` `fixtures/e2e-streams.json` is re-recorded from the current e2e game with SRV-13c's log positions, and `fold-e2e.test.ts` passes on it without assuming private streams fold alone or the old pile-size arithmetic. | `CLI-04d` | 13 |

### SCR — Screens and features

| ID | Task | Lane | Size | Spec | Done when | Needs | Wave |
|---|---|---|---|---|---|---|---|
| `SCR-01` | Onboarding and sign-in | Client | M | 03 §2.1, §3.1–3.2, §3.4 | Email code plus passkey and Apple/Google flows, profile setup and the permission primer pattern work on web with copy keys and E2E tests. | `CLI-01`, `CLI-02a`, `DS-06`, `AUTH-02`, `AUTH-03` | 8 |
| `SCR-04a` | Map editor: borders, transit, stations, publishing | Maps and map authoring | L | 03 §4.1; 02 §1.2–1.7, §1.12 | On web, an author draws borders and exclusions, picks transit, curates stations, publishes and manages versions. E2E test publishes the fixture region. | `DS-11`, `MAP-06a`, `MAP-03`, `CLI-01` | 8 |
| `SCR-05` | Room creation and schedule | Client | M | 03 §4.2 | The room stepper with map version, size, units, rules and the zoned game-day schedule creates a room through the API with the standard deck, with E2E tests. | `SRV-06`, `DS-06`, `CLI-02a`, `CLI-01` | 8 |
| `SCR-06` | Invites and lobby | Client | M | 03 §4.3–4.5 | Share link, QR and join code, deep-link join, team board, readiness checks, offline pack download, "Before you start" card and start sequence work with E2E tests in three browser contexts. | `SRV-06`, `MAP-07`, `DS-06`, `CLI-02a`, `CLI-01` | 8 |
| `SCR-07a` | Game shell, roles and hiding period | Screens | L | 03 §1.1, §2.7–2.8, §5.1–5.2 | In-game tabs per role, RoleBanner, ActiveStrip host, the hiding period for both sides and station confirmation work against a running game on the sim clock. | `SRV-06`, `CLI-02b`, `DS-06`, `CLI-01` | 8 |
| `SCR-02` | Guided unlock | Client | S | 03 §3.3 | The page/line/word challenge, lockout and success states work with the fixture bank, with E2E tests. | `SCR-01`, `AUTH-04` | 9 |
| `SCR-03` | Home, profile, settings and Rules tab | Client | M | 03 §2.2, §2.4–2.5 | Games list, profile and settings, and the Rules tab rendering content files with locked/unlocked visibility work with E2E tests. | `SCR-01`, `I18N-05` | 9 |
| `SCR-04b` | Map editor: categories, curation, validation, map rules | Maps and map authoring | L | 03 §4.1; 02 §1.8–1.11, §1.14 | Admin levels, category definitions, review queues, validation report and the player-facing map rules page work, and a sandbox room can preview the draft. | `SCR-04a`, `MAP-06b`, `MAP-05` | 9 |
| `SCR-05b` | Deck builder | Client | S | 03 §4.2; 01 §5.6 | Deck customisation in room creation (counts, removals, filters, ratio bar, map-driven advisories) saves to the room, with E2E tests. | `SCR-05`, `DS-09` | 9 |
| `SCR-07b` | End game, found, run summary and game end | Client | M | 03 §5.11–5.12, §5.14–5.15 | End game, found confirmation by both sides, run summary with score breakdown, planning break and next run, and the winner screen work in E2E. | `SCR-07a`, `RULES-07`, `DS-12` | 9 |
| `SCR-08` | In-game map | Geo and map rendering | L | 02 §3; 03 §2.7 | Map tab with role layers, live seekers, zone, exact elimination for seekers, annotations and Map rules links. The visibility canary suite passes on map data. | `SCR-07a`, `DS-10b`, `SRV-09`, `CLI-04` | 9 |
| `SCR-09` | Feed and chat | Client | L | 03 §6, §9.3, §9.6, §9.9 | Channels, all message types including voice, reactions, media viewer, Outbox and catch-up summaries work with offline E2E scenarios. | `SCR-07a`, `DS-07`, `SRV-11`, `SRV-07b` | 9 |
| `SCR-10` | Asking questions and history | Screens | M | 03 §5.3–5.5, §6.5 | Questions tab, ask sheet with costs, disabled reasons and the "uses" block, two-phase thermometer and history work with server-computed answers. | `SCR-07a`, `DS-08`, `SRV-10` | 9 |
| `SCR-11` | Answering questions | Screens | M | 03 §5.6, §9.4 | Computed, asserted and Trickster answer modes, photo answers with hash commit, veto and randomize, and the not-delivered escalation work in E2E including offline. | `SCR-07a`, `DS-08`, `SRV-10`, `SRV-07a`, `TEST-03` | 9 |
| `SCR-12` | Hand, draw-keep and powerups | Screens | M | 03 §5.7–5.8 | Draw-keep picker, hand tray with forced overflow and every base powerup including the Move window work in E2E. | `SCR-07a`, `DS-09`, `RULES-08`, `TEST-03` | 9 |
| `SCR-14` | Multi-day play, pause and resume | Client | M | 03 §8 | Game-day timer, rest overlay, game-day start rules, pause and resume confirmations, host force-resume, hard-out and zoned times work in E2E on the sim clock. | `SCR-07a`, `DS-09` | 9 |
| `SCR-16` | Notification routing and settings | Client | M | 03 §7 | Every notification in 03 §7.2 deep-links to its target on web, iOS and Android, and per-user notification settings work. | `SCR-07a`, `NAT-05`, `CLI-05` | 9 |
| `SCR-13` | Curses: casting and handling | Screens | L | 03 §5.9–5.10 | Casting with cost payment, evidence and the curse lock, and seekers clearing curses with timers, dice and evidence, for all base curses, in E2E. | `SCR-09`, `DS-09`, `RULES-10a`, `RULES-10b`, `TEST-03` | 10 |
| `SCR-15` | Corrections, disputes and audit log | Screens | S | 03 §5.13 | Correction requests, approvals, disputes and the audit log view work in E2E. | `SCR-07b`, `RULES-13` | 10 |
| `SCR-17` | Expansion UI | Screens | M | 03 §5; 01 §5 | Time trap placement and markers, percentage bonuses in the score breakdown and the expansion curse interactions (Trickster override, Soothsayer prediction, Gilded secret pick and so on) work in E2E. | `SCR-12`, `SCR-13`, `RULES-11a`, `RULES-11b`, `I18N-06` | 11 |

### NAT — Native shells (iOS, Android)

| ID | Task | Lane | Size | Spec | Done when | Needs | Wave |
|---|---|---|---|---|---|---|---|
| `NAT-01` | Capacitor 9 shells | Native A (iOS-leaning) | M | 05 §1.3, §10.6.2 | `apps/ios` and `apps/android` build debug and release variants with a placeholder bundle, universal/app links configured, local TLS trusted in debug only. | `PLAT-01` | 2 |
| `NAT-02` | Native bridge core and live updates | Native A (iOS-leaning) | M | 05 §1.5, §1.7 | Bridge hello with `BRIDGE_VERSION`, Swift/Kotlin types generated from the bridge schema, and the live-update plugin with the boot self-check, working on both platforms. | `CLI-03`, `SPK-S6` | 4 |
| `NAT-07a` | Capture and background uploads | Native B (Android-leaning) | M | 05 §3.4, §1.7 | Camera (default lens, metadata stripped), video and voice recording, and resumable background uploads with URLSession/WorkManager, verified on simulators. | `NAT-02`, `SRV-07a` | 5 |
| `NAT-05` | Push and local notifications | Native B (Android-leaning) | M | 05 §7; 03 §7 | APNs (time-sensitive) and FCM registration, channels, tap routing to deep links, local deadline reminders and the debug push receiver, verified with the local push driver. | `NAT-02`, `SRV-08` | 6 |
| `NAT-06` | Native passkeys and social sign-in | Native B (Android-leaning) | M | 05 §5.3 | Passkeys through the platform APIs, Sign in with Apple and Google sign-in from the shells against staging, and the dev sign-in entry in debug builds. | `NAT-02`, `AUTH-02`, `AUTH-03`, `SPK-S3` | 6 |
| `NAT-08` | Native crash capture | Native B (Android-leaning) | S | 05 §9.4 | MetricKit and `ApplicationExitInfo` reports reach the telemetry endpoint on next launch, symbols upload in CI and stacks resolve. | `NAT-02`, `PLAT-09` | 6 |
| `NAT-03` | Native navigation chrome | Native A (iOS-leaning) | M | 05 §1.4; 04 §3.5 | iOS native tab bar driven by the router, Android predictive back forwarded to the router, and native alerts, menus, share and pickers, verified with Maestro. | `NAT-02`, `DS-05`, `SPK-S5` | 7 |
| `NAT-04a` | iOS location sharing and run Live Activity | Native A (iOS-leaning) | L | 05 §8.1 | *When In Use* with a background activity session for the run, the minimal run Live Activity, server-driven profiles, local queue and direct batched upload. GPX E2E on the simulator passes. | `NAT-02`, `SRV-09`, `SPK-S4` | 7 |
| `NAT-04b` | Android location sharing | Native B (Android-leaning) | M | 05 §8.1 | While-in-use foreground service with the ongoing notification, server-driven profiles, local queue and direct batched upload. Route E2E on the emulator passes. | `NAT-02`, `SRV-09`, `SPK-S4` | 7 |
| `NAT-08b` | Native session-end diagnostics | Native B (Android-leaning) | S | 05 §9.4; NAT-08 gap | The `diagnostics.lastSessionEnd` and `webViewCrashes` bridge methods have native implementations on iOS and Android (how the last session ended, WebView content-process crashes), with tests and a web fallback. | `NAT-08` | 7 |
| `NAT-03b` | Native navigation follow-ups | Native A (iOS-leaning) | S | 05 §1.4; NAT-03 gaps | Maestro and the XCUITests run in CI against a nav-check build, and Android keeps the system back-to-home animation when no page handler is registered. | `NAT-03` | 8 |
| `NAT-07b` | Offline packs and the deadline courier | Native A (iOS-leaning) | M | 05 §4.6 | Packs download in the background and are served to GL JS with Range support; the courier delivers deadline-critical intents while the app is backgrounded. | `NAT-02`, `MAP-07`, `CLI-02b`, `SPK-S2` | 8 |
| `NAT-09` | Store readiness | Native A (iOS-leaning) | S | 05 §10.6.2 | Privacy labels, the background-location justification, the FGS declaration, store metadata and the pre-unlocked reviewer account with a bot-driven demo game are ready. | `NAT-04a`, `NAT-04b`, `PLAT-10`, `TEST-03` | 8 |
| `NAT-07c` | Native courier route fix | Native B (Android-leaning) | S | 05 §4.6; CLI-02c finding | The iOS and Android courier senders allow `/v1/games/{id}/courier/intents` (the route a courier token is accepted on) instead of `/v1/games/{id}/intents`, with tests and an end-to-end background send against the local stack. | `NAT-07b`, `CLI-02c` | 11 |

### TEST — Test infrastructure and quality

| ID | Task | Lane | Size | Spec | Done when | Needs | Wave |
|---|---|---|---|---|---|---|---|
| `TEST-01a` | Fixtures: catalogs, people and maps | Geo and map rendering | M | 04 §6.5 | `@jetlag/fixtures` generates typed users, teams, rooms, questions and cards from the catalogs, the synthetic map and GPX routes, used by gallery stories and tests. | `RULES-02`, `RULES-03a`, `MAP-01` | 4 |
| `TEST-01b` | Fixtures: games in every state | Geo and map rendering | S | 04 §6.5; 01 §2 | Fixture games in every run, question and curse state are generated through the real `decide`/`evolve` functions, so they stay valid when rules change. | `TEST-01a`, `RULES-05` | 5 |
| `TEST-02` | Visibility canary suite | Platform | M | 05 §11.3 | Planted unique values in hider-only state never appear in any seeker-bound WebSocket frame, HTTP response or push payload across a scripted game. Runs in CI. | `SRV-05` | 6 |
| `TEST-03` | `simbot` | Platform | M | 05 §17.4 | Scripted bot players over the real API with routes and question/answer behaviour can complete a small game against the local stack. | `CLI-02a`, `SRV-06`, `RULES-06` | 7 |
| `TEST-05` | Security and privacy review | Platform | S | 05 §13 | Every item in the 05 §13 checklist is checked or has a tracked exception. | `SRV-09`, `SRV-11`, `AUTH-05`, `NAT-07a` | 7 |
| `TEST-04` | Load tests | Platform | S | 05 §11.5 | Location fan-out and WebSocket load at the 05 §2.4 targets pass on staging. | `TEST-03`, `SRV-09` | 8 |
| `TEST-06` | Accessibility audit and outdoor test | Screens | S | 03 §10.2; 04 §4 | WCAG 2.2 AA audit of the main flows and one outdoor usability session (sunlight theme, gloves, hold-to-confirm) with issues filed. | `SCR-13`, `SCR-08`, `SCR-05b` | 11 |

## 7. Waves and critical path

A wave is the set of tasks whose dependencies are all done by the end of the previous wave. Every task in a wave can run in parallel, so the wave width is the most agents that can usefully work at once at that point. Nothing can finish in fewer waves than the critical path.

**Critical path** (13 waves):

`PLAT-01` → `RULES-01` → `RULES-04` → `RULES-05` → `RULES-06` → `RULES-09` → `RULES-11b` → `RULES-11c` → `SRV-13` → `SRV-13b` → `SRV-13c` → `CLI-04d` → `CLI-04e`

```mermaid
flowchart LR
  PLAT_01["PLAT-01<br/>Monorepo scaffold and CI basics (S)"]
  RULES_01["RULES-01<br/>Rules foundations (M)"]
  RULES_04["RULES-04<br/>Game lifecycle, clocks, pauses and game days (L)"]
  RULES_05["RULES-05<br/>Run lifecycle (M)"]
  RULES_06["RULES-06<br/>Questions engine (L)"]
  RULES_09["RULES-09<br/>Curse framework (L)"]
  RULES_11b["RULES-11b<br/>Expansion curses (L)"]
  RULES_11c["RULES-11c<br/>Remaining expansion curse effects (S)"]
  SRV_13["SRV-13<br/>Game runtime integration (L)"]
  SRV_13b["SRV-13b<br/>Game runtime follow-ups (M)"]
  SRV_13c["SRV-13c<br/>Log position on stream items for corrections (S)"]
  CLI_04d["CLI-04d<br/>Client refold on targeted corrections (S)"]
  CLI_04e["CLI-04e<br/>Re-record the client's e2e stream fixture (S)"]
  PLAT_01 --> RULES_01
  RULES_01 --> RULES_04
  RULES_04 --> RULES_05
  RULES_05 --> RULES_06
  RULES_06 --> RULES_09
  RULES_09 --> RULES_11b
  RULES_11b --> RULES_11c
  RULES_11c --> SRV_13
  SRV_13 --> SRV_13b
  SRV_13b --> SRV_13c
  SRV_13c --> CLI_04d
  CLI_04d --> CLI_04e
```

| Wave | Width | Tasks |
|---|---|---|
| 1 | 2 | `PLAT-01`, `PLAT-13` |
| 2 | 7 | `CLI-03`, `DS-01`, `MAP-01`, `NAT-01`, `PLAT-02`, `RULES-01`, `SRV-01` |
| 3 | 19 | `DS-02`, `GEO-01`, `GEO-02`, `I18N-01`, `PLAT-03`, `PLAT-05`, `PLAT-10`, `RULES-02`, `RULES-03a`, `RULES-04`, `RULES-12`, `SPK-S1`, `SPK-S2`, `SPK-S3`, `SPK-S4`, `SPK-S5`, `SPK-S6`, `SRV-02`, `SRV-03` |
| 4 | 18 | `AUTH-01`, `DS-03`, `GEO-03`, `I18N-02`, `I18N-04`, `I18N-05`, `MAP-02`, `NAT-02`, `PLAT-04`, `PLAT-07`, `PLAT-08`, `RULES-03b`, `RULES-05`, `SEC-06`, `SPK-S7`, `SRV-04`, `SRV-07a`, `TEST-01a` |
| 5 | 27 | `AUTH-02`, `AUTH-03`, `AUTH-04`, `AUTH-05`, `DS-04a`, `DS-04b`, `DS-10a`, `GEO-04`, `GEO-05`, `I18N-03`, `I18N-06`, `MAP-03`, `MAP-04a`, `MAP-04b`, `MAP-07`, `NAT-07a`, `PLAT-09`, `PLAT-12`, `RULES-03c`, `RULES-05b`, `RULES-06`, `RULES-07`, `SEC-05`, `SRV-05`, `SRV-07b`, `SRV-08`, `TEST-01b` |
| 6 | 28 | `AUTH-06`, `CLI-02a`, `DS-04c`, `DS-05`, `DS-06`, `DS-10b`, `DS-11`, `GEO-06`, `GEO-07`, `MAP-04c`, `MAP-05`, `MAP-06a`, `NAT-05`, `NAT-06`, `NAT-08`, `PLAT-06`, `PLAT-11`, `RULES-03d`, `RULES-08`, `RULES-09`, `SEC-03`, `SRV-06`, `SRV-09`, `SRV-10`, `SRV-11`, `SRV-12`, `SRV-14`, `TEST-02` |
| 7 | 23 | `CLI-01`, `CLI-02b`, `DS-06b`, `DS-07`, `DS-08`, `DS-09`, `DS-12`, `MAP-04d`, `MAP-06b`, `MAP-08`, `NAT-03`, `NAT-04a`, `NAT-04b`, `NAT-08b`, `RULES-10a`, `RULES-10b`, `RULES-11a`, `RULES-11b`, `RULES-13`, `SEC-07`, `SRV-14b`, `TEST-03`, `TEST-05` |
| 8 | 23 | `CLI-01b`, `CLI-04`, `CLI-05`, `DS-13a`, `DS-13b`, `DS-13c`, `DS-14`, `DS-15`, `MAP-06c`, `NAT-03b`, `NAT-07b`, `NAT-09`, `PLAT-11b`, `RULES-11c`, `RULES-14`, `SCR-01`, `SCR-04a`, `SCR-05`, `SCR-06`, `SCR-07a`, `SEC-02`, `SEC-04`, `TEST-04` |
| 9 | 22 | `CLI-05b`, `DS-13d`, `DS-13e`, `DS-13f`, `DS-14b`, `DS-16`, `RULES-15`, `SCR-02`, `SCR-03`, `SCR-04b`, `SCR-05b`, `SCR-07b`, `SCR-08`, `SCR-09`, `SCR-10`, `SCR-11`, `SCR-12`, `SCR-14`, `SCR-16`, `SEC-08`, `SRV-13`, `SRV-15` |
| 10 | 7 | `CLI-02c`, `CLI-04b`, `SCR-13`, `SCR-15`, `SEC-01`, `SRV-13b`, `SRV-16` |
| 11 | 7 | `CLI-04c`, `NAT-07c`, `SCR-17`, `SEC-01b`, `SRV-13c`, `SRV-13d`, `TEST-06` |
| 12 | 2 | `CLI-04d`, `SEC-01c` |
| 13 | 1 | `CLI-04e` |

## 8. Dependency graphs

One graph per workstream. Tasks from other workstreams that it depends on have dashed borders.


### PLAT

```mermaid
flowchart LR
  classDef ext stroke-dasharray: 5 5
  CLI_01["CLI-01"]:::ext
  NAT_01["NAT-01"]:::ext
  NAT_02["NAT-02"]:::ext
  SRV_01["SRV-01"]:::ext
  SRV_02["SRV-02"]:::ext
  SRV_03["SRV-03"]:::ext
  SRV_04["SRV-04"]:::ext
  SRV_05["SRV-05"]:::ext
  PLAT_01["PLAT-01<br/>Monorepo scaffold and CI basics"]
  PLAT_03["PLAT-03<br/>Local stack v1 (web profile)"]
  PLAT_05["PLAT-05<br/>Railway environments"]
  PLAT_06["PLAT-06<br/>Deploy gate and drain"]
  PLAT_08["PLAT-08<br/>Observability"]
  PLAT_09["PLAT-09<br/>Client error telemetry (server + web)"]
  PLAT_10["PLAT-10<br/>Mobile build CI and signing"]
  PLAT_02["PLAT-02<br/>Custom lint rules"]
  PLAT_04["PLAT-04<br/>Local stack with simulators"]
  PLAT_07["PLAT-07<br/>Backups and restore drill"]
  PLAT_11["PLAT-11<br/>Live-update release pipeline"]
  PLAT_11b["PLAT-11b<br/>Live-update follow-ups"]
  PLAT_12["PLAT-12<br/>E2E harness"]
  PLAT_13["PLAT-13<br/>Gallery CI under 3 minutes again"]
  SRV_01 --> PLAT_03
  SRV_01 --> PLAT_05
  PLAT_05 --> PLAT_06
  SRV_05 --> PLAT_06
  PLAT_05 --> PLAT_08
  SRV_03 --> PLAT_09
  PLAT_08 --> PLAT_09
  NAT_01 --> PLAT_10
  PLAT_01 --> PLAT_02
  PLAT_03 --> PLAT_04
  NAT_01 --> PLAT_04
  PLAT_05 --> PLAT_07
  SRV_02 --> PLAT_07
  NAT_02 --> PLAT_11
  PLAT_09 --> PLAT_11
  PLAT_11 --> PLAT_11b
  CLI_01 --> PLAT_11b
  PLAT_04 --> PLAT_12
  SRV_04 --> PLAT_12
```

### SPK

```mermaid
flowchart LR
  classDef ext stroke-dasharray: 5 5
  I18N_01["I18N-01"]:::ext
  MAP_01["MAP-01"]:::ext
  NAT_01["NAT-01"]:::ext
  SPK_S1["SPK-S1<br/>Spike S1: map performance in the WebView"]
  SPK_S6["SPK-S6<br/>Spike S6: live-update round trip"]
  SPK_S5["SPK-S5<br/>Spike S5: native tab bar over the WebView"]
  SPK_S4["SPK-S4<br/>Spike S4: 8 h background location soak"]
  SPK_S3["SPK-S3<br/>Spike S3: native passkeys and social sign-in"]
  SPK_S2["SPK-S2<br/>Spike S2: offline packs in the shell"]
  SPK_S7["SPK-S7<br/>Spike S7: Temporal and MF2 runtime in WebViews"]
  NAT_01 --> SPK_S1
  MAP_01 --> SPK_S1
  NAT_01 --> SPK_S6
  NAT_01 --> SPK_S5
  NAT_01 --> SPK_S4
  NAT_01 --> SPK_S3
  NAT_01 --> SPK_S2
  MAP_01 --> SPK_S2
  NAT_01 --> SPK_S7
  I18N_01 --> SPK_S7
```

### RULES

```mermaid
flowchart LR
  classDef ext stroke-dasharray: 5 5
  GEO_07["GEO-07"]:::ext
  I18N_06["I18N-06"]:::ext
  MAP_05["MAP-05"]:::ext
  PLAT_01["PLAT-01"]:::ext
  SRV_04["SRV-04"]:::ext
  SRV_10["SRV-10"]:::ext
  RULES_01["RULES-01<br/>Rules foundations"]
  RULES_12["RULES-12<br/>Visibility rules and projections"]
  RULES_02["RULES-02<br/>Question catalog data"]
  RULES_04["RULES-04<br/>Game lifecycle, clocks, pauses and game days"]
  RULES_05["RULES-05<br/>Run lifecycle"]
  RULES_06["RULES-06<br/>Questions engine"]
  RULES_03a["RULES-03a<br/>Base card catalog and deck composition"]
  RULES_07["RULES-07<br/>Deck, hand, rewards and scoring"]
  RULES_09["RULES-09<br/>Curse framework"]
  RULES_13["RULES-13<br/>Corrections, disputes and late intents"]
  RULES_03b["RULES-03b<br/>Expansion card catalog data"]
  RULES_11b["RULES-11b<br/>Expansion curses"]
  RULES_08["RULES-08<br/>Powerups and the Move window"]
  RULES_11a["RULES-11a<br/>Expansion non-curse cards"]
  RULES_11c["RULES-11c<br/>Remaining expansion curse effects"]
  RULES_03c["RULES-03c<br/>Balanced expansion preset per R13"]
  RULES_03d["RULES-03d<br/>Catalog values for numbers still literal in content"]
  RULES_05b["RULES-05b<br/>Hiding-spot correction, station flags and run outage grace"]
  RULES_10a["RULES-10a<br/>Base curses: question-gating and next-question"]
  RULES_10b["RULES-10b<br/>Base curses: timed, run-scoped and penalty"]
  RULES_14["RULES-14<br/>Base edge cases and simulated games"]
  RULES_15["RULES-15<br/>Expansion edge cases"]
  PLAT_01 --> RULES_01
  RULES_01 --> RULES_12
  RULES_01 --> RULES_02
  RULES_01 --> RULES_04
  RULES_04 --> RULES_05
  RULES_02 --> RULES_06
  RULES_05 --> RULES_06
  RULES_01 --> RULES_03a
  RULES_03a --> RULES_07
  RULES_05 --> RULES_07
  RULES_06 --> RULES_09
  RULES_07 --> RULES_09
  RULES_09 --> RULES_13
  RULES_03a --> RULES_03b
  RULES_09 --> RULES_11b
  RULES_03b --> RULES_11b
  RULES_06 --> RULES_08
  RULES_07 --> RULES_08
  RULES_08 --> RULES_11a
  RULES_03b --> RULES_11a
  RULES_11b --> RULES_11c
  RULES_11a --> RULES_11c
  SRV_10 --> RULES_11c
  MAP_05 --> RULES_11c
  GEO_07 --> RULES_11c
  RULES_03b --> RULES_03c
  I18N_06 --> RULES_03d
  RULES_05 --> RULES_05b
  SRV_04 --> RULES_05b
  RULES_09 --> RULES_10a
  RULES_09 --> RULES_10b
  RULES_08 --> RULES_14
  RULES_10a --> RULES_14
  RULES_10b --> RULES_14
  RULES_13 --> RULES_14
  RULES_11a --> RULES_15
  RULES_11b --> RULES_15
  RULES_14 --> RULES_15
```

### GEO

```mermaid
flowchart LR
  classDef ext stroke-dasharray: 5 5
  MAP_01["MAP-01"]:::ext
  MAP_04b["MAP-04b"]:::ext
  RULES_01["RULES-01"]:::ext
  GEO_01["GEO-01<br/>Geo foundations and bundle reader"]
  GEO_02["GEO-02<br/>Geo golden fixtures and benchmarks"]
  GEO_03["GEO-03<br/>Answers: radar, thermometer, measuring, admin divisions"]
  GEO_04["GEO-04<br/>Answers: nearest-feature matching, landmass, streets, transit, tentacles"]
  GEO_05["GEO-05<br/>Curse conditions and classifiers"]
  GEO_07["GEO-07<br/>Layer file readers for the geo engine"]
  GEO_06["GEO-06<br/>Seeker elimination engine"]
  RULES_01 --> GEO_01
  MAP_01 --> GEO_01
  MAP_01 --> GEO_02
  GEO_01 --> GEO_03
  GEO_02 --> GEO_03
  GEO_03 --> GEO_04
  GEO_03 --> GEO_05
  GEO_04 --> GEO_07
  MAP_04b --> GEO_07
  GEO_04 --> GEO_06
```

### MAP

```mermaid
flowchart LR
  classDef ext stroke-dasharray: 5 5
  AUTH_04["AUTH-04"]:::ext
  PLAT_01["PLAT-01"]:::ext
  PLAT_03["PLAT-03"]:::ext
  MAP_01["MAP-01<br/>Map artifact contract and synthetic map generator"]
  MAP_02["MAP-02<br/>Pipeline skeleton and job protocol"]
  MAP_03["MAP-03<br/>Transit layer"]
  MAP_04a["MAP-04a<br/>Admin divisions and POI categories"]
  MAP_04b["MAP-04b<br/>Coastline, water, DEM, streets and borders"]
  MAP_05["MAP-05<br/>Validation report and question availability"]
  MAP_04c["MAP-04c<br/>Remaining map layers and feature index"]
  MAP_04d["MAP-04d<br/>Metro line layer and layer validation"]
  MAP_06a["MAP-06a<br/>Drafts, publish, versions and sharing API"]
  MAP_06b["MAP-06b<br/>Curation API"]
  MAP_06c["MAP-06c<br/>Curation API follow-ups"]
  MAP_07["MAP-07<br/>Offline map packs"]
  MAP_08["MAP-08<br/>Real fixture map"]
  PLAT_01 --> MAP_01
  MAP_01 --> MAP_02
  PLAT_03 --> MAP_02
  MAP_02 --> MAP_03
  MAP_02 --> MAP_04a
  MAP_02 --> MAP_04b
  MAP_03 --> MAP_05
  MAP_04a --> MAP_05
  MAP_04b --> MAP_05
  MAP_03 --> MAP_04c
  MAP_04a --> MAP_04c
  MAP_04b --> MAP_04c
  MAP_04c --> MAP_04d
  MAP_05 --> MAP_04d
  AUTH_04 --> MAP_06a
  MAP_02 --> MAP_06a
  MAP_06a --> MAP_06b
  MAP_03 --> MAP_06b
  MAP_04a --> MAP_06b
  MAP_06b --> MAP_06c
  MAP_02 --> MAP_07
  MAP_05 --> MAP_08
```

### SRV

```mermaid
flowchart LR
  classDef ext stroke-dasharray: 5 5
  AUTH_02["AUTH-02"]:::ext
  AUTH_04["AUTH-04"]:::ext
  AUTH_05["AUTH-05"]:::ext
  GEO_04["GEO-04"]:::ext
  GEO_05["GEO-05"]:::ext
  I18N_01["I18N-01"]:::ext
  MAP_06a["MAP-06a"]:::ext
  PLAT_01["PLAT-01"]:::ext
  PLAT_03["PLAT-03"]:::ext
  PLAT_06["PLAT-06"]:::ext
  RULES_01["RULES-01"]:::ext
  RULES_04["RULES-04"]:::ext
  RULES_06["RULES-06"]:::ext
  RULES_11c["RULES-11c"]:::ext
  RULES_12["RULES-12"]:::ext
  RULES_13["RULES-13"]:::ext
  TEST_04["TEST-04"]:::ext
  SRV_01["SRV-01<br/>Server skeleton and driver interfaces"]
  SRV_02["SRV-02<br/>SQLite storage and event store"]
  SRV_03["SRV-03<br/>API contract, policy layer, errors and idempotency"]
  SRV_07a["SRV-07a<br/>Media upload API"]
  SRV_04["SRV-04<br/>Game actors, scheduler and sim clock"]
  SRV_05["SRV-05<br/>Realtime gateway"]
  SRV_06["SRV-06<br/>Rooms, teams, invites and lobby"]
  SRV_07b["SRV-07b<br/>Media worker"]
  SRV_09["SRV-09<br/>Location ingest and fan-out"]
  SRV_11["SRV-11<br/>Feed and chat backend"]
  SRV_10["SRV-10<br/>Server geo integration"]
  SRV_13["SRV-13<br/>Game runtime integration"]
  SRV_13b["SRV-13b<br/>Game runtime follow-ups"]
  SRV_13c["SRV-13c<br/>Log position on stream items for corrections"]
  SRV_08["SRV-08<br/>Push service and notification rendering"]
  SRV_12["SRV-12<br/>Admin CLI"]
  SRV_13d["SRV-13d<br/>Second game on a map fails with map_unavailable"]
  SRV_14["SRV-14<br/>Postmark mailer driver"]
  SRV_14b["SRV-14b<br/>Brevo mailer driver"]
  SRV_15["SRV-15<br/>Load-test cleanup and location fan-out index"]
  SRV_16["SRV-16<br/>Map version access route for clients"]
  PLAT_01 --> SRV_01
  SRV_01 --> SRV_02
  SRV_01 --> SRV_03
  RULES_01 --> SRV_03
  SRV_03 --> SRV_07a
  PLAT_03 --> SRV_07a
  SRV_02 --> SRV_04
  RULES_01 --> SRV_04
  SRV_03 --> SRV_05
  SRV_04 --> SRV_05
  RULES_12 --> SRV_05
  SRV_05 --> SRV_06
  RULES_04 --> SRV_06
  AUTH_04 --> SRV_06
  SRV_07a --> SRV_07b
  SRV_05 --> SRV_09
  SRV_05 --> SRV_11
  SRV_07a --> SRV_11
  SRV_04 --> SRV_10
  GEO_04 --> SRV_10
  GEO_05 --> SRV_10
  RULES_06 --> SRV_10
  SRV_06 --> SRV_13
  SRV_07b --> SRV_13
  SRV_09 --> SRV_13
  SRV_11 --> SRV_13
  RULES_13 --> SRV_13
  RULES_11c --> SRV_13
  PLAT_06 --> SRV_13
  AUTH_02 --> SRV_13
  SRV_13 --> SRV_13b
  SRV_13b --> SRV_13c
  SRV_04 --> SRV_08
  I18N_01 --> SRV_08
  AUTH_04 --> SRV_12
  SRV_04 --> SRV_12
  SRV_13b --> SRV_13d
  AUTH_02 --> SRV_14
  AUTH_05 --> SRV_14
  SRV_14 --> SRV_14b
  TEST_04 --> SRV_15
  SRV_13 --> SRV_16
  MAP_06a --> SRV_16
```

### AUTH

```mermaid
flowchart LR
  classDef ext stroke-dasharray: 5 5
  I18N_01["I18N-01"]:::ext
  SRV_02["SRV-02"]:::ext
  SRV_03["SRV-03"]:::ext
  SRV_07a["SRV-07a"]:::ext
  AUTH_01["AUTH-01<br/>Accounts and sessions"]
  AUTH_02["AUTH-02<br/>Email code and passkeys"]
  AUTH_03["AUTH-03<br/>Apple and Google sign-in"]
  AUTH_04["AUTH-04<br/>Unlock and entitlements"]
  AUTH_05["AUTH-05<br/>Account deletion and export"]
  AUTH_06["AUTH-06<br/>Admin roles and step-up auth"]
  SRV_02 --> AUTH_01
  SRV_03 --> AUTH_01
  AUTH_01 --> AUTH_02
  I18N_01 --> AUTH_02
  AUTH_01 --> AUTH_03
  AUTH_01 --> AUTH_04
  AUTH_01 --> AUTH_05
  SRV_07a --> AUTH_05
  AUTH_02 --> AUTH_06
  AUTH_04 --> AUTH_06
  AUTH_05 --> AUTH_06
```

### I18N

```mermaid
flowchart LR
  classDef ext stroke-dasharray: 5 5
  NAT_01["NAT-01"]:::ext
  RULES_01["RULES-01"]:::ext
  RULES_02["RULES-02"]:::ext
  RULES_03a["RULES-03a"]:::ext
  RULES_03b["RULES-03b"]:::ext
  I18N_01["I18N-01<br/>MF2 compiler, runtime and custom functions"]
  I18N_02["I18N-02<br/>Catalog tooling and release gate"]
  I18N_03["I18N-03<br/>Native string generation"]
  I18N_04["I18N-04<br/>Game content files: questions and base cards"]
  I18N_05["I18N-05<br/>Rules articles content"]
  I18N_06["I18N-06<br/>Expansion content files"]
  RULES_01 --> I18N_01
  I18N_01 --> I18N_02
  I18N_02 --> I18N_03
  NAT_01 --> I18N_03
  RULES_02 --> I18N_04
  RULES_03a --> I18N_04
  I18N_01 --> I18N_04
  I18N_01 --> I18N_05
  RULES_03b --> I18N_06
  I18N_01 --> I18N_06
```

### DS

```mermaid
flowchart LR
  classDef ext stroke-dasharray: 5 5
  I18N_01["I18N-01"]:::ext
  PLAT_01["PLAT-01"]:::ext
  SPK_S1["SPK-S1"]:::ext
  TEST_01a["TEST-01a"]:::ext
  TEST_01b["TEST-01b"]:::ext
  DS_01["DS-01<br/>Tokens, themes, fonts and icons"]
  DS_02["DS-02<br/>Gallery app and its CI"]
  DS_03["DS-03<br/>Foundations and providers"]
  DS_04b["DS-04b<br/>Primitives: display, feedback and containers"]
  DS_05["DS-05<br/>Navigation host components"]
  DS_04a["DS-04a<br/>Primitives: actions and inputs"]
  DS_04c["DS-04c<br/>Remaining 04 §5.3 components"]
  DS_06["DS-06<br/>Game atoms, time, lobby and onboarding components"]
  DS_06b["DS-06b<br/>Room summary components"]
  DS_07["DS-07<br/>Feed components"]
  DS_08["DS-08<br/>Question and computed-answer components"]
  DS_09["DS-09<br/>Card, curse, dice and pause components"]
  DS_10a["DS-10a<br/>Map surface, base layers and markers"]
  DS_10b["DS-10b<br/>Map overlays"]
  DS_11["DS-11<br/>Map authoring components"]
  DS_12["DS-12<br/>Scoring and results components"]
  DS_13a["DS-13a<br/>Content bugs, text wrapping and keyboard-only focus"]
  DS_13b["DS-13b<br/>Pressable and buttons per platform"]
  DS_13c["DS-13c<br/>Fields per platform"]
  DS_13d["DS-13d<br/>Selection controls per platform"]
  DS_13e["DS-13e<br/>Feedback, display and overlays per platform"]
  DS_13f["DS-13f<br/>Navigation, lists and game components per platform"]
  DS_14["DS-14<br/>Card styling, mobile carousels and draw animation"]
  DS_14b["DS-14b<br/>Card carousel arrow buttons for mouse users"]
  DS_15["DS-15<br/>Design pass on merged components"]
  DS_16["DS-16<br/>Design system fixes from the screen reviews"]
  PLAT_01 --> DS_01
  DS_01 --> DS_02
  DS_02 --> DS_03
  I18N_01 --> DS_03
  DS_03 --> DS_04b
  DS_04b --> DS_05
  DS_03 --> DS_04a
  DS_04a --> DS_04c
  DS_04b --> DS_04c
  DS_04a --> DS_06
  DS_04b --> DS_06
  TEST_01a --> DS_06
  DS_06 --> DS_06b
  DS_06 --> DS_07
  DS_06 --> DS_08
  TEST_01b --> DS_08
  DS_06 --> DS_09
  TEST_01b --> DS_09
  DS_03 --> DS_10a
  SPK_S1 --> DS_10a
  DS_10a --> DS_10b
  DS_10a --> DS_11
  DS_04a --> DS_11
  DS_06 --> DS_12
  TEST_01b --> DS_12
  DS_09 --> DS_13a
  DS_12 --> DS_13a
  DS_09 --> DS_13b
  DS_12 --> DS_13b
  DS_09 --> DS_13c
  DS_12 --> DS_13c
  DS_13b --> DS_13d
  DS_13b --> DS_13e
  DS_13b --> DS_13f
  DS_09 --> DS_14
  DS_14 --> DS_14b
  DS_09 --> DS_15
  DS_15 --> DS_16
```

### CLI

```mermaid
flowchart LR
  classDef ext stroke-dasharray: 5 5
  DS_05["DS-05"]:::ext
  GEO_06["GEO-06"]:::ext
  PLAT_01["PLAT-01"]:::ext
  RULES_06["RULES-06"]:::ext
  SRV_05["SRV-05"]:::ext
  SRV_08["SRV-08"]:::ext
  SRV_13["SRV-13"]:::ext
  SRV_13c["SRV-13c"]:::ext
  CLI_01["CLI-01<br/>Web app skeleton and routing"]
  CLI_01b["CLI-01b<br/>Safe areas in the app shell and connection banner state"]
  CLI_02a["CLI-02a<br/>HTTP and WebSocket clients, clock sync"]
  CLI_02b["CLI-02b<br/>Local store, outbox and reconciliation"]
  CLI_02c["CLI-02c<br/>Client game sync on the view endpoint"]
  CLI_03["CLI-03<br/>Bridge interface and web implementations"]
  CLI_04["CLI-04<br/>Client rules and geo worker host"]
  CLI_04b["CLI-04b<br/>Client fold on redacted events"]
  CLI_04c["CLI-04c<br/>Client refold on corrections and hidden cards"]
  CLI_04d["CLI-04d<br/>Client refold on targeted corrections"]
  CLI_04e["CLI-04e<br/>Re-record the client's e2e stream fixture"]
  CLI_05["CLI-05<br/>Web service worker"]
  CLI_05b["CLI-05b<br/>Web push key delivery and web app manifest"]
  DS_05 --> CLI_01
  CLI_01 --> CLI_01b
  SRV_05 --> CLI_02a
  CLI_02a --> CLI_02b
  RULES_06 --> CLI_02b
  SRV_13 --> CLI_02c
  CLI_02b --> CLI_02c
  PLAT_01 --> CLI_03
  CLI_02b --> CLI_04
  GEO_06 --> CLI_04
  CLI_04 --> CLI_04b
  SRV_13 --> CLI_04b
  CLI_04b --> CLI_04c
  SRV_13c --> CLI_04d
  CLI_04c --> CLI_04d
  CLI_04d --> CLI_04e
  CLI_03 --> CLI_05
  SRV_08 --> CLI_05
  CLI_01 --> CLI_05
  CLI_05 --> CLI_05b
```

### SCR

```mermaid
flowchart LR
  classDef ext stroke-dasharray: 5 5
  AUTH_02["AUTH-02"]:::ext
  AUTH_03["AUTH-03"]:::ext
  AUTH_04["AUTH-04"]:::ext
  CLI_01["CLI-01"]:::ext
  CLI_02a["CLI-02a"]:::ext
  CLI_02b["CLI-02b"]:::ext
  CLI_04["CLI-04"]:::ext
  CLI_05["CLI-05"]:::ext
  DS_06["DS-06"]:::ext
  DS_07["DS-07"]:::ext
  DS_08["DS-08"]:::ext
  DS_09["DS-09"]:::ext
  DS_10b["DS-10b"]:::ext
  DS_11["DS-11"]:::ext
  DS_12["DS-12"]:::ext
  I18N_05["I18N-05"]:::ext
  I18N_06["I18N-06"]:::ext
  MAP_03["MAP-03"]:::ext
  MAP_05["MAP-05"]:::ext
  MAP_06a["MAP-06a"]:::ext
  MAP_06b["MAP-06b"]:::ext
  MAP_07["MAP-07"]:::ext
  NAT_05["NAT-05"]:::ext
  RULES_07["RULES-07"]:::ext
  RULES_08["RULES-08"]:::ext
  RULES_10a["RULES-10a"]:::ext
  RULES_10b["RULES-10b"]:::ext
  RULES_11a["RULES-11a"]:::ext
  RULES_11b["RULES-11b"]:::ext
  RULES_13["RULES-13"]:::ext
  SRV_06["SRV-06"]:::ext
  SRV_07a["SRV-07a"]:::ext
  SRV_07b["SRV-07b"]:::ext
  SRV_09["SRV-09"]:::ext
  SRV_10["SRV-10"]:::ext
  SRV_11["SRV-11"]:::ext
  TEST_03["TEST-03"]:::ext
  SCR_01["SCR-01<br/>Onboarding and sign-in"]
  SCR_02["SCR-02<br/>Guided unlock"]
  SCR_03["SCR-03<br/>Home, profile, settings and Rules tab"]
  SCR_04a["SCR-04a<br/>Map editor: borders, transit, stations, publishing"]
  SCR_04b["SCR-04b<br/>Map editor: categories, curation, validation, map rules"]
  SCR_05["SCR-05<br/>Room creation and schedule"]
  SCR_05b["SCR-05b<br/>Deck builder"]
  SCR_06["SCR-06<br/>Invites and lobby"]
  SCR_07a["SCR-07a<br/>Game shell, roles and hiding period"]
  SCR_07b["SCR-07b<br/>End game, found, run summary and game end"]
  SCR_08["SCR-08<br/>In-game map"]
  SCR_09["SCR-09<br/>Feed and chat"]
  SCR_10["SCR-10<br/>Asking questions and history"]
  SCR_11["SCR-11<br/>Answering questions"]
  SCR_12["SCR-12<br/>Hand, draw-keep and powerups"]
  SCR_13["SCR-13<br/>Curses: casting and handling"]
  SCR_14["SCR-14<br/>Multi-day play, pause and resume"]
  SCR_15["SCR-15<br/>Corrections, disputes and audit log"]
  SCR_16["SCR-16<br/>Notification routing and settings"]
  SCR_17["SCR-17<br/>Expansion UI"]
  CLI_01 --> SCR_01
  CLI_02a --> SCR_01
  DS_06 --> SCR_01
  AUTH_02 --> SCR_01
  AUTH_03 --> SCR_01
  SCR_01 --> SCR_02
  AUTH_04 --> SCR_02
  SCR_01 --> SCR_03
  I18N_05 --> SCR_03
  DS_11 --> SCR_04a
  MAP_06a --> SCR_04a
  MAP_03 --> SCR_04a
  CLI_01 --> SCR_04a
  SCR_04a --> SCR_04b
  MAP_06b --> SCR_04b
  MAP_05 --> SCR_04b
  SRV_06 --> SCR_05
  DS_06 --> SCR_05
  CLI_02a --> SCR_05
  CLI_01 --> SCR_05
  SCR_05 --> SCR_05b
  DS_09 --> SCR_05b
  SRV_06 --> SCR_06
  MAP_07 --> SCR_06
  DS_06 --> SCR_06
  CLI_02a --> SCR_06
  CLI_01 --> SCR_06
  SRV_06 --> SCR_07a
  CLI_02b --> SCR_07a
  DS_06 --> SCR_07a
  CLI_01 --> SCR_07a
  SCR_07a --> SCR_07b
  RULES_07 --> SCR_07b
  DS_12 --> SCR_07b
  SCR_07a --> SCR_08
  DS_10b --> SCR_08
  SRV_09 --> SCR_08
  CLI_04 --> SCR_08
  SCR_07a --> SCR_09
  DS_07 --> SCR_09
  SRV_11 --> SCR_09
  SRV_07b --> SCR_09
  SCR_07a --> SCR_10
  DS_08 --> SCR_10
  SRV_10 --> SCR_10
  SCR_07a --> SCR_11
  DS_08 --> SCR_11
  SRV_10 --> SCR_11
  SRV_07a --> SCR_11
  TEST_03 --> SCR_11
  SCR_07a --> SCR_12
  DS_09 --> SCR_12
  RULES_08 --> SCR_12
  TEST_03 --> SCR_12
  SCR_09 --> SCR_13
  DS_09 --> SCR_13
  RULES_10a --> SCR_13
  RULES_10b --> SCR_13
  TEST_03 --> SCR_13
  SCR_07a --> SCR_14
  DS_09 --> SCR_14
  SCR_07b --> SCR_15
  RULES_13 --> SCR_15
  SCR_07a --> SCR_16
  NAT_05 --> SCR_16
  CLI_05 --> SCR_16
  SCR_12 --> SCR_17
  SCR_13 --> SCR_17
  RULES_11a --> SCR_17
  RULES_11b --> SCR_17
  I18N_06 --> SCR_17
```

### NAT

```mermaid
flowchart LR
  classDef ext stroke-dasharray: 5 5
  AUTH_02["AUTH-02"]:::ext
  AUTH_03["AUTH-03"]:::ext
  CLI_02b["CLI-02b"]:::ext
  CLI_02c["CLI-02c"]:::ext
  CLI_03["CLI-03"]:::ext
  DS_05["DS-05"]:::ext
  MAP_07["MAP-07"]:::ext
  PLAT_01["PLAT-01"]:::ext
  PLAT_09["PLAT-09"]:::ext
  PLAT_10["PLAT-10"]:::ext
  SPK_S2["SPK-S2"]:::ext
  SPK_S3["SPK-S3"]:::ext
  SPK_S4["SPK-S4"]:::ext
  SPK_S5["SPK-S5"]:::ext
  SPK_S6["SPK-S6"]:::ext
  SRV_07a["SRV-07a"]:::ext
  SRV_08["SRV-08"]:::ext
  SRV_09["SRV-09"]:::ext
  TEST_03["TEST-03"]:::ext
  NAT_01["NAT-01<br/>Capacitor 9 shells"]
  NAT_02["NAT-02<br/>Native bridge core and live updates"]
  NAT_03["NAT-03<br/>Native navigation chrome"]
  NAT_03b["NAT-03b<br/>Native navigation follow-ups"]
  NAT_04a["NAT-04a<br/>iOS location sharing and run Live Activity"]
  NAT_04b["NAT-04b<br/>Android location sharing"]
  NAT_05["NAT-05<br/>Push and local notifications"]
  NAT_06["NAT-06<br/>Native passkeys and social sign-in"]
  NAT_07a["NAT-07a<br/>Capture and background uploads"]
  NAT_07b["NAT-07b<br/>Offline packs and the deadline courier"]
  NAT_07c["NAT-07c<br/>Native courier route fix"]
  NAT_08["NAT-08<br/>Native crash capture"]
  NAT_08b["NAT-08b<br/>Native session-end diagnostics"]
  NAT_09["NAT-09<br/>Store readiness"]
  PLAT_01 --> NAT_01
  CLI_03 --> NAT_02
  SPK_S6 --> NAT_02
  NAT_02 --> NAT_03
  DS_05 --> NAT_03
  SPK_S5 --> NAT_03
  NAT_03 --> NAT_03b
  NAT_02 --> NAT_04a
  SRV_09 --> NAT_04a
  SPK_S4 --> NAT_04a
  NAT_02 --> NAT_04b
  SRV_09 --> NAT_04b
  SPK_S4 --> NAT_04b
  NAT_02 --> NAT_05
  SRV_08 --> NAT_05
  NAT_02 --> NAT_06
  AUTH_02 --> NAT_06
  AUTH_03 --> NAT_06
  SPK_S3 --> NAT_06
  NAT_02 --> NAT_07a
  SRV_07a --> NAT_07a
  NAT_02 --> NAT_07b
  MAP_07 --> NAT_07b
  CLI_02b --> NAT_07b
  SPK_S2 --> NAT_07b
  NAT_07b --> NAT_07c
  CLI_02c --> NAT_07c
  NAT_02 --> NAT_08
  PLAT_09 --> NAT_08
  NAT_08 --> NAT_08b
  NAT_04a --> NAT_09
  NAT_04b --> NAT_09
  PLAT_10 --> NAT_09
  TEST_03 --> NAT_09
```

### TEST

```mermaid
flowchart LR
  classDef ext stroke-dasharray: 5 5
  AUTH_05["AUTH-05"]:::ext
  CLI_02a["CLI-02a"]:::ext
  MAP_01["MAP-01"]:::ext
  NAT_07a["NAT-07a"]:::ext
  RULES_02["RULES-02"]:::ext
  RULES_03a["RULES-03a"]:::ext
  RULES_05["RULES-05"]:::ext
  RULES_06["RULES-06"]:::ext
  SCR_05b["SCR-05b"]:::ext
  SCR_08["SCR-08"]:::ext
  SCR_13["SCR-13"]:::ext
  SRV_05["SRV-05"]:::ext
  SRV_06["SRV-06"]:::ext
  SRV_09["SRV-09"]:::ext
  SRV_11["SRV-11"]:::ext
  TEST_01a["TEST-01a<br/>Fixtures: catalogs, people and maps"]
  TEST_01b["TEST-01b<br/>Fixtures: games in every state"]
  TEST_03["TEST-03<br/>`simbot`"]
  TEST_04["TEST-04<br/>Load tests"]
  TEST_02["TEST-02<br/>Visibility canary suite"]
  TEST_05["TEST-05<br/>Security and privacy review"]
  TEST_06["TEST-06<br/>Accessibility audit and outdoor test"]
  RULES_02 --> TEST_01a
  RULES_03a --> TEST_01a
  MAP_01 --> TEST_01a
  TEST_01a --> TEST_01b
  RULES_05 --> TEST_01b
  CLI_02a --> TEST_03
  SRV_06 --> TEST_03
  RULES_06 --> TEST_03
  TEST_03 --> TEST_04
  SRV_09 --> TEST_04
  SRV_05 --> TEST_02
  SRV_09 --> TEST_05
  SRV_11 --> TEST_05
  AUTH_05 --> TEST_05
  NAT_07a --> TEST_05
  SCR_13 --> TEST_06
  SCR_08 --> TEST_06
  SCR_05b --> TEST_06
```

### Workstream overview

Each edge means tasks in one workstream depend on tasks in another. The label is the number of such dependencies.

```mermaid
flowchart LR
  PLAT["PLAT"]
  SPK["SPK"]
  RULES["RULES"]
  GEO["GEO"]
  MAP["MAP"]
  SRV["SRV"]
  AUTH["AUTH"]
  I18N["I18N"]
  DS["DS"]
  CLI["CLI"]
  SCR["SCR"]
  NAT["NAT"]
  TEST["TEST"]
  AUTH -- 1 --> MAP
  AUTH -- 2 --> NAT
  AUTH -- 3 --> SCR
  AUTH -- 3 --> SEC
  AUTH -- 5 --> SRV
  AUTH -- 1 --> TEST
  CLI -- 3 --> NAT
  CLI -- 1 --> PLAT
  CLI -- 11 --> SCR
  CLI -- 2 --> SEC
  CLI -- 1 --> TEST
  DS -- 1 --> CLI
  DS -- 1 --> NAT
  DS -- 14 --> SCR
  GEO -- 1 --> CLI
  GEO -- 1 --> RULES
  GEO -- 2 --> SRV
  I18N -- 1 --> AUTH
  I18N -- 1 --> DS
  I18N -- 1 --> RULES
  I18N -- 2 --> SCR
  I18N -- 1 --> SPK
  I18N -- 1 --> SRV
  MAP -- 3 --> GEO
  MAP -- 1 --> NAT
  MAP -- 1 --> RULES
  MAP -- 5 --> SCR
  MAP -- 2 --> SPK
  MAP -- 1 --> SRV
  MAP -- 1 --> TEST
  NAT -- 1 --> I18N
  NAT -- 3 --> PLAT
  NAT -- 1 --> SCR
  NAT -- 3 --> SEC
  NAT -- 7 --> SPK
  NAT -- 1 --> TEST
  PLAT -- 1 --> CLI
  PLAT -- 1 --> DS
  PLAT -- 2 --> MAP
  PLAT -- 3 --> NAT
  PLAT -- 1 --> RULES
  PLAT -- 6 --> SEC
  PLAT -- 3 --> SRV
  RULES -- 1 --> CLI
  RULES -- 1 --> GEO
  RULES -- 4 --> I18N
  RULES -- 7 --> SCR
  RULES -- 7 --> SRV
  RULES -- 4 --> TEST
  SCR -- 3 --> TEST
  SPK -- 1 --> DS
  SPK -- 6 --> NAT
  SRV -- 3 --> AUTH
  SRV -- 5 --> CLI
  SRV -- 4 --> NAT
  SRV -- 6 --> PLAT
  SRV -- 2 --> RULES
  SRV -- 9 --> SCR
  SRV -- 1 --> SEC
  SRV -- 5 --> TEST
  TEST -- 4 --> DS
  TEST -- 1 --> NAT
  TEST -- 3 --> SCR
  TEST -- 1 --> SRV
```

