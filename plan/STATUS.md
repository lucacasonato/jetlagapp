# Implementation status

Tracks tasks from `plan/06_work_breakdown.md`. Updated by the coordinator.

States: `in progress` (worker assigned), `review` (worker done, coordinator
checking), `done` (merged to `main`), `blocked` (reason in notes).

| Task | State | Notes |
|---|---|---|
| `PLAT-01` | done | PR #1. Added `.claude/` to `.gitignore` in review (worktrees live there). |
| `RULES-01` | done | PR #3. Added `@noble/hashes` (sync HMAC-SHA256 that also runs in browsers, for seed verification). Open data question: metric value for "found" distance (rules only say 5 ft); placeholder 1.5 m. |
| `SRV-01` | review | [Server]. Rebased; worker switching to `@jetlag/time` `Clock`. |
| `MAP-01` | in progress | [Maps]. Contract in `packages/geo/src/format/` (`@jetlag/geo/format`), generator in `pipelines/maps/synthetic/` (coordinator decision, the plan named no package). |
| `CLI-03` | in progress | [Native A] |
| `DS-01` | in progress | [Design system] |
| `PLAT-02` | done | PR #2. Rules cover `.ts`/`.tsx`. Svelte versions of the UI text/style rules move to `DS-03` (first `.svelte` component). |
| `NAT-01` | blocked | Waiting for Android SDK platform 37 on the dev machine. |
