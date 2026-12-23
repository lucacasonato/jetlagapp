# Implementation status

Tracks tasks from `plan/06_work_breakdown.md`. Updated by the coordinator
whenever a task changes state. A task starts as soon as all its dependencies
are merged (not wave by wave).

States: `in progress` (worker assigned), `review` (worker done, coordinator
checking), `done` (merged to `main`), `blocked` (reason in notes).

## Summary

- Done: 8 / 134
- In progress: 11
- Blocked: 1

## Tasks

| Task | Lane | State | PR | Notes |
|---|---|---|---|---|
| `PLAT-01` | Platform | done | #1 | Added `.claude/` to `.gitignore` in review (worktrees live there). |
| `PLAT-02` | Platform | done | #2 | Rules cover `.ts`/`.tsx`. Svelte versions of the UI text/style rules move to `DS-03`. |
| `RULES-01` | Rules | done | #3 | Added `@noble/hashes` (sync HMAC-SHA256 in browsers, for seed verification). Metric "found" distance is a 1.5 m placeholder (rules only say 5 ft). |
| `SRV-01` | Server | done | #4 | Switched to `@jetlag/time` `Clock` after RULES-01 landed. |
| `CLI-03` | Native A | done | #5 | Found a gap: no task covers the web service worker (push taps, offline shell). Proposed `CLI-05`, awaiting approval. |
| `MAP-01` | Maps | done | #7 | Contract in `@jetlag/geo/format`, generator in `pipelines/maps/synthetic/`. Bundle is canonical JSON + gzip (per 05; 02 said protobuf/FlatBuffers, awaiting confirmation). Layer files listed as absent for now. |
| `DS-01` | Design system | done | #8 | Six plan colour values miss their own contrast targets; recorded as known failures in the test. Fix awaiting approval. |
| `NAT-01` | Native A | in progress | | |
| `I18N-01` | Client | in progress | | |
| `SRV-02` | Server | in progress | | |
| `SRV-03` | Server | in progress | | |
| `RULES-02` | Rules | in progress | | |
| `RULES-03a` | Rules | in progress | | |
| `RULES-04` | Rules | in progress | | |
| `RULES-12` | Rules | in progress | | |
| `GEO-01` | Geo | in progress | | |
| `GEO-02` | Geo | in progress | | |
| `DS-02` | Design system | in progress | | |
| `PLAT-03` | Platform | blocked | | Docker (OrbStack) daemon not running on the dev machine. Candidates checked: Garage, versitygw, SeaweedFS (MinIO out, no published image). |

## Waiting on the product owner

- `PLAT-05` (Railway environments): needs Railway project access.
- Decisions: DS-01 colour fixes, `CLI-05` web service worker task, MAP-01 bundle encoding (see notes above).
