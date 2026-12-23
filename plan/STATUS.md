# Implementation status

Tracks tasks from `plan/06_work_breakdown.md`. Updated by the coordinator
whenever a task changes state. A task starts as soon as all its dependencies
are merged.

States: `in progress` (worker assigned), `review` (worker done, coordinator
checking or merging), `done` (merged to `main`), `blocked` (reason in notes).

## Summary

- Done: 17 / 136
- Review: 6
- In progress: 1
- Blocked: 1 (partly)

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
| `NAT-01` | Native A | review | | App id `dev.lcas.jetlagapp`. Debug and release build on Xcode 26.2 and Android SDK 37. |
| `SRV-03` | Server | review | | oRPC 1.17.4; policy on every route enforced at type level and startup. |
| `DS-02` | Design system | review | | Storybook 11 with triptych and toggles. Linux visual baselines must be generated in CI on first run. |
| `GEO-01` | Geo | review | | Karney geodesics, kdbush/flatbush indexes, bundle reader. |
| `I18N-01` | Client | review | | MF2 compiler and runtime; golden tests pass in Deno, Vitest and real Chrome. |
| `PLAT-05` | Platform | blocked (partly) | | Railway project `jetlagapp` created (EU West): staging and production, `api` service, volume, 5 buckets; staging serves `/readyz`. `main` → staging auto-deploy needs the Railway GitHub app granted access to the repo. Production can't start until real drivers exist. |
| `GEO-02` | Geo | in progress | | |
| `PLAT-04` | Platform | waiting | | Needs `NAT-01` merged. |

Note: three earlier PRs (#1, #6) were closed rather than merged: #1 was
rebased before merge, #6 was opened by mistake. #12 and #13 were the
SRV-02 and RULES-03a PRs.

## Waiting on the product owner

- Railway: grant the Railway GitHub app access to `lucacasonato/jetlagapp`
  (Railway → Account settings → Integrations), for staging auto-deploy.
