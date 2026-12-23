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
