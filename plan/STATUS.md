# Implementation status

Tracks tasks from `plan/06_work_breakdown.md`. Updated by the coordinator
whenever a task changes state. A task starts as soon as all its dependencies
are merged.

States: `in progress` (worker assigned), `review` (worker done, coordinator
checking or merging), `done` (merged to `main`), `blocked` (reason in notes).

## Summary

- Done: 118 / 174 tasks (plus CI and fix PRs)
- Merging (PR open or queued): 12
- In review: 3
- In progress: 5
- Waiting (dependencies or devices): 9
- Blocked: none

Merging is done by a dedicated merge worker. Every push is verified in a fresh clone
with a frozen install (full deno and pnpm checks) before CI runs once. Before each
merge, if main moved since the PR's CI base, the PR is re-checked locally on top of
the current main (no extra CI run); merges happen one at a time.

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
| `SRV-05` | Server | done | #70 | Realtime gateway; privacy test; new hider team never gets earlier runs' unrevealed events. Membership lookup waits for SRV-06. |
| `SRV-07a` | Server | done | #66 | Presigned uploads with hash verification and resume; private downloads. Paths changed from `/{id}:complete` to `/{id}/complete` because oRPC can't route `:verb` suffixes (plan updated for all such paths). |
| `PLAT-09` | Platform | done | #74 | Error ingest, web capture, private source maps, resolve API, OTLP scrub relay that fails closed. Railway OTLP/JSON acceptance to verify after deploy. |
| `RULES-08` | Rules | done | #72 | Powerups and Move; seekers enter physical dice; randomized custom radar deadline starts on submit. Gap: a roll pending while the pool changes can't be released. |
| `RULES-09` | Rules | done | #67 | Curse framework, all cost types, lock, timers, clear flow, constraints, watches; reference curses Mediocre Travel Agent and Jammed Door. Plan inconsistency: a fizzled curse is hider-only (03) vs public (01 §2.2); built as hider-only. Seeker push on CurseCast waits for catalog messages. |
| `SRV-10` | Geo | done | #68 | GeoPort on the geo engine, per-version LRU cache, replay log. Not yet wired into the game runtime; curse condition adapter left for RULES-09. |
| `NAT-02` | Native A | done | #76 | Bridge hello, generated Swift/Kotlin types, live updates with RSA signing and last-good restore. Committed public key is a placeholder: PLAT-11 must set the production key. |
| `PLAT-12` | Platform | done | #79 | E2E commands for web, iOS, Android and mixed; sim-clock and probe dev endpoints (local/test only); port preflight and offsets. Open: iOS/mixed not in CI (macOS runners have no Docker); Maestro untested. |
| `DS-04a` | Design system | done | #90 | 20 action and input components (beta) plus Pressable fixes from review: ripple at the press point, compositor-only, nearest look wins, iOS minimum fade. Stable needs the manual 04 §6.7 checks and copy review of 24 draft messages. |
| `DS-04b` | Design system | done | #91 | 36 display, feedback, container and overlay components (beta); Sheet with detents and drag, Dialog and Menu with full keyboard and focus handling. Unassigned components and the Button stand-in swap moved to new task DS-04c. Stable needs the manual 04 §6.7 checks. |
| `DS-04c` | Design system | done | #119 | Eight remaining components at beta with stories and interaction tests; button stand-ins replaced. Stable needs manual checks (incl. real camera for QrScanner, touch for MediaViewer). |
| `RULES-10a` | Rules | done | #78 | 16 base curses with edge cases; Hangman is manual outcome logging (in-app mini-game is v1.x). Computed next-question constraints moved to RULES-11b (expansion curses). |
| `RULES-10b` | Rules | done | #82 | Seven curses plus question rewards wired into the deck and `QuestionClosed` emitted after offers resolve. |
| `RULES-11b` | Rules | done | #105 | 46 of 50 expansion curses plus the computed next-question constraints. Long Shot is judged by the server at once (no hider confirm). 5-Minute King, Prophet, Empty Mind and Sniper effects moved to new task RULES-11c. |
| `RULES-11c` | Rules | done | #115 | All 50 expansion curses work (new deck operations, Sniper run end); server adapters for curse conditions and time traps; availability from the bundle. For SRV-13: supply `GameGeoOptions.hider()` from the location store. Waits for main to be green. |
| `RULES-13` | Rules | done | #85 | Corrections with refold and re-scoring, disputes, audit, intent classes, stale-fix rules. Later: server must refold after `CorrectionApplied` and send `RescoreRuns` (SRV-06); the 30 s self-undo window isn't built (not in done-when, needs a dependency rule); refold doesn't re-validate dependent events (correction UI should warn). |
| `SRV-07b` | Server | done | #96 | Separate media worker (ffmpeg, libvips): images, video and voice processed, GPS/EXIF/XMP/IPTC and location atoms stripped (verified on output bytes), hash re-checked, retention purge. Other players only ever get worker-made files (clean preview first). Later: `media-worker` service in `railway.ts`; `MediaView` fields for SRV-11. |
| `MAP-04c` | Maps | done | #88 | Landmass, admin borders, review segments and queues in one candidates section, per-station feature index; verified on Monaco, Liechtenstein, Malta (incl. no stations). Metro line layer and review warnings moved to new task MAP-04d. |
| `MAP-04d` | Maps | done | #113 | Metro line layer and index entries, empty-vs-not-built layers, review counts as warnings; verified on Hamburg (S-Bahn tagged light_rail in OSM counts as metro; authors can remove via line overrides). Waits for main to be green. |
| `MAP-05` | Maps | done | #87 | Validation report, availability for all 80 questions, deck advisories. Open: confirm limited-Street-View countries (CN, DE, IR assumed); 8 validation codes have no check yet (need exclusion zones, real borders, zone radius). SRV-10 should read availability from the bundle (passed to GEO-07). |
| `AUTH-02` | Server | done | #92 | Email code and magic link, passkeys, persistent rate limits keyed on the trusted proxy hop, web refresh cookie with CSRF check. Later: credentialed CORS; proof-of-work and App Attest/Play Integrity before sends; deploy env `AUTH_SECRET`, `RP_ID`, `WEB_ORIGINS`. |
| `AUTH-03` | Server | done | #93 | Apple and Google sign-in with jose, single-use nonces, no auto-linking (409), dev OIDC issuer; verified end to end locally. A missing name is stored as none (app prompts). Later: staging needs `IDP=real` plus client id env vars for social sign-in. |
| `AUTH-04` | Server | done | #94 | Unlock banks, keyed hashing with rotatable peppers, issuance with cooldown and lockout, entitlements, `deno task admin unlock` CLI. Product owner provides editions.json and per-edition bank files (format in the AUTH-04 PR); ops sets `UNLOCK_PEPPERS` and `UNLOCK_PEPPER_CURRENT` as sealed variables. |
| `AUTH-05` | Server | done | #95 | Deletion from a per-column data inventory (test fails on unclassified columns; canary scan), job runner, export archive. Open decision: deleted accounts survive up to 89 days in monthly backups, and re-applying deletions after a restore needs a ledger kept outside the DB. Export lacks games-as-seen until SRV-06. |
| `AUTH-06` | Server | done | #133 | Admin scopes from admin_users, recent-sign-in step-up for sensitive actions, CLI device-code sign-in. |
| `SRV-09` | Server | done | #86 | Location ingest, audience per 01 §9 (incl. reversed tracker, checked against the spec), silent in pauses/rest/Move, retention purge, stale-tracker push; sentinel privacy test. Later: wiring into `start.ts`/`main.ts` (with SRV-06); scoped location token (NAT-04a); `location.stale` stream event. |
| `SRV-11` | Server | done | #104 | Feed and chat with markdown subset, media/voice/location, reactions, edits, markers, Zipped Lip; media access now follows event visibility (fixes TEST-02 finding). For SRV-06: wire the play machine and room members (feed answers 503 until then) and bump `stateSchemaVersion` for `PlayState.feed`. |
| `SRV-13` | Server | done | #146 | Full play machine, real realtime auth, all services wired, view/intents/courier routes, e2e game. Staging drill not run: product owner must upload the Monaco map to the maps bucket, set the secrets in deploy/railway/staging-drill.md and apply railway.ts. Gaps in SRV-13b and CLI-02c. |
| `CLI-02c` | Client | review | | One real-stack test step fails on current main (delivered outbox record disappears); back with its worker. |
| `CLI-04b` | Client | merging |  | playFold handles all 19 redacted event types; property test and real server streams. Gaps in CLI-04c. |
| `CLI-04c` | Client | waiting |  | Refold on corrections; hidden-card tolerance. Waits for CLI-04b. |
| `NAT-07c` | Native B | waiting |  | Native courier senders allow /courier/intents. Waits for CLI-02c. |
| `SRV-13b` | Server | merging | #160 | End-game detection, asserted answer checks, resume fixes, hider bonuses, room position retention, lease release, mapBuild frame, path-independent intent idempotency. Client must still handle the mapBuild frame (map editor screen) and the retention setting (lobby screen). |
| `SRV-14` | Server | done | #139 | Postmark mailer driver; replaced by SRV-14b (Brevo). |
| `SEC-08` | Native B | merging |  | Native upload/download allow-lists on both platforms. Product owner: set the real bucket hosts in Base.xcconfig and gradle.properties. |
| `SEC-07` | Server | merging |  | GitHub OIDC exchange, deploy/release scopes, audit rows, DEPLOY_TOKEN removed. Gate fails closed; ALLOW_PRE_OIDC_API only for the cutover run. Product owner after merge: GitHub environments staging-deploy and web-release, CI_OIDC_AUDIENCE and CI_OIDC_GRANTS (docs/ci-auth.md). |
| `SEC-06` | Platform | done | #148 | Renovate, audits, SBOMs, CODEOWNERS, digest pins. Product owner: install the Renovate app; decide a Code Owners bypass. |
| `SEC-05` | Platform | merging | #155 | Weekly drift check, sealed-secret test, CDN off, under-attack runbook. Product owner: create RAILWAY_TOKEN_STAGING (and optionally _PRODUCTION) GitHub secrets. |
| `SEC-04` | Platform | waiting |  | Website headers and app association files. Waits for CLI-01. |
| `SEC-03` | Server | done | #150 | Apple token sealed at sign-in, revoked on deletion. Product owner: set APPLE_TEAM_ID, APPLE_KEY_ID, APPLE_PRIVATE_KEY. Clients must send authorizationCode (SCR-01, NAT-06). |
| `SEC-02` | Server | waiting |  | Email send abuse controls. Waits for CLI-01 and NAT-06. |
| `SEC-01` | Server | merging |  | Sweeper purges security audit (1 y), client errors (30 d), idempotency keys (SQLite). Gaps in SEC-01b. |
| `SEC-01b` | Server | waiting |  | Game routes skip generic idempotency, push outbox prune, media delete_after at game end, admin audit retention. Waits for SEC-01. |
| `SRV-14b` | Server | done | #147 | Brevo driver replaces Postmark. Product owner: turn off Brevo tracking for the account and set BREVO_API_KEY and MAIL_FROM on staging before railway.ts is applied (deploy/railway/mail.md). |
| `TEST-02` | Platform | done | #98 | Scripted two-run canary game plus a per-event field-mutation suite; no leaks found. Found: media readable by any game member regardless of purpose (passed to SRV-11). Soothsayer, Gilded, Long Shot, chat and /view not covered until they exist. |
| `CLI-02a` | Client | done | #97 | Typed HTTP client with safe retries and refresh, WebSocket client with resume and backoff, clock offset; integration tests against the real server. Later: web cookie refresh once AUTH-02 lands; `/v1/games/{id}/view` for resync (SRV-06). |
| `CLI-02b` | Client | done | #117 | Durable store, outbox with classes, reconciliation, viewer-scoped caches, low-bandwidth mode; 15 offline browser scenarios pass. Later: intent route and view resync (SRV-13), courier handoff (NAT-07b), offline summary card (screens). |
| `RULES-11a` | Rules | done | #101 | Time Traps (automatic and claimed triggers), other expansion cards tested through scoring. TimeTrapPort server adapter moved to RULES-11c. |
| `PLAT-06` | Platform | done | #102 | Gate, drain order, outage measurement and grace verified in an in-process drill. Staging drill waits for SRV-06 (no games or client sign-in on staging yet). Needs: `railway config apply` on staging (checkSuites), `DEPLOY_TOKEN` on the staging api, GitHub secret `STAGING_DEPLOY_TOKEN` and variable `STAGING_API_URL`. |
| `NAT-05` | Native B | done | #103 | Push registration, nine 03 §7.2 channels (client-side mapping from server channels), tap routing, local reminders with exact alarms (draft Play justification in the Android README). Not verified: iOS tap, real APNs/FCM. |
| `NAT-07a` | Native B | done | #112 | Capture with on-device stripping (iOS video re-encoded under a 200 MiB cap), background uploads with resume after kill; verified on simulator and emulator. Waits for main to be green (#109). Not verified on hardware. |
| `MAP-08` | Maps | done | #114 | Monaco fixture (2.4 MB pack, hash-pinned loader, 11 hand-checked answers). Product owner decision from its finding: admin coverage counts land inside the border only (follow-up running). |
| `CI-coverage-land` | Maps | merging |  | Admin division coverage measured over land inside the border (sea excluded). |
| `RULES-14` | Rules | done | #123 | Base edge cases mapped to tests (7 new), seeded simulator: 1,000 games clean in 26 s, 150 in pnpm check; determinism checked. Expansion edge cases and expansion deck in the simulator are RULES-15. |
| `RULES-15` | Rules | done | #141 | Expansion edge cases, all 50 curses in the simulator; E-21/E-27 fixes; Duplicate copies curses; Rewind max(25 m, accuracy). |
| `DS-05` | Design system | done | #124 | Navigation hosts at beta. Fixing a real CI failure: swipe-back doesn't settle in WebKit on Linux. |
| `DS-06` | Design system | done | #127 | ~30 game, time, lobby, onboarding, auth and sync components at beta; timers render from deadline state on a server-corrected clock in m:ss. Room summary components and provider logos moved to DS-06b. |
| `DS-06b` | Design system | done | #132 | Room summary components at beta; sign-in buttons take the official marks once the product owner adds six SVGs to `packages/ui/src/onboarding/marks/` (list in onboarding.spec.md). |
| `CLI-04` | Client | done | #120 | Client rules fold and previews, elimination worker host (Deno and Chromium), hider's offline answer identical to the server (geo port moved into @jetlag/geo). |
| `NAT-07b` | Native A | done | #131 | Background pack downloads with resume, Range handler (iOS own `jetlag-pack:` scheme, plan updated), file-level deltas, deadline courier with idempotent hand-back; verified on simulator and emulator. Web OPFS packs moved to CLI-05. App CSP must allow `jetlag-pack:` (CLI-01). |
| `SRV-06` | Server | done | #128 | Rooms, teams, hashed invite links and codes, readiness and entitlement checks, game start with a sealed seed; realtime membership lookup. Invite path `/join/` and preview fields follow 03 (05 updated). For SRV-13: play-machine definition, RunSettings and deck from room settings, seed reveal at GameEnded, room archiving, `/view` route. |
| `MAP-06a` | Maps | done | #134 | Drafts with undo/redo and edit lock, publish with validation gate and changelog, versions, sandbox, sharing, forking, pinning API. Integrating with SRV-06's RoomService and the deletion inventory after #128 merges. For SRV-13: maps bucket wiring, realtime build progress. |
| `SRV-12` | Server | done | #126 | Admin CLI game replay, seed and geo verification with audited read-only admin routes; tested against the local stack. Staging blocked: admin scopes are hardcoded empty (new task AUTH-06) and staging runs no games until SRV-13. |
| `DS-07` | Design system | done | #135 | Feed components on SRV-11's API and CLI-02b's outbox states. |
| `DS-08` | Design system | done | #137 | Question and computed-answer components; seeker props can't carry hider-only fields. |
| `DS-09` | Design system | done | #136 | Card, curse, dice and pause components; seeker deck views get counts only. |
| `DS-12` | Design system | merging | #138 | Approved after Opus design review and coordinator check (celebration row bug and border bug fixed, receipt-style breakdown). |
| `DS-13f` | Design system | in progress | | Navigation, lists, game and lobby components (PlayerRow redesign); self-review then Opus review. |
| `DS-14` | Design system | review |  | Card faces, phone carousels, draw flip built; in Opus design review (clipped neighbour, dead space, flip gap frame). Real-Safari and Pixel-class fps checks open. |
| `DS-15` | Design system | in progress |  | Opus design pass on merged DS-05/06b/07/08/09 components; realistic dice and coin. |
| `DS-13e` | Design system | in progress | | Feedback, display and overlays per platform; self-review then Opus review. |
| `DS-13d` | Design system | in progress | | Selection controls per platform on the StateLayer; self-review then Opus review. |
| `DS-13c` | Design system | review |  | Fields per platform done with self-review; in Opus design review (dark search bar, iOS date fields). |
| `DS-13b` | Design system | done | #158 | Approved after Opus design review and coordinator screenshot check. StateLayer, buttons, swipe-to-confirm. |
| `DS-13a` | Design system | done | #159 | Approved after Opus design review and coordinator check. Needs the six official sign-in SVGs from the product owner. |
| `CLI-01` | Client | merging | #152 | SvelteKit SPA in apps/web, route tree, shell, CSP, native shells load it. Product owner: deploy the preview Website (apps/web/README.md; needs SPA fallback for paths with a dot). `pnpm dev:stack` doesn't start the web app yet. |
| `MAP-06b` | Maps | done | #145 | Curation API; decisions re-applied every build. Gaps moved to MAP-06c. |
| `MAP-06c` | Maps | done | #154 | Coast/water decisions, new-since queue, station bulk tools; pipeline selftest passed in the image. |
| `PLAT-11` | Platform | done | #153 | Live-update pipeline, manifest, freeze. Product owner: create the production signing key and set the secrets (tools/live-update/README.md). Gaps in PLAT-11b. |
| `PLAT-11b` | Platform | waiting |  | Channel from shell, sessions rule, admin push, scheduled symbolication. Waits for PLAT-11 and CLI-01. |
| `NAT-03` | Native A | done | #151 | Native tab bar, Android back, native alerts/menus/share/pickers; verified with XCUITest and adb (Maestro not installed). Gaps in NAT-03b. |
| `NAT-03b` | Native A | merging |  | Nav tests in CI (nav PRs, weekly, manual; ~1,600 billed macOS min/month), Android back-to-home animation. |
| `NAT-08` | Native B | done | #157 | Native crash capture and offline symbolication. Product owner: set SYMBOLS_* secrets in the store-release environment; the symbols bucket must exist. |
| `NAT-08b` | Native B | in progress |  | Native lastSessionEnd and webViewCrashes on iOS and Android. |
| `TEST-05` | Platform | done | #144 | Security review in docs/security-review.md: 11 pass, 16 exceptions, 9 fails with follow-ups SEC-01..08. Fixed: CORS, nosniff, allowBackup, canary log scan, DEPLOY_TOKEN blocking the admin API. |
| `TEST-03` | Platform | merging | #161 | simbot plays whole games over the real API (0 server errors on the local stack). simbot:e2e not in CI yet (suggested: e2e job, path-filtered, 15 min). Provisioning writes entitlements and the Monaco map directly until the dev-stack seed exists. |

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
| `SPK-S2` | Native A | done | #106 | Pass: 523 MB pack, resumable verified download (iOS, Android, web OPFS), scheme handler with Range, ~60 fps (display cap) on simulator/quiet emulator. Findings for NAT-07b: Android WebView Range quirks, iOS one-handler-per-scheme, .mjs MIME, Safari OPFS write quirk. |
| `SPK-S5` | Native A | done | #53 | Pass on iOS 26.3 simulator: keep the native tab bar. Re-measure tab-switch lag on a real device; NAT-03 must inject the inset CSS var at document start and handle the iOS 26 keyboard viewport. |
| `SPK-S7` | Client | done | #77 | Pass under the reworded criterion (product owner): rules and locale-free messages identical on Deno, iOS, Android; compiled equals reference per engine; locale formatting is per platform. iOS has full German data (narrow durations are just more compact there). Real iOS 18 and native WebView Temporal untested. |
| `SPK-S1` | Native B | waiting |  | Needs physical reference devices (Pixel 6a, iPhone 12) or a decision to run on simulators. |
| `SPK-S3` | Native B | waiting |  | Needs a real device and a staging domain for passkeys. |
| `SPK-S4` | Native A | waiting |  | Needs physical phones for the 8-hour battery soak. |
| `GEO-06` | Geo | done | #61 | Elimination engine and worker, no hider data by construction; soundness test vs computeAnswer; ~140 ms full recompute on 8,500 stations. Later: DEM reader in the worker, catalog messages for elimination reasons. |
| `GEO-07` | Geo | done | #89 | Own FlatGeobuf reader, DEM reader (bit-exact with the pipeline), street layer unified with conditions; server loader and elimination worker wired. Admin, landmass and metro layers stay unavailable until MAP-04c writes them. |
| `CI-vr-baselines` | Platform | merging |  | 8 parallel gallery jobs, no retries, static server, baselines in Git LFS (product owner decision), visual regression skipped per browser until baselines are committed. After merge: generate baselines on real CI and commit them as a reviewable PR. |
Note: three earlier PRs (#1, #6) were closed rather than merged: #1 was
rebased before merge, #6 was opened by mistake. #12 and #13 were the
SRV-02 and RULES-03a PRs.

## Waiting on the product owner

- Nothing right now. Decided 2026-12-23: R13 (balanced preset), R14 (hiding spot), R15 (outage grace).
