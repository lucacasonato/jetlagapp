# Implementation status

Tracks tasks from `plan/06_work_breakdown.md`. Updated by the coordinator
whenever a task changes state. A task starts as soon as all its dependencies
are merged.

States: `in progress` (worker assigned), `review` (worker done, coordinator
checking or merging), `done` (merged to `main`), `blocked` (reason in notes).

## Summary

- Done: 31 / 138 (plus fix PR #35 and docs PR #36)
- Merging (PRs open, CI running): NAT-01 #26, MAP-02 #30, SRV-03 #33,
  I18N-05 #34, TEST-01b #37, RULES-05b #38
- In progress: 11 (incl. GEO-04, GEO-05, and a CI timeout fix)
- Blocked: none. `main` is green again after #35.

Merging is done by a dedicated merge worker: PRs for all reviewed tasks are
opened, CI runs in parallel, and each green PR is squash-merged on GitHub.
The merge worker reports each merge or failure to the coordinator.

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
| `NAT-01` | Native A | merging | | App id `dev.lcas.jetlagapp`. Debug and release build on Xcode 26.2 and Android SDK 37. |
| `SRV-03` | Server | merging | | oRPC 1.17.4; policy on every route enforced at type level and startup. |
| `DS-02` | Design system | done | #19 | Storybook 11 with triptych and toggles. Linux visual baselines are generated in CI on first run. |
| `GEO-01` | Geo | done | #16 | Karney geodesics, kdbush/flatbush indexes, bundle reader. |
| `I18N-01` | Client | done | #17 | MF2 compiler and runtime. CI failure fixed: golden tests no longer depend on ICU data; Deno pinned to 2.9.5. |
| `PLAT-05` | Platform | done | #25 | Railway project, staging and production, api with volume, 5 buckets. `main` → staging auto-deploy attached; first builds failed on the red-main type error (fixed by #35). A successful auto-deploy still needs confirming after #35. |
| `GEO-02` | Geo | done | #18 | 277 golden answer cases; run as GEO-03/04 implement answers. |

| `RULES-03b` | Rules | done | #20 | 80 expansion cards and presets. Balanced preset adjusted in RULES-03c (R13). |
| `RULES-05` | Rules | merging | | Run lifecycle. Uses 150 m station-distance warning default; hiding-spot correction not built (PLAN Q8 open). |
| `TEST-01a` | Geo | merging | | Fixtures; map loader needs an alias in Storybook (DS-03 to check). |
| `SRV-04` | Server | merging | | Actors, scheduler, sim clock, outage-grace hook. Which timers get grace is still open (PLAN Q19). |
| `MAP-02` | Maps | merging | | Ran end to end on the local stack with Monaco. Map size cap is a placeholder (60,000 km², 2 GiB extract; PLAN Q5 open). No CI job builds the pipeline image yet. |
| `I18N-02` | Platform | merging | | Release gate `deno task i18n:release`; `messages/VOICE.md` written. Tree-shaken reachability waits for the web build. |
| `GEO-03` | Geo | merging | | 155 golden cases pass (radar, thermometer, measuring, admin divisions). DEM and FlatGeobuf readers still needed (later task). |
| `I18N-04` | Content | merging | | Drafts from the rulebook, all `draft`. Product owner review list in `content/en/REVIEW_NOTES.md`: rulebook text that conflicts with V2-1 ("your mapping app", Google Maps, compass), six literal numbers the catalog can't hold yet (e.g. high-speed rail speeds), wording the agent wrote. |
| `I18N-05` | Content | merging | | 50 articles, 504 draft messages, rendered for every size and unit system. Product owner: decide on the mapping-apps article (contradicts V2-1; banner added), metric gaps (found distance, ½ mile). Follow-up needed: move its review file to the I18N-02 format, and fix the compiler typing of `.match $units`. |
| `CI-gallery` | Platform | merging | | Gallery job in its own workflow, runs only on gallery-relevant paths (incl. `mise.toml`). `ci.yml` skips when only `plan/`, `rules/` or `PLAN.md` change (Markdown, workflows and native dirs still trigger it: fmt and NAT-01's config test read them). |
| `PLAT-04` | Platform | waiting | | Needs `NAT-01` merged. |
| `RULES-03c` | Rules | merging | | Balanced deck: 12 base + 24 expansion curses, 36 of 142 cards (25.4%). Dice count as app-provided, not props. |
| `RULES-05b` | Rules | merging | | R14 and R15 implemented. Note for `SRV-06`: the server's `GameDefinition` still uses the lifecycle machine; wire the play machine and `outageGraceIntent` there. |

| `RULES-06` | Rules | in progress | |  |
| `RULES-07` | Rules | in progress | |  |
| `DS-03` | Design system | in progress | | Includes the Svelte lint port (from PLAT-02) and the V2-17 import rule. |
| `SRV-08` | Server | in progress | |  |
| `TEST-01b` | Geo | merging | | 24 game and run states generated through the real play machine. Question and curse states are extension points (RULES-06/09). |
| `PLAT-07` | Platform | in progress | | Off-Railway backup target still to be chosen (PLAN Q21). |
| `PLAT-08` | Platform | in progress | | Pager relay destination still to be chosen. |
| `I18N-06` | Content | in progress | | Draft from the rulebook transcription. |
| `GEO-04` | Geo | in progress | | Remaining matching variants and tentacles. |
| `GEO-05` | Geo | in progress | | Curse conditions, transit/zone classifiers, end-game detection. |
| `CI-timeouts` | Platform | in progress | | Product owner request: per-step CI timeouts, and fix the gallery browser install hang. |
Note: three earlier PRs (#1, #6) were closed rather than merged: #1 was
rebased before merge, #6 was opened by mistake. #12 and #13 were the
SRV-02 and RULES-03a PRs.

## Waiting on the product owner

- Nothing right now. Decided 2026-12-23: R13 (balanced preset), R14 (hiding spot), R15 (outage grace).
