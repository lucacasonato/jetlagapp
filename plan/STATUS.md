# Implementation status

Tracks tasks from `plan/06_work_breakdown.md`. Updated by the coordinator.

States: `in progress` (worker assigned), `review` (worker done, coordinator
checking), `done` (merged to `main`), `blocked` (reason in notes).

| Task | State | Notes |
|---|---|---|
| `PLAT-01` | done | PR #1. Added `.claude/` to `.gitignore` in review (worktrees live there). |
| `RULES-01` | in progress | [Rules] |
| `SRV-01` | in progress | [Server] |
| `MAP-01` | in progress | [Maps]. Contract in `packages/geo/src/format/` (`@jetlag/geo/format`), generator in `pipelines/maps/synthetic/` (coordinator decision, the plan named no package). |
| `CLI-03` | in progress | [Native A] |
| `DS-01` | in progress | [Design system] |
| `PLAT-02` | in progress | [Platform] |
| `NAT-01` | blocked | Waiting for Android SDK platform 37 on the dev machine. |
