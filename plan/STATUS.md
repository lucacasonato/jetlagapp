# Implementation status

Tracks tasks from `plan/06_work_breakdown.md`. Updated by the coordinator
whenever a task changes state. A task starts as soon as all its dependencies
are merged.

States: `in progress` (worker assigned), `review` (worker done, coordinator
checking or merging), `done` (merged to `main`), `blocked` (reason in notes).

## Summary

- Done: 57 / 141 tasks (plus CI and fix PRs)
- Merging (PR open or queued): 8
- In review: 0
- In progress: 13
- Waiting (dependencies or devices): 3
- Blocked: none

Merging is done by a dedicated merge worker: it opens PRs for all reviewed tasks
right away, then polls every open PR, merging each as soon as its CI is green
and rebasing any that conflict. It reports each merge or failure.

## Tasks

| Task | Lane | State | PR | Notes |
|---|---|---|---|---|
| `PLAT-01` | Platform | done | #1 | Added `.claude/` to `.gitignore` (worktrees live there). |
| `PLAT-02` | Platform | done | #2 | Rules cover `.ts`/`.tsx`. Svelte versions of the UI text/style rules move to `DS-03`. |
| `RULES-01` | Rules | done | #3 | Added `@noble/hashes` for browser-verifiable seed commits. Metric "found" distance is a 1.5 m placeholder (rules only say 5 ft). |
| `SRV-01` | Server | done | #4 | Uses `@jetlag/time` `Clock`. |
| `CLI-03` | Native A | done | #5 | Led to new task `CLI-05` (web service worker), approved. |
| `MAP-01` | Maps | done | #7 | Contract in `@jetlag/geo/format`, generator in `pipelines/maps/synthetic/`. Bundle is canonical JSON + gzip (approved). Layer files listed as absent for now. |
| `DS-01` | Design system | done | #8 | |
| `RULES-12` | Rules | done | #9 | Events register in `packages/rules/src/events.ts`. |
| `RULES-02` | Rules | done | #10 | Layer ids aligned to MAP-01 keys, checked by a cross-package test. Added `measures` for photo specs; metric ½ mile is unprinted (Q-CAT-1). |
| `DS-01b` | Design system | done | #11 | Contrast fixes (approved); values recorded in 04 §2.2.8. |
| `SRV-02` | Server | done | #12 | `node:sqlite`; outboxes in `ephemeral.db` per 05 §3.1. Kysely deferred to the first task that needs a query builder. |
| `RULES-03a` | Rules | done | #13 | Map layer ids shared with questions (`map-layers.ts`). `post_office` id to be added with RULES-03b. |
| `PLAT-03` | Platform | done | #14 | Local S3 is versitygw (beat Garage and SeaweedFS on native TLS and CORS). `pnpm dev:setup` has been run on the dev machine. |
| `RULES-04` | Rules | done | #15 | Positions on pause/day end moved into owner-only `ResumePositionPinned` events. |
| `NAT-01` | Native A | done | #26 | App id `dev.lcas.jetlagapp`. Debug and release build on Xcode 26.2 and Android SDK 37. |
| `SRV-03` | Server | done | #33 | oRPC 1.17.4; policy on every route enforced at type level and startup. |
| `DS-02` | Design system | done | #19 | Storybook 11 with triptych and toggles. Linux visual baselines are generated in CI on first run. |
| `GEO-01` | Geo | done | #16 | Karney geodesics, kdbush/flatbush indexes, bundle reader. |
| `I18N-01` | Client | done | #17 | MF2 compiler and runtime. CI failure fixed: golden tests no longer depend on ICU data; Deno pinned to 2.9.5. |
| `PLAT-05` | Platform | done | #25 | Railway project, staging and production, api with volume, 5 buckets. `main` → staging auto-deploy attached; first builds failed on the red-main type error (fixed by #35). A successful auto-deploy still needs confirming after #35. |
| `GEO-02` | Geo | done | #18 | 277 golden answer cases; run as GEO-03/04 implement answers. |
| `AUTH-01` | Server | done | #71 | Accounts, sessions, refresh with reuse detection and idempotent retries (sealed 2-minute replay), devices, push route. Cookie transport for web is AUTH-02. |
| `SRV-05` | Server | merging | #70 | Realtime gateway; privacy test; new hider team never gets earlier runs' unrevealed events. Membership lookup waits for SRV-06. |
| `SRV-07a` | Server | done | #66 | Presigned uploads with hash verification and resume; private downloads. Paths changed from `/{id}:complete` to `/{id}/complete` because oRPC can't route `:verb` suffixes (plan updated for all such paths). |
| `PLAT-09` | Platform | merging | #74 | Error ingest, web capture, private source maps, resolve API, OTLP scrub relay that fails closed. Railway OTLP/JSON acceptance to verify after deploy. |
| `RULES-08` | Rules | merging | #72 | Powerups and Move; seekers enter physical dice; randomized custom radar deadline starts on submit. Gap: a roll pending while the pool changes can't be released. |
| `RULES-09` | Rules | done | #67 | Curse framework, all cost types, lock, timers, clear flow, constraints, watches; reference curses Mediocre Travel Agent and Jammed Door. Plan inconsistency: a fizzled curse is hider-only (03) vs public (01 §2.2); built as hider-only. Seeker push on CurseCast waits for catalog messages. |
| `SRV-10` | Geo | done | #68 | GeoPort on the geo engine, per-version LRU cache, replay log. Not yet wired into the game runtime; curse condition adapter left for RULES-09. |
| `NAT-02` | Native A | merging | #76 | Bridge hello, generated Swift/Kotlin types, live updates with RSA signing and last-good restore. Committed public key is a placeholder: PLAT-11 must set the production key. |
| `PLAT-12` | Platform | merging | | E2E commands for web, iOS, Android and mixed; sim-clock and probe dev endpoints (local/test only); port preflight and offsets. Open: iOS/mixed not in CI (macOS runners have no Docker); Maestro untested. |
| `DS-04a` | Design system | in progress |  | Actions and inputs. Also fixing Pressable after product owner review: Android ripple from the touch point, compositor-only animation that completes on quick taps, and nested looks leaking styles (nearest look must win). |
| `DS-04b` | Design system | in progress |  | |
| `RULES-10a` | Rules | merging |  | 16 base curses with edge cases; Hangman is manual outcome logging (in-app mini-game is v1.x). Computed next-question constraints moved to RULES-11b (expansion curses). |
| `RULES-10b` | Rules | merging | | Seven curses plus question rewards wired into the deck and `QuestionClosed` emitted after offers resolve. |
| `RULES-11b` | Rules | in progress |  | |
| `RULES-13` | Rules | in progress |  | |
| `SRV-07b` | Server | in progress |  | |
| `MAP-04c` | Maps | in progress |  | Landmass, admin borders, feature index, review segments into the shared candidates file; no-rail regions become a validation entry. |
| `MAP-05` | Maps | in progress |  | Validation report, per-question availability per game size, deck advisories. |
| `AUTH-02` | Server | in progress | | Email code, magic link, passkeys, rate limits; also the web refresh cookie and CSRF check. |
| `AUTH-03` | Server | in progress | | Apple and Google ID tokens with `jose`, no automatic linking, dev OIDC issuer. |
| `AUTH-04` | Server | in progress | | Unlock challenge bank import (format and tooling only; product owner provides content), keyed hashes, lockout, entitlements. |

| `RULES-03b` | Rules | done | #20 | 80 expansion cards and presets. Balanced preset adjusted in RULES-03c (R13). |
| `RULES-05` | Rules | done | #22 | Run lifecycle. Uses 150 m station-distance warning default; hiding-spot correction not built (PLAN Q8 open). |
| `TEST-01a` | Geo | done | #23 | Fixtures; map loader needs an alias in Storybook (DS-03 to check). |
| `SRV-04` | Server | done | #24 | Actors, scheduler, sim clock, outage-grace hook. Which timers get grace is still open (PLAN Q19). |
| `MAP-02` | Maps | done | #30 | Ran end to end on the local stack with Monaco. Map size cap is a placeholder (60,000 km², 2 GiB extract; PLAN Q5 open). No CI job builds the pipeline image yet. |
| `I18N-02` | Platform | done | #27 | Release gate `deno task i18n:release`; `messages/VOICE.md` written. Tree-shaken reachability waits for the web build. |
| `GEO-03` | Geo | done | #28 | 155 golden cases pass (radar, thermometer, measuring, admin divisions). DEM and FlatGeobuf readers still needed (later task). |
| `I18N-04` | Content | done | #29 | Drafts from the rulebook, all `draft`. Product owner review list in `content/en/REVIEW_NOTES.md`: rulebook text that conflicts with V2-1 ("your mapping app", Google Maps, compass), six literal numbers the catalog can't hold yet (e.g. high-speed rail speeds), wording the agent wrote. |
| `I18N-05` | Content | done | #34 | 50 articles, 504 draft messages, rendered for every size and unit system. Product owner: decide on the mapping-apps article (contradicts V2-1; banner added), metric gaps (found distance, ½ mile). Follow-up needed: move its review file to the I18N-02 format, and fix the compiler typing of `.match $units`. |
| `CI-gallery` | Platform | done | #32 | Gallery job in its own workflow, runs only on gallery-relevant paths (incl. `mise.toml`). `ci.yml` skips when only `plan/`, `rules/` or `PLAN.md` change (Markdown, workflows and native dirs still trigger it: fmt and NAT-01's config test read them). |
| `PLAT-04` | Platform | done | #56 | Both apps launch on simulators against the local api with trusted TLS; GPX route replay. Android AVD uses a google_apis image (Play Store images refuse adb root). iOS web console isn't readable from tools. Fixed ports clash if two stacks run at once. |
| `RULES-03c` | Rules | done | #31 | Balanced deck: 12 base + 24 expansion curses, 36 of 142 cards (25.4%). Dice count as app-provided, not props. |
| `RULES-05b` | Rules | done | #38 | R14 and R15 implemented. Note for `SRV-06`: the server's `GameDefinition` still uses the lifecycle machine; wire the play machine and `outageGraceIntent` there. |

| `RULES-06` | Rules | done | #58 | Questions engine done (98 new tests). Lands after RULES-07; `createPlayMachine` takes a ports object. Plan docs §4.6/§3.4 need updating for veto/randomize system intents and reminder timing. Move windows (RULES-08) only tested with hand-built state. |
| `RULES-07` | Rules | done | #44 | Deck, hand, scoring, standings done. Adding a settlement timeout (PT5M game clock, then automatic resolution) so an unresponsive hider can't block scoring. Gap for later: `error.*` rejection codes from rules have no catalog messages yet. |
| `DS-03` | Design system | done | #60 | Providers, foundations, formatters, Svelte lint rules incl. V2-17 view imports; axe 636/636. Stories are `beta` (manual a11y checks and copy review not done). |
| `SRV-08` | Server | done | #45 | APNs, FCM, Web Push and local drivers, token registry, per-event policy, catalog rendering, outbox; privacy test passes. Notes for later: renderer uses the reference MF2 runtime until there's a server build step; token registration route waits for SRV-03; `PUSH=local` needs `--allow-run=xcrun,adb` in `dev:server`; NAT-05 must listen for broadcast action `app.jetlag.debug.DEV_PUSH`. |
| `TEST-01b` | Geo | done | #37 | 24 game and run states generated through the real play machine. Question and curse states are extension points (RULES-06/09). |
| `PLAT-07` | Platform | done | #51 | Litestream to the backups bucket, volume backup schedules, nightly cron restoring from the replica with a state-hash check, age-encrypted off-site copy. Off-site provider not chosen (PLAN Q21): production's nightly job fails until configured. |
| `PLAT-08` | Platform | done | #43 | Code done (metrics, tracing, dashboards, pager relay); OTEL must be set at compile time (fixed in Dockerfile). Not yet verified on Railway: custom metrics ingestion (docs say OTLP is traces-only), monitors and webhook need the Railway UI. Security follow-up: Deno's built-in spans record `url.full`/`url.query`, which can carry tokens; scrub before production (PLAT-09). Product owner: pick the alert destination. |
| `I18N-06` | Content | done | #41 | All 80 expansion cards drafted; finishing after #35 (key check uses all cards). Rules-lane follow-ups found: Blind Wanderer's condition label reads the wrong argument; Tiny/Prosperous Home 50% and Impenetrable Fog's hour have no catalog arg. |
| `GEO-04` | Geo | done | #42 | All 277 golden cases pass. Layer, street and DEM file readers still missing (new task GEO-07). |
| `GEO-05` | Geo | done | #48 | Curse conditions, transit/zone classifiers, end-game detection, Time Trap pass-through; 139 fixture cases. Later: Strider/Data Leak trail checks and the bus same-side-of-road check (`TODO(GEO-05b)`); street layer joins GEO-04's street graph via GEO-07. |
| `CI-timeouts` | Platform | done | #40 | Hang was apt stalling on a slow Ubuntu mirror during `playwright install --with-deps` on cache misses. Browser download and system deps split, apt retries/timeouts, per-step timeouts, gallery job 20 min. |
| `RULES-03d` | Rules | done | #64 | Catalog values, `:jl:speed`, Blind Wanderer fix, allowlist down to one prose example. Being rebased onto I18N-06 so the expansion content binds the new arguments before the PR. |
| `MAP-03` | Maps | done | #63 | Transit feeds, station merging, lines and patterns, overrides, attribution; verified on Monaco and Luxembourg (3,301 stations, ~40 s). Gaps: the transit review queue isn't persisted (should join MAP-04a's candidates file, for MAP-06b); gtfsclean fixes not applied; some catalog resolvers unsupported. |
| `MAP-04a` | Maps | done | #59 | 17 categories with tag mapping, signals and review queue; admin level rules with country defaults; verified on Liechtenstein and Bremen. Later: apply curation decisions (MAP-06b), stations from MAP-03, a job that prepares Overture/Wikidata/OurAirports files. |
| `MAP-04b` | Maps | done | #69 | Coastline, water, borders, streets, DEM; verified on Monaco, Liechtenstein, Isle of Man. One coastline width (1.6 km; imperial 1 mi is 9 m off). Leftovers moved to new task MAP-04c. |
| `MAP-07` | Maps | done | #57 | Pack manifests and file-level deltas verified end to end on Monaco. Gap: no tile-level basemap delta (a basemap build change re-downloads the basemap); follow-up needed. The api must pass `previousVersion` when submitting builds (MAP-06a). |
| `PLAT-10` | Platform | done | #50 | PR native builds and tag-driven release lanes; signed paths need the accounts and secrets in `apps/ios/README.md` / `apps/android/README.md` (product owner). |
| `I18N-03` | Native B | done | #46 | Native string catalogs generated; both shells build. Native messages are draft, so the release gate flags them until reviewed. |
| `SPK-S6` | Native B | done | #54 | Pass on Android and iOS. Decisions (product owner): sign bundles with RSA-2048 (plugin only verifies RSA); after a rollback the app restores the last good bundle immediately. Android emulator WebView needs extra cert handling for local TLS (see spike README). |
| `SPK-S2` | Native A | in progress |  | 500 MB offline pack through a native scheme handler with Range, and OPFS on web. |
| `SPK-S5` | Native A | done | #53 | Pass on iOS 26.3 simulator: keep the native tab bar. Re-measure tab-switch lag on a real device; NAT-03 must inject the inset CSS var at document start and handle the iOS 26 keyboard viewport. |
| `SPK-S7` | Client | merging | #77 | Pass under the reworded criterion (product owner): rules and locale-free messages identical on Deno, iOS, Android; compiled equals reference per engine; locale formatting is per platform. iOS has full German data (narrow durations are just more compact there). Real iOS 18 and native WebView Temporal untested. |
| `SPK-S1` | Native B | waiting |  | Needs physical reference devices (Pixel 6a, iPhone 12) or a decision to run on simulators. |
| `SPK-S3` | Native B | waiting |  | Needs a real device and a staging domain for passkeys. |
| `SPK-S4` | Native A | waiting |  | Needs physical phones for the 8-hour battery soak. |
| `GEO-06` | Geo | done | #61 | Elimination engine and worker, no hider data by construction; soundness test vs computeAnswer; ~140 ms full recompute on 8,500 stations. Later: DEM reader in the worker, catalog messages for elimination reasons. |
| `GEO-07` | Geo | in progress |  | FlatGeobuf, street and DEM readers; wires SRV-10's loader and GEO-06's worker DEM. |
| `CI-vr-baselines` | Platform | in progress |  | Start when DS-03 merges: commit VR baselines from a main run in the Playwright container, fail on missing baselines, trim the cross-browser matrix (Chromium all variants; WebKit/Firefox a subset), and look at the 6-minute interaction step. Baselines go in as a reviewable PR. |
Note: three earlier PRs (#1, #6) were closed rather than merged: #1 was
rebased before merge, #6 was opened by mistake. #12 and #13 were the
SRV-02 and RULES-03a PRs.

## Waiting on the product owner

- Nothing right now. Decided 2026-12-23: R13 (balanced preset), R14 (hiding spot), R15 (outage grace).
