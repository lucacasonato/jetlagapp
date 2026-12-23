# 01 — Game model: rules → domain model

This section is the canonical translation of the _Hide and Seek_ rules (base game
+ Expansion Pack 1, as transcribed in `rules/`) into software. Every other
section (maps, layout, design system, tech stack) builds on the entities,
events, timers, catalogs and visibility rules defined here.

Where the rules are ambiguous this document **picks a default** (marked
**Default:**) and, where it matters, makes it a room setting. Every such choice
is also listed in [Open questions](#open-questions).

Source references use the form `[04/07]` = `rules/04_hiding/07_curses.md`,
`[X1/02]` = `rules/07_expansion_pack_1/02_curses.md`, `[deck]` = `rules/deck.md`,
`[xdeck]` = `rules/expansion_deck.md`. `V2-n` refers to the binding revision 2
decisions in `plan/00_brief.md` §4; `Rn` to the reconciliation decisions in
`PLAN.md`.

### Revision 2 changes

- **Map is the referee (V2-1).** The room's pinned player-map version decides
  every map fact. There is no external maps app, no `mapsApp` setting and no
  "≥5 Google reviews" rule. "Hints" are gone: each question has an
  `answerSource`. For `computed` questions the server computes the answer
  from the map and the hider anchor's location, and the hider reviews and
  sends it. The hider can send something else only under Trickster
  (the curse is cast openly, so seekers know a window is active and every
  answer in it carries the same "may be false" marker, but not which one is
  the lie) or when location data is missing or stale (the
  answer is then `asserted` and flagged). Photo questions stay `human`.
  Rewritten: §4.3–§4.8 (per-category semantics, Randomize for
  parameterised questions, Trickster). Many curse costs and constraints are
  now computed (§5.5). New validation levels apply (§8.1). The intent
  matrix (§8.2) and visibility matrix (§9) are updated. End-game start is
  now detected by the server (§2.4). Q-PROD-4 is resolved.
- **Hiding time starts when seeking starts (V2-3).** `hiderClockStartsAt` and
  Q-RULE-1 are removed. Updated: §0.2, §0.4, §3.1–§3.3, §7, E-37.
- **Units are a room setting only (V2-2).** `User.preferredUnits` no longer
  affects games (§0.1, §1.2).
- **Temporal (V2-4).** All time fields are `Temporal.Instant`,
  `Temporal.Duration` or `Temporal.ZonedDateTime` (game days and hard-out
  are in the room's IANA time zone). On the wire they are ISO 8601 / RFC 9557
  strings, never epoch numbers. Clock arithmetic is defined in Duration terms
  (§0.5, §1, §3, §7).
- **Settled product rules (V2-13).** Resume needs the pauser plus one member
  of each side, or a host force-resume with an explicit confirmation. A game
  day starts when the host starts it or when every team has given one
  confirmation. Deadline reminders go out at T−2 min, T−30 s, T+0, then
  every 2 min. Updated: §2.8, §3.4, §3.7, §3.8, events.
- **Offline (V2-5).** New §8.6 covers queued and late intents: idempotency,
  judging by receipt time (R9), which intents may be queued, and how stale
  locations affect computed answers and conditions. The intent matrix gains
  an *Offline* column.
- **Content files (V2-6).** Card texts, question texts and clarifications
  move out of the catalog into `content/<locale>/*.json`, keyed by stable
  IDs. The catalog keeps only IDs, numbers, enums and message-key
  references (§0.6, §4.1, §5.1).
- **Unlock and licensing (V2-8, V2-12).** The licensing concern (old
  Q-CAT-5) is gone. Okaihau Express lyrics ship as content. The unlock bank
  is supplied by the product owner (not modelled here).
- **Open questions pruned.** Q-RULE-1, Q-RULE-2, Q-RULE-5, Q-PROD-1 and
  Q-PROD-4 are resolved or removed. New questions cover end-game detection,
  borderline GPS fixes, Trickster counting and the Google-dependent curses.

## Contents

0. [Conventions and core rules summary](#0-conventions-and-core-rules-summary)
1. [Entity model](#1-entity-model)
2. [Event-sourced state and state machines](#2-event-sourced-state-and-state-machines)
3. [Timers and pause semantics](#3-timers-and-pause-semantics)
4. [Question catalog](#4-question-catalog)
5. [Card catalog](#5-card-catalog)
6. [Hand management](#6-hand-management)
7. [Scoring](#7-scoring)
8. [Validation matrix, corrections and disputes](#8-validation-matrix-corrections-and-disputes)
9. [Visibility matrix](#9-visibility-matrix)
10. [Edge cases](#10-edge-cases)
11. [Open questions](#open-questions)
12. [Dependencies on other sections](#dependencies-on-other-sections)

---

## 0. Conventions and core rules summary

### 0.1 Units and size-scaled values

```ts
type Size = 'S' | 'M' | 'L';
type UnitSystem = 'imperial' | 'metric';

/** A value that differs per game size. */
type BySize<T> = { S: T; M: T; L: T };

/** A length in the unit system it was printed in. Never converted. */
type Length =
  | { unit: 'ft' | 'mi' | 'in'; value: number }
  | { unit: 'm' | 'km' | 'cm'; value: number };

/**
 * The rules print imperial and metric values that are NOT exact conversions
 * (radar ¼ mi ↔ 500 m). The room's unit system selects which member is used —
 * both for display and for any server-side computation (D8, V2-2).
 */
type PairedLength = { imperial: Length; metric: Length };
type PairedLengthBySize = BySize<PairedLength>;

/** Catalog durations are Temporal.Duration (exact time, §0.5). */
type DurationBySize = BySize<Temporal.Duration>;
```

Rule: **every computation uses the value from the room's unit system.** A
metric room computes a ¼-mi radar as 500 m, not 402 m. If a value is only
printed in one system (e.g. "2 liters", "½ mile of streets traced") the catalog
stores it with `metric`/`imperial` explicitly set and flags any missing pair
for verification against the printed materials (see Open questions Q-CAT-1).

**Units are a room setting only (V2-2).** `RoomSettings.units` is chosen at
room creation. Every player in that game sees and computes with the same
unit set, everywhere: feed, cards, map scale, push text, curse values. There
is no per-user override in games. Outside games (map authoring, browsing the
rules) the user's locale picks the default unit system. Nothing in this model
stores a per-user unit preference for games.

### 0.2 Game-size table (authoritative constants)

| Constant | S | M | L | Source |
|---|---|---|---|---|
| Hiding period (not part of hiding time, V2-3) | 30 min | 60 min | 180 min | [01/05] |
| Hiding zone radius | ¼ mi / 500 m | ¼ mi / 500 m | ½ mi / 1 km | [04/02] |
| Standard question deadline | 5 min | 5 min | 5 min | [01/07] |
| Photo question deadline | 10 min | 10 min | 20 min | [01/07] |
| Move window | 10 min | 20 min | 60 min | [deck] Move |
| Question categories available | 5 (no tentacle) | 6 | 6 | [03/08], [04/07] Spotty Memory |
| Between-run planning | ≤10 min | ≤10 min | ≤10 min | [01/10] |
| Base hand limit | 6 | 6 | 6 | [01/08] |
| Hiding spot max distance from path/road | 10 ft / 3 m | same | same | [04/03] |
| Found distance | within 5 ft **and** spotted | same | same | [01/10] |
| Recommended rest period | ≥10 h | ≥10 h | ≥10 h | [02/04] |

### 0.3 The game loop in one paragraph

A **game** is an ordered list of **runs** (one per team per rotation; order
randomized at start, D2). Each run: optional ≤10-min **planning** → **hiding
period** (hider travels by valid transit to a station; seekers wait at the start
location, which is the previous hider's hiding spot for runs ≥2) → **seeking**
(seekers ask one question at a time; hider answers within the deadline and
draws/keeps cards; hider plays powerups and casts curses) → **end game** (seekers
inside the zone and off transit; hider fixes a hiding spot) → **found** (seekers
within 5 ft and have spotted the hider) → **settlement/scoring** (hider clock,
which starts when seeking starts, + time-bonus cards in hand + awards).
Winner = longest single run. The pinned player-map version is the referee for
every map fact. The server computes the answers to map-based questions, and
the hider reviews and sends them (§4.7).

### 0.4 Glossary additions (beyond brief D12)

| Term | Meaning |
|---|---|
| Hider clock | The run's hiding-time accumulator. Starts when seeking starts (V2-3). Pauses for game pause, rest, Move window, overdue questions. |
| Game clock | Active game time. Pauses only for game pause and rest. Drives deadlines, curse durations, cooldowns. |
| Wall clock | Real time. Drives only the hard-out timer, the schedule and the Sniper/Hangman response windows' *display*. |
| Draw offer | A server-revealed set of N cards from the top of the deck from which the hider keeps K. |
| Obligation | A pending action the server requires before certain other intents are accepted (e.g. reduce hand to limit). |
| Gate | The part of an active curse that prevents seekers from asking (and/or boarding transit) until a clear condition is met. |
| Watch | The part of an active curse that can award the hider a bonus later if a failure condition happens (Egg, Lemon, Water Weight, souvenir). |
| Curse lock | The rule that at most one gating curse may be active; while one is, no further curse may be cast ([04/07]). |
| Referee map | The published player-map version pinned by the game (`Game.mapSnapshot`). Its curated features and geometry define every map fact (V2-1). Reality never overrides it during a game. |
| Answer source | Per question: `computed` (server computes from referee map + locations; hider reviews and sends) or `human` (photo questions only). A map-based question whose map layer is not available on the referee map is disabled, not human. §4.1, §4.7. |
| Provenance | How a sent answer came about: `computed`, `trickster_override` (secret until run end), `asserted_location_unavailable`, `human`. §4.7. |
| Computed | A fact the server derives from the referee map and fresh location fixes and then enforces (§8.1). |
| Classifier | A computed but probabilistic judgement over location tracks (on/off transit, visited a station). The side whose fact it is may override it, and the override is flagged (§8.1). |
| Asserted | A fact recorded on a player's word, optionally with evidence. Physical facts are asserted, and so are computed facts whose location inputs are missing or stale (flagged). |
| Fresh fix | A location fix that is *usable*: no older than `FIX_MAX_AGE` (`PT60S`) at the moment it is used and with accuracy ≤ `FIX_MAX_ACCURACY` (50 m). Both are fixed constants owned by 02 §4.2.1, not room settings (§8.6). |

### 0.5 Time representation (Temporal, V2-4)

All time values in `@jetlag/rules`, the server and the clients use the TC39
Temporal API, with a polyfill where the runtime lacks it (05_tech_stack picks
it). There are no epoch numbers in code that crosses a module boundary, in
APIs, in events or in storage.

| Concept | Type in code | Wire / storage format | Example |
|---|---|---|---|
| A moment (event time, fix capture, deadline projection) | `Temporal.Instant` | RFC 9557 / ISO 8601 instant in UTC, ms precision | `2026-12-22T18:11:00.123Z` |
| A length of time (deadline, curse duration, hider clock, score, bonus value) | `Temporal.Duration`, **exact time only**: hours, minutes, seconds and sub-seconds, never years, months, weeks or days | ISO 8601 duration | `PT5M`, `PT2H10M`, `PT0S` |
| A human-scheduled local time (game-day start/end, hard-out) | `Temporal.ZonedDateTime` in the room's IANA zone | RFC 9557 with offset and bracketed zone | `2026-12-23T09:00:00+01:00[Europe/Zurich]` |
| Room time zone | `string` (IANA id) | IANA id | `Europe/Zurich` |
| Wall time of day without a date (e.g. "quiet hours" in 03) | `Temporal.PlainTime` | ISO time | `22:00` |

Rules for durations:

- Durations never use calendar units. Use `PT24H`, not `P1D`, so arithmetic
  never needs a `relativeTo` and is the same across DST changes. Values are
  stored balanced with `largestUnit: 'hour'`. The validators reject any
  duration that has a calendar component.
- Sums use `Temporal.Duration.prototype.add`. Comparisons use
  `Temporal.Duration.compare`. Differences between moments use
  `a.until(b, { largestUnit: 'hour' })`.
- Scaling (percentage bonuses, Tiny Home ×1.5, Seventh Seal ×2) is done by one
  helper, `scale(d, factor)`. It computes `d.total('millisecond') × factor`,
  rounds half-up to whole seconds and builds a new `Duration`. That helper is
  the only place a duration becomes a number, and the number never leaves
  the function.
- Scores and clocks are truncated to whole seconds when shown and when
  ranked. Events store full ms precision.

Rules for zoned times:

- `Room.timeZone` defaults to the time zone at the referee map's centroid
  (from 02_maps), falling back to the host device's zone. The host can change
  it in the lobby.
- Scheduled times are entered and stored as `ZonedDateTime`. The scheduler
  converts them with `.toInstant()` when the schedule is set and again on
  every boot, so tz-database updates apply. Nonexistent or ambiguous local
  times (DST gaps and folds) use `disambiguation: 'compatible'`, and the
  lobby shows the resolved offset.
- Everything that *happens* (events, fixes, deadlines) is an `Instant`. Clients
  render instants in the room's time zone in-game, so everyone sees the same
  clock face, and also show local time when the device zone differs.

Clock-skew: device timestamps (`clientCreatedAt`, `GeoFix.capturedAt`) are
corrected with the client's estimated server offset (measured on every
realtime sync, 05_tech_stack). They are used only to order a device's own
data and to judge fix staleness relative to that device's own intent. Never
use them for deadlines; deadlines go by server receipt time (R9, §8.6).

### 0.6 Catalog data vs. content files (V2-6)

The rules catalogs (`@jetlag/rules`: categories, questions, cards, conditions,
effects) contain **only** IDs, numbers, enums, Temporal values, paired lengths
and references to message keys. No user-visible string lives in the catalog
or in code. Every visible text lives in content files under
`content/<locale>/`, in Unicode MessageFormat 2 (MF2), keyed by stable IDs. The source
locale is `en`. Review status is tracked per key by the i18n tooling
(05_tech_stack).

| Content file | Keys (convention, derived from catalog IDs; never stored in the catalog) |
|---|---|
| `content/en/questions.json` | `question.category.<category>.name`, `.template`, `.answer.<answerKind>`; `question.<questionDefId>.subject`, `.clarification`, `.definitionRef` |
| `content/en/cards.json` | `card.<cardDefId>.name`, `.text`, `.cost`, `.clarification`, `.removalAdvice.<adviceId>` |
| `content/en/conditions.json` | `condition.<conditionId>.label` (cost and constraint conditions), `condition.<conditionId>.failed`, `condition.<conditionId>.assertedFlag` |
| `content/en/effects.json` | `effect.<effectRuleId>` (timed or persistent restriction rule texts), `clear.<clearId>.requirement` |
| `content/en/rules.json` | Rule clarifications and reference texts: `rules.<topic>.<id>` (e.g. `rules.curse_lock`, `rules.okaihau_lyrics`, `rules.found_definition`) |
| `content/en/game.json` | System feed items, settlement prompts, provenance badges, rejection reasons (`error.<code>`), push templates (`push.<notificationId>`) |

Example (`content/en/cards.json`):

```json
{
  "card.curse_bridge_troll.name": "Curse of the Bridge Troll",
  "card.curse_bridge_troll.text": "The seekers must ask their next question from under a bridge.",
  "card.curse_bridge_troll.cost": "Seekers must be at least {$distance :jl:distance} from you.",
  "card.curse_bridge_troll.clarification": "\"Bridge\" is defined as any elevated structure, acting as a path, road or railway, intended to be crossed by pedestrians, cars, or other vehicles. …",
  "card.curse_bridge_troll.removalAdvice.no_bridges": "This map has no bridges. Consider removing this curse.",
  "card.tb_2_3_5.name": "Time Bonus",
  "card.tb_2_3_5.text": "{$value :jl:duration}"
}
```

Size-dependent and unit-dependent numbers are **never** written into
messages. Messages take MF2 placeholders (`{$distance :jl:distance}`,
`{$duration :jl:duration}`, `{$value …}`), and the renderer fills them from the catalog's `PairedLength`
or `Duration` for the room's size and unit system (05 §15.2 defines the
`:jl:*` functions). So the rules data and
the text cannot drift apart. The printed `[S1, M5, L30]mi [S2, M10, L50]km`
becomes one argument whose value comes from the catalog.

The catalog tables in §4.4 and §5 of this document are the **source of
truth for the catalog data** (IDs, numbers, enums). Their "summary" and
"clarification" columns are summaries for readers of this plan. The verbatim
`en` content is seeded from `rules/*.md`, `rules/deck.md` and
`rules/expansion_deck.md` by a one-off extraction script, then edited and
reviewed as content. CI checks that:

- every catalog ID has all of its required keys in the source locale;
- every MF2 variable used in a message exists in the catalog entry it is
  keyed to, and the reverse;
- no message contains a literal number followed by a unit.

---

## 1. Entity model

Notation: TypeScript-like. `Id<'X'>` is an opaque UUIDv7. `Instant` means
`Temporal.Instant` and `Duration` means `Temporal.Duration` (§0.5); both
serialize as ISO 8601 / RFC 9557 strings. Event and receipt instants are
server-assigned. Fields marked `// derived` are projections from the event
log (§2) and are never written directly. Fields marked `// secret` have
restricted visibility (§9).

```ts
type Instant = Temporal.Instant;           // wire: "2026-12-22T18:11:00.123Z"
type Duration = Temporal.Duration;         // wire: "PT5M"; exact time only (§0.5)
type ZonedDateTime = Temporal.ZonedDateTime; // wire: "2026-12-23T09:00:00+01:00[Europe/Zurich]"

interface GeoFix {
  membershipId: Id<'Membership'>;
  lat: number; lon: number;
  accuracyM: number;                       // horizontal 1σ radius
  altitudeM?: number;                      // informational only; elevation questions use the map DEM
  speedMps?: number;                       // input to the transit classifier
  capturedAt: Instant;                     // device time, skew-corrected (§0.5)
  receivedAt: Instant;                     // server receipt
  source: 'gps' | 'manual_pin';            // manual pins are always flagged as asserted
}

/** A timer that runs on one of the three clocks (§3). */
interface ClockTimer {
  clock: 'game' | 'hider' | 'wall';
  startedAt: Instant;                      // event time the timer started
  duration: Duration;
  remaining: Duration;                     // derived from the clock's active intervals
  projectedEndAt: Instant | null;          // derived; null while that clock is stopped
}
```

### 1.1 Overview diagram

```mermaid
erDiagram
  USER ||--o{ MEMBERSHIP : has
  USER ||--o{ PLAYER_MAP : authors
  ROOM ||--o{ MEMBERSHIP : has
  ROOM ||--o{ TEAM : has
  ROOM }o--|| PLAYER_MAP : uses
  ROOM ||--|| DECK_CONFIG : has
  ROOM ||--o{ SCHEDULED_GAME_DAY : schedules
  TEAM ||--o{ MEMBERSHIP : groups
  ROOM ||--o| GAME : "starts as"
  GAME ||--o{ RUN : "ordered runs"
  GAME ||--o{ PAUSE : has
  GAME ||--o{ GAME_DAY : has
  GAME ||--o{ FEED_ITEM : has
  GAME ||--o{ GAME_EVENT : "event log"
  RUN ||--|| DECK_INSTANCE : "fresh shuffle"
  DECK_INSTANCE ||--o{ CARD_INSTANCE : contains
  RUN ||--o{ QUESTION : has
  QUESTION ||--o{ DRAW_OFFER : rewards
  RUN ||--o{ CURSE_INSTANCE : has
  RUN ||--o{ EFFECT : has
  RUN ||--o{ TIME_TRAP : has
  RUN ||--o{ BONUS_AWARD : has
  RUN ||--o{ ZONE_VERSION : has
  RUN ||--o{ MOVE_WINDOW : has
  RUN ||--o{ SEEKER_SIDE : has
  CURSE_INSTANCE ||--o{ CURSE_ATTEMPT : has
```

### 1.2 Users, maps, rooms, teams, memberships

```ts
interface User {
  id: Id<'User'>;
  displayName: string;
  avatarMediaId?: Id<'Media'>;
  unlocks: { base: Instant | null; expansion1: Instant | null }; // D10; challenge bank supplied by the product owner (V2-8), see 05
  // No unit preference for games (V2-2). Outside games the locale picks units.
  // auth credentials, contact credential: owned by 05_tech_stack
}

/** Owned by 02_maps. Referenced by id + immutable version. */
interface PlayerMapRef {
  mapId: Id<'PlayerMap'>;
  version: number;                  // rooms pin a version; frozen at game start = the referee map (V2-1)
}

interface Room {
  id: Id<'Room'>;
  name: string;
  createdBy: Id<'User'>;
  map: PlayerMapRef;
  timeZone: string;                 // IANA id, e.g. 'Europe/Zurich' (§0.5)
  settings: RoomSettings;
  deck: DeckConfig;                 // §5.6
  schedule: ScheduledGameDay[];     // may be empty (single-session game)
  hardOutAt: ZonedDateTime | null;  // §3.8; in Room.timeZone
  status: 'lobby' | 'started' | 'archived';
  inviteTokenHash: string;          // anonymous link / QR (03 + 05)
  gameId: Id<'Game'> | null;
}

interface RoomSettings {
  size: Size;                                   // D8
  units: UnitSystem;                            // D8, V2-2: the only unit setting; applies to every player in the game
  rotations: number;                            // default 1 (each team hides once)
  mode: 'transit' | 'street_terminus';          // D3 cars/on-foot (v2 if costly)
  seekerMode: 'single_side';                    // reserved: 'two_sides_points' | 'two_sides_time' (v2)
  expansion1Enabled: boolean;                   // requires ≥1 member with expansion unlock
  // Rule interpretation switches (defaults chosen in this doc):
  curseLock: 'strict' | 'gating_only';          // default 'strict' (§5.4)
  announceEndGameToSeekers: boolean;            // default false (R1, §9)
  diceMode: 'server' | 'physical' | 'either';   // default 'either' (D1)
  randomizeIncludesCustomRadar: boolean;        // default false (§4.6)
  hardOutRunPolicy: 'score_as_found' | 'void_run'; // default 'score_as_found' (§3.8)
  revealHiderPathAfterRun: boolean;             // default true (rest periods always excluded)
  showHiderHandCountToSeekers: boolean;         // default false
  planningAutoStart: boolean;                   // default true: hiding period auto-starts after PT10M
  // Fix usability is not a setting: FIX_MAX_AGE = PT60S and FIX_MAX_ACCURACY = 50 m are constants (02 §4.2.1, §8.6).
  // Removed in revision 2: mapsApp / mapsAppOtherName (V2-1), hiderClockStartsAt (V2-3).
}

interface Team {
  id: Id<'Team'>;
  roomId: Id<'Room'>;
  name: string;
  color: string;                                // token name from 04_design_system
  // A team of one is a solo player (D3).
}

interface Membership {
  id: Id<'Membership'>;
  roomId: Id<'Room'>;
  userId: Id<'User'>;
  role: 'player' | 'spectator';
  teamId: Id<'Team'> | null;                    // null for spectators
  isHost: boolean;                              // room admin (settings, start, corrections tie-break)
  isLocationAnchor: boolean;                    // the team member whose location is "the hider's location" (§10 E-17)
  joinedAt: Instant;
  leftAt: Instant | null;
  spectatorScope?: 'seeker_view' | 'omniscient'; // §9.4
}
```

Start preconditions (server-validated on `StartGame`): ≥2 teams each with ≥1
player; ≥1 player with base unlock (D10); if `expansion1Enabled`, ≥1 player with
expansion unlock; deck config valid (§5.6); map version exists and is
published (it becomes the referee map); schedule (if any) non-overlapping and
in the future (compared as instants after zone resolution, §0.5); hard-out
(if any) after the start.

### 1.3 Game, game days, pauses

```ts
interface Game {
  id: Id<'Game'>;
  roomId: Id<'Room'>;
  settingsSnapshot: RoomSettings;          // frozen at start; changes require a correction (§8)
  deckConfigSnapshot: DeckConfig;
  mapSnapshot: PlayerMapRef;               // the referee map (V2-1); never changes during the game
  timeZone: string;                        // frozen copy of Room.timeZone
  hidingOrder: Id<'Team'>[];               // randomized once (server RNG, D2), repeated per rotation
  status: 'in_progress' | 'completed' | 'abandoned';
  clockState: 'active' | 'paused' | 'resting';   // derived
  startedAt: Instant;
  endedAt: Instant | null;
  endReason: 'all_runs_complete' | 'hard_out' | 'abandoned' | null;
  rngSeedCommitment: string;               // hash of the game's RNG seed; seed revealed at game end (§8.4)
}

interface ScheduledGameDay {             // pre-game schedule (room)
  index: number;                         // Day 1, Day 2, …
  startsAt: ZonedDateTime;               // e.g. 2026-12-23T09:00:00+01:00[Europe/Zurich]
  endsAt: ZonedDateTime;                 // rest period runs from endsAt to next startsAt (recommended ≥ PT10H, [02/04])
}

interface GameDay {                      // what actually happened (game)
  id: Id<'GameDay'>;
  gameId: Id<'Game'>;
  index: number;
  startedAt: Instant;
  startedBy: 'team_confirmations' | 'host';      // §3.8 (V2-13)
  startConfirmations: { teamId: Id<'Team'>; membershipId: Id<'Membership'>; at: Instant }[]; // first confirmation per team counts
  endedAt: Instant | null;
  plannedEndAt: ZonedDateTime | null;
  resumePositions: ResumePosition[];     // captured at end, used to verify resume (rules: "reset to exact positions")
}

interface ResumePosition {
  membershipId: Id<'Membership'>;
  at: Instant;
  location: GeoFix | null;               // last fix at stop time; visibility = that player's own + server
  confirmedBackAt: Instant | null;       // player tapped "I'm back at my position"
}

interface Pause {                        // unscheduled stop (safety/comfort, [05/01])
  id: Id<'Pause'>;
  gameId: Id<'Game'>;
  reason: 'safety' | 'comfort' | 'technical' | 'other';
  note?: string;
  pausedBy: Id<'Membership'>;
  pausedAt: Instant;                     // server receipt of the pause intent (R9, §8.6)
  resumedAt: Instant | null;
  resumeApprovals: Id<'Membership'>[];   // §3.7: pauser + ≥1 member of each side
  forcedResumeBy: Id<'Membership'> | null; // host force-resume (explicitly confirmed), §3.7
  resumePositions: ResumePosition[];
}
```

### 1.4 Runs, sides, zones

```ts
interface Run {
  id: Id<'Run'>;
  gameId: Id<'Game'>;
  index: number;                         // 0-based position in game
  rotation: number;                      // 0-based
  hiderTeamId: Id<'Team'>;
  seekerSides: SeekerSide[];             // v1: exactly one side containing all other teams
  state: RunState;                       // derived, §2.3
  planningStartedAt: Instant | null;
  hidingPeriodStartedAt: Instant | null;
  seekingStartedAt: Instant | null;      // = hider clock start (V2-3)
  endGameStartedAt: Instant | null;      // secret; server-detected or hider-declared (§2.4)
  endGameSource: 'computed' | 'hider_declared' | null;
  foundAt: Instant | null;
  endedAt: Instant | null;
  endReason: 'found' | 'sniped' | 'hard_out' | 'aborted' | null;
  startLocation: GeoPoint | null;        // previous run's hiding spot (or game start point)
  deck: Id<'DeckInstance'>;
  hand: HandState;                       // derived, §6; secret
  zone: ZoneVersion[];                   // secret except radius factor; history for Move/Tiny/Prosperous
  hidingSpot: GeoFix | null;             // secret; fixed at end game start
  trackerReversed: boolean;              // Untethered Spirit (§5)
  noMoreDraws: boolean;                  // Empty Mind casting cost
  handLimit: HandLimit;                  // derived
  hiderClock: Duration;                  // derived (§3.1)
  score: RunScore | null;                // set at settlement (§7)
}

interface SeekerSide {                   // abstraction kept for two-seeker-teams mode (D3)
  id: Id<'SeekerSide'>;
  teamIds: Id<'Team'>[];
  /** v1: always 'hider'. Two-teams-points mode would use 'neutral_hider_admin'. */
  deckController: 'hider' | 'neutral_hider_admin';
  /** Members of this side with a device location (eggs are not members; see EggPartner). */
}

interface ZoneVersion {
  validFrom: Instant;
  stationId: StationId;                  // from the referee map (02_maps); street terminus id in car mode
  // Station display name comes from the referee map's curated name (not stored here; V2-6 applies to app strings, map names are data).
  center: GeoPoint;                      // station icon (anchor) point from the referee map
  baseRadius: PairedLength;              // from size table
  radiusFactor: number;                  // product of Tiny Home (0.5) / Prosperous Home (1.5) effects
  cause: 'hiding_period_end' | 'move' | 'tiny_home' | 'prosperous_home' | 'correction';
}
```

`radiusFactor` is public (the curse that changed it is public); `stationId` and
`center` are secret (§9).

### 1.5 Deck, cards, hand, discard

```ts
type CardDefId = string;                 // e.g. 'tb_2_3_5', 'veto', 'curse_zoologist', 'x_time_trap'

interface CardInstance {
  id: Id<'Card'>;                        // stable within a run's deck instance
  defId: CardDefId;
  custom?: CustomCardDef;                // for room-authored custom cards (§5.6)
}

interface DeckInstance {
  id: Id<'DeckInstance'>;
  runId: Id<'Run'>;
  shuffleSeedCommitment: string;         // §8.4
  drawPile: Id<'Card'>[];                // order secret (server only); top = index 0
  discardPile: Id<'Card'>[];             // most-recent last
  removedFromRun: Id<'Card'>[];          // 5-Minute King, Empty Mind after cast, played Time Traps, etc.
  inPlay: Id<'Card'>[];                  // cast curses with ongoing effect, placed Time Traps
}

interface HandState {                    // derived
  cards: Id<'Card'>[];
  limit: number | 'unlimited';
  overflow: number;                      // max(0, cards.length - limit)
  obligations: Obligation[];
}

type Obligation =
  | { kind: 'reduce_hand'; excess: number }                 // §6.2
  | { kind: 'resolve_draw_offer'; offerId: Id<'DrawOffer'> }
  | { kind: 'empty_mind_pick'; remaining: number }          // §5 Empty Mind
  | { kind: 'cast_now'; cardId: Id<'Card'> }                // Ransom Note / Cairn cost completed
  | { kind: 'declare_station'; reason: 'hiding_period_end' | 'move_end' };

interface DrawOffer {
  id: Id<'DrawOffer'>;
  runId: Id<'Run'>;
  source:
    | { kind: 'question'; questionId: Id<'Question'>; repetition: number; multiplierStep: number }
    | { kind: 'powerup'; cardId: Id<'Card'> }               // Discard X Draw Y, Draw N Expand N
    | { kind: 'gilded_inquiry'; curseId: Id<'CurseInstance'> }
    | { kind: 'sniper_fail'; curseId: Id<'CurseInstance'> };
  revealed: Id<'Card'>[];                // secret (hider)
  keep: number;                          // = revealed.length when "draw and keep"
  kept: Id<'Card'>[] | null;
  createdAt: Instant;
  resolvedAt: Instant | null;
  sequenceIndex: number;                 // order within a multi-step reward (repeat ×N, Soothsayer ×3)
}
```

### 1.6 Questions and answers

```ts
type QuestionCategory = 'matching' | 'measuring' | 'radar' | 'thermometer' | 'photo' | 'tentacle';

interface Question {
  id: Id<'Question'>;
  runId: Id<'Run'>;
  seekerSideId: Id<'SeekerSide'>;
  catalogId: QuestionDefId;              // §4
  customRadius?: Length;                 // radar "Choose" (in the room's unit system)
  askedBy: Id<'Membership'>;
  askedAt: Instant;                      // server receipt of the ask intent
  askLocation: GeoFix;                   // asking device's fix at ask time (manual pin → flagged); public to all players
  thermometer?: { startFix: GeoFix; endFix: GeoFix; startedAt: Instant };
  seekerInputs: SeekerInputValue[];      // e.g. Transit Line: the route pattern the seekers are riding (§4.4.1)
  seekerAttachments: Attachment[];       // optional media/notes; not needed for computed questions
  seekerSideFacts: SeekerSideFacts;      // public: e.g. the seekers' nearest museum, their distance to the coast (§4.7)
  answerSource: 'computed' | 'human';    // fixed at ask time from catalog + referee map capabilities (§4.7)
  repetition: number;                    // 1 = first time asked in this run; N = cost ×N (§4.5)
  replacedQuestionId?: Id<'Question'>;   // when created by Randomize/Chasm
  status: QuestionStatus;                // derived, §2.5
  deadline: ClockTimer;                  // game clock; PT5M or photo-size duration (§3.4)
  computation: AnswerComputation | null; // secret (hider team) until RunRevealed; latest preview (§4.7)
  answer: SentAnswer | null;
  autoOutcome?: 'gilded_veto' | 'void_veto' | 'chasm_randomized';
  rewardForfeited: boolean;              // Gilded/Impressionable Consumer "next question is free"
  rewardMultiplier: number;              // repetition × Soothsayer(3 or 0)
  chaliceBonusDraw: number;              // 0 or 1
  answeredLate: boolean;                 // received after deadline → no reward (§3.4, R9)
  tricksterWindow?: Id<'CurseInstance'>; // public: this question is one of a Trickster's "next three" (§4.8)
}

type QuestionAnswer =
  | { kind: 'yes' | 'no' }
  | { kind: 'closer' | 'further' }
  | { kind: 'hotter' | 'colder' }
  | { kind: 'photo'; mediaIds: Id<'Media'>[] }       // EXIF stripped on device and server (D6)
  | { kind: 'place'; featureId: MapFeatureId }       // tentacle: a feature of the referee map (name rendered from map data)
  | { kind: 'not_within_reach' }                     // tentacle
  | { kind: 'null' }                                 // matching/measuring/tentacle: no qualifying feature within map borders
  | { kind: 'cannot_answer'; reason: 'subject_not_in_zone' | 'end_game_vantage_unreachable' };  // photo only
// Veto/randomize are not answers; they are resolutions recorded as events and in `status`.

interface AnswerComputation {            // secret (hider team); Post after RunRevealed
  id: Id<'AnswerComputation'>;
  computedAt: Instant;
  map: PlayerMapRef;                     // always the game's referee map
  status: 'ok' | 'location_missing' | 'location_stale';
  hiderFix: GeoFix | null;               // the anchor fix used (§4.3 rule 6)
  answer: QuestionAnswer | null;         // null unless status = 'ok'
  borderline: boolean;                   // fix accuracy circle straddles the decision boundary (§4.7)
  explanation: ComputationTrace;         // features, distances, polygons used; rendered from content keys
}

interface SentAnswer {
  answer: QuestionAnswer;
  provenance: 'computed' | 'trickster_override' | 'asserted_location_unavailable' | 'human';
  publicProvenance: 'computed' | 'asserted_location_unavailable' | 'human';  // what seekers see (§4.8: an override is shown as 'computed')
  computationId: Id<'AnswerComputation'> | null;
  answerFix: GeoFix | null;              // anchor fix captured when the hider tapped Send (§4.7)
  sentBy: Id<'Membership'>;
  clientCreatedAt: Instant;              // informational (§8.6)
  receivedAt: Instant;                   // judges the deadline (R9)
}
```

### 1.7 Curses, effects, time traps, bonuses

```ts
interface CurseInstance {
  id: Id<'CurseInstance'>;
  runId: Id<'Run'>;
  cardId: Id<'Card'>;                    // the physical card (or the Duplicate card that copied it)
  defId: CardDefId;                      // the curse definition being applied
  viaDuplicate: boolean;
  targetSideId: Id<'SeekerSide'>;
  state: CurseState;                     // derived, §2.5
  cost: CostPayment;                     // what was paid / asserted / evidence
  castAt: Instant | null;
  params: Record<string, unknown>;       // per-curse cast parameters (e.g. zoologist category, tower height, bird seconds)
  gate: { active: boolean; clearedAt: Instant | null; clearedBy?: Id<'Membership'> } | null;
  timed: ClockTimer | null;              // game clock (§3.5)
  counter: { remaining: number; of: number } | null;   // "next three questions"
  watch: { active: boolean; triggeredAt: Instant | null; awardId?: Id<'BonusAward'> } | null;
  cooldowns: Cooldown[];                 // per doorway / per attempt
  attempts: CurseAttempt[];              // seeker attempts with evidence
  subgame?: SubgameState;                // Hangman, Oracle, Pong, Long Shot, Sniper
  secret?: Record<string, unknown>;      // e.g. Hangman word — never sent to seekers
}

interface CostPayment {
  discarded: Id<'Card'>[];               // incl. Discard Me if used
  paidWithDiscardMe: boolean;
  diceRolls: DiceRoll[];
  evidence: Attachment[];                // photo/video/link/number
  conditions: ConditionResult[];         // one per `condition` cost (§5.1, §8.1)
  costTimer?: ClockTimer;                // timed physical costs (Labyrinth, Strider, Strongman, Bird Guide)
}

interface ConditionResult {
  conditionId: string;                   // catalog condition id, e.g. 'seekers_min_distance_from_hider'
  level: 'computed' | 'classifier' | 'asserted';
  outcome: 'met' | 'asserted_inputs_stale' | 'asserted_inputs_missing' | 'asserted' | 'classifier_overridden';
  evaluatedAt: Instant;                  // server receipt of the cast intent
  inputs: ConditionInputs;               // secret (hider team) until RunRevealed: fixes, features, distances
  assertedBy?: Id<'Membership'>;
}
// Seekers see only `conditionId` + public outcome ('verified by map' | 'asserted by hider'), never `inputs` (§9).

interface Cooldown { key: string; timer: ClockTimer /* game clock */ }   // 'doorway:<label>', 'attempt'

interface CurseAttempt {
  id: string;
  at: Instant;
  by: Id<'Membership'>;
  evidence: Attachment[];
  outcome: 'success' | 'fail' | 'pending_review';
}

/** Non-curse modifiers active in a run (from powerups or curses). */
interface Effect {
  id: Id<'Effect'>;
  runId: Id<'Run'>;
  sourceCardId: Id<'Card'>;
  kind:
    | 'hand_limit_delta' | 'hand_limit_unlimited'
    | 'reward_extra_draw'          // Overflowing Chalice
    | 'reward_keep_all'            // Divine Blessing
    | 'reward_prediction'          // Soothsayer
    | 'reward_forfeit_next'        // Gilded / Impressionable Consumer cost
    | 'question_ban'               // Drained Brain
    | 'category_disable_random'    // Spotty Memory
    | 'question_area_ban'          // Plagued Word
    | 'auto_veto_dice' | 'auto_randomize_dice'
    | 'secret_question_trap'       // Gilded Inquiry
    | 'lie_allowance'              // Trickster
    | 'no_ask_on_transit'          // Urban Explorer
    | 'zone_radius_factor'         // Tiny / Prosperous Home
    | 'bonus_multiplier'           // Tiny Home +50%
    | 'endgame_free_movement'      // Untethered Spirit
    | 'no_draws';                  // Empty Mind cost
  params: Record<string, unknown>;
  remaining?: number;
  activeFrom: Instant;
  activeUntil: Instant | null;     // null = rest of run
}

interface TimeTrap {
  id: Id<'TimeTrap'>;
  runId: Id<'Run'>;
  cardId: Id<'Card'>;
  stationId: StationId;            // public; must be an official hiding station of the referee map
  placedAt: Instant;
  placedAtHiderClock: Duration;    // growth is measured on the hider clock (§3.6)
  triggeredAt: Instant | null;
  triggeredBy?: Id<'Membership'> | 'classifier';   // seeker track passed through / visited (§8.1)
  valueAtTrigger?: Duration;
}

interface BonusAward {             // time added to the hider's run outside of hand cards
  id: Id<'BonusAward'>;
  runId: Id<'Run'>;
  source:
    | { kind: 'time_trap'; trapId: Id<'TimeTrap'> }
    | { kind: 'curse_penalty'; curseId: Id<'CurseInstance'>; reason: 'egg' | 'lemon' | 'water_weight' | 'souvenir' | 'tumble_hit' }
    | { kind: 'seventh_seal'; curseId: Id<'CurseInstance'> }
    | { kind: 'correction'; correctionId: Id<'Correction'> };
  amount: Duration;
  awardedAt: Instant;
  status: 'awarded' | 'disputed' | 'revoked';
}
```

### 1.8 Feed

```ts
interface FeedItem {
  id: Id<'FeedItem'>;
  gameId: Id<'Game'>;
  runId: Id<'Run'> | null;
  channel: 'game' | 'team' | 'spectators';  // 'game' = hider team ↔ seeker side; 'team' = own team only
  teamId?: Id<'Team'>;                       // for 'team'
  at: Instant;
  author: Id<'Membership'> | 'system';
  body:
    | { kind: 'text'; markdownLite: string }                       // bold/italic/links (03 + 05)
    | { kind: 'media'; mediaIds: Id<'Media'>[]; caption?: string }
    | { kind: 'question'; questionId: Id<'Question'> }             // rich card, live-updating
    | { kind: 'curse'; curseId: Id<'CurseInstance'> }
    | { kind: 'powerup_public'; cardDefId: CardDefId; detail?: unknown } // veto, randomize, move, time trap
    | { kind: 'system'; eventSeq: number; messageKey: string; args: Record<string, unknown> }; // key in content/<locale>/game.json (V2-6); args are IDs/numbers/Temporal strings, rendered client-side
  reactions: { emoji: string; by: Id<'Membership'>[] }[];
  editedAt?: Instant;
  deletedAt?: Instant;
}
```

Feed items are projections: rich items reference live entities and render their
current state; system items are emitted for whitelisted public events only
(§9). Uploaded media are EXIF/GPS-stripped before storage (D6).

### 1.9 Corrections and disputes

```ts
interface Correction {
  id: Id<'Correction'>;
  gameId: Id<'Game'>;
  proposedBy: Id<'Membership'>;
  proposedAt: Instant;
  targetEventSeqs: number[];       // events to supersede
  replacementEvents: DomainEvent[]; // events to insert in their place
  reason: string;
  approvalPolicy: 'hider_team' | 'seeker_side' | 'both_sides' | 'host';
  approvals: Id<'Membership'>[];
  status: 'proposed' | 'applied' | 'rejected' | 'expired';
}

interface Dispute {
  id: Id<'Dispute'>;
  subject: { kind: 'question' | 'curse_clear' | 'curse_cost' | 'found' | 'award' | 'other'; id: string };
  openedBy: Id<'Membership'>;
  openedAt: Instant;
  status: 'open' | 'resolved_upheld' | 'resolved_overturned' | 'withdrawn';
  resolution?: Id<'Correction'>;
}
```

### 1.10 Two-seeker-teams mode (reserved, not built)

The model supports it without schema changes:

- `Run.seekerSides` is an array; v1 enforces length 1.
- `Question.seekerSideId`, `CurseInstance.targetSideId` already scope per side.
- `SeekerSide.deckController` distinguishes "hider controls deck" (lowest-time
  variant) from "hider administers a split deck" (points variant), where each
  side's reward goes to *that side's* hand — `HandState` would need an owner
  field (`owner: 'hider' | SeekerSideId`); keep `Run.hand` behind an accessor
  so it can become `Run.hands[owner]`.
- `RoomSettings.seekerMode` reserves the two variants; scoring (§7) would add a
  `seekingTime: Duration` per side.
- The rules note distance-to-hider curse costs are unplayable in the points
  variant and veto/randomize are removed; card defs carry `twoSideCompatible`
  flags (§5).

---

## 2. Event-sourced state and state machines

### 2.1 Principles

- One append-only event stream per game (`game_events`), with a room-level
  stream for lobby events before start. Each event has a monotonically
  increasing `seq`, a server `at`, an `actor` (membership or `system`/`timer`),
  a `runId` where applicable, a typed `payload`, and a **visibility scope**
  (§9) used by projections when building per-viewer state.
- Clients submit **intents**; the server validates (§8), then appends one or
  more events atomically. Intents carry a client idempotency key and are
  judged at server receipt time (R9; offline rules §8.6).
- All derived state (clocks, hand, deadlines, active curses) is a pure fold over
  the stream plus "now". Timers are scheduled from the projection and, when
  they fire, append a `timer` event (`QuestionDeadlinePassed`, `CurseExpired`,
  …), so replay is deterministic.
- Corrections never mutate: `CorrectionApplied` marks events superseded and
  inserts replacements; projections re-fold (§8.3).
- RNG outcomes (shuffles, server dice, randomize picks) are recorded *in the
  events* (the resulting order / face / pick), never re-derived on replay.

```ts
interface DomainEvent<T extends string = string, P = unknown> {
  seq: number;
  gameId: Id<'Game'>;
  runId?: Id<'Run'>;
  type: T;
  at: Instant;
  actor: Id<'Membership'> | 'system' | 'timer';
  payload: P;                    // all times as Temporal values, serialized per §0.5
  intentId?: string;             // client idempotency key of the intent that produced it (§8.6)
  visibility: 'public' | 'hider_team' | 'seeker_side' | 'server_only' | 'actor_only';
  publicRedaction?: unknown;     // what non-privileged viewers see (e.g. "Hider played a powerup" → omitted entirely)
  supersededBy?: Id<'Correction'>;
}
```

### 2.2 Domain event catalog

Visibility abbreviations: **P** public (all players & spectators),
**H** hider team, **S** seeker side, **X** server only (revealed post-run),
**A** actor only.

| Group | Event | Key payload | Vis. |
|---|---|---|---|
| Lobby | `RoomCreated` | map ref, settings | P |
| | `RoomSettingsChanged` | diff | P |
| | `MemberJoined` / `MemberLeft` | membership | P |
| | `TeamCreated` / `TeamRenamed` / `TeamDeleted` | team | P |
| | `MemberAssignedToTeam` | membership, team | P |
| | `DeckConfigured` | included defs, counts, custom cards | P |
| | `ScheduleSet` | game days and hard-out as `ZonedDateTime`, room time zone | P |
| Game | `GameStarted` | hiding order, settings snapshot, referee map ref, RNG seed commitment | P |
| | `GamePaused` | pause id, reason, resume positions (per-player A) | P |
| | `GameResumeApproved` | membership, side | P |
| | `GameResumeForced` | host membership (after explicit confirmation step) | P |
| | `GameResumed` | pause id, `approvals` or `forced` | P |
| | `GameDayEnded` | day index, scheduled vs manual | P |
| | `GameDayStartConfirmed` | day index, membership, team | P |
| | `GameDayStarted` | day index, `startedBy: team_confirmations \| host` | P |
| | `DeadlineReminderDue` | question, offset (`-PT2M`, `-PT30S`, `PT0S`, then every `PT2M`) — timer event that drives notifications, not state | H (S at `PT0S`) |
| | `PlayerBackAtPosition` | membership | P |
| | `HardOutReached` | | P |
| | `GameEnded` | reason, final standings, RNG seed reveal | P |
| | `GameAbandoned` | | P |
| Run | `RunPlanningStarted` | run, hider team, start location | P |
| | `HidingPeriodStarted` | duration | P |
| | `HiderStationDeclared` | station id | H |
| | `LocationAnchorChanged` | new anchor membership (initially the member who confirmed the station, E-17) | H |
| | `HidingPeriodEnded` | — (public), station + zone (H) | P/H |
| | `ZoneChanged` | ZoneVersion (station H, factor P) | P/H |
| | `EndGameDetected` | seeker(s) inside zone + off-transit classifier result (§2.4) | H |
| | `EndGameStarted` | hiding spot fix, source `computed \| hider_declared` | H (P if `announceEndGameToSeekers`) |
| | `HiderOutsideZoneWarned` | fix vs zone (warning only, logged) | H |
| | `HiderFoundClaimed` | claimant, claim time | P |
| | `HiderFoundConfirmed` / `HiderFoundDisputed` | | P |
| | `SettlementPromptAnswered` | watch id, outcome | P |
| | `RunScored` | score breakdown | P |
| | `RunAborted` | reason | P |
| | `RunRevealed` | unlocks post-run visibility of X/H events | P |
| Location | `LocationSnapshotPinned` | fix referenced by a question/curse/thermometer | per §9 |
| Questions | `ThermometerStarted` | catalog id, start fix | P |
| | `ThermometerCancelled` | | P |
| | `QuestionAsked` | catalog id, ask fix, seeker inputs, seeker-side facts, answer source, repetition | P |
| | `QuestionAutoResolved` | `gilded_veto` / `void_veto` / `chasm_randomized` + dice | P |
| | `AnswerComputed` | computation (status, hider fix, answer, trace); emitted on ask and on every relevant anchor-fix change while pending | H (Post) |
| | `QuestionVetoed` | card id | P (card id H) |
| | `QuestionRandomized` | card id or chasm, replacement question id, RNG pick | P |
| | `QuestionDeadlinePassed` | | P |
| | `QuestionAnswered` | answer, public provenance, late flag, receivedAt | P |
| | `QuestionAnswerProvenance` | true provenance, computation id, answer fix; for a Trickster override also the computed answer | H→Post (seekers learn of an override only at `RunRevealed`) |
| | `SoothsayerPredictionLocked` | predicted catalog id | H |
| | `SoothsayerPredictionResolved` | hit/miss | H |
| Deck & hand | `DeckShuffled` | deck instance, order (X), commitment (P) | X/P |
| | `DrawOfferCreated` | revealed cards | H |
| | `DrawOfferResolved` | kept, discarded | H |
| | `CardsDrawnDirect` | cards (draw-and-keep) | H |
| | `CardDiscarded` | card, reason (`voluntary`, `overflow`, `cost`, `move`, `powerup`) | H |
| | `HandOverflowed` / `HandOverflowResolved` | | H |
| | `DiscardPileReshuffled` | new order (X) | H (fact), X (order) |
| | `DeckReordered` | Prophet: new top-10 order | H |
| | `DeckSearched` | Empty Mind picks | H |
| | `CardsRemovedFromRun` | 5-Minute King etc. | H (P count) |
| Powerups | `PowerupPlayed` | def id, params (silent powerups are H) | H or P |
| | `DuplicatePlayed` | copied def id | H (P if the copy is public) |
| | `MoveStarted` | original station (P), window length | P |
| | `MoveStationDeclared` | new station | H |
| | `MoveEnded` | | P |
| | `TimeTrapPlaced` | station | P |
| | `TimeTrapTriggered` | value, by | P |
| Curses | `CurseCastingStarted` | card, timed cost start | H |
| | `CurseCast` | def, params (public subset), cost evidence, condition outcomes (public part) | P |
| | `CurseConditionsEvaluated` | full condition inputs (fixes, features, distances) | H (Post) |
| | `CurseFizzled` | dice result | P |
| | `CurseAttemptSubmitted` | evidence | P |
| | `CurseAttemptJudged` | success/fail | P |
| | `CurseCooldownStarted` | key, until | P |
| | `CurseClearClaimed` / `CurseClearConfirmed` / `CurseClearDisputed` | | P |
| | `CurseExpired` | | P |
| | `CurseCounterDecremented` | remaining | P |
| | `CurseWatchTriggered` | reason → BonusAward | P |
| | `SubgameEvent` | hangman guess/reply, oracle flip, long-shot guess, sniper photo | P (secret parts X) |
| | `SpottyMemoryRolled` | category, die | P |
| | `QuestionsBanned` | 3 catalog ids | P |
| | `TrackerReversed` | | P |
| | `BonusAwarded` / `BonusRevoked` | | P |
| Dice | `DiceRolled` | sides, faces, source (`server`/`physical`), purpose | P |
| Feed | `MessagePosted` / `MessageEdited` / `MessageDeleted` / `ReactionToggled` | | channel |
| Corrections | `CorrectionProposed` / `CorrectionApproved` / `CorrectionApplied` / `CorrectionRejected` | | P (contents filtered) |
| | `DisputeOpened` / `DisputeResolved` | | P |

High-frequency location samples are **not** in the game event stream; they
live in a separate time-series store (05_tech_stack). Only fixes that rules
reference (ask location, thermometer pins, answer fixes, cast-time positions,
end-game spot, resume positions) are pinned into events via
`LocationSnapshotPinned`. Computations read the time-series store only through
a pinned snapshot, so replay never depends on the store's retention.

### 2.3 Game state machine

```mermaid
stateDiagram-v2
  [*] --> Lobby
  Lobby --> Lobby: settings / teams / deck / schedule changes
  Lobby --> InProgress: StartGame [preconditions §1.2] / GameStarted (hiding order randomized)
  state InProgress {
    [*] --> Active
    Active --> Paused: GamePaused (any player)
    Paused --> Active: GameResumed (pauser + 1 per side, or host force §3.7)
    Active --> Resting: GameDayEnded (schedule or host)
    Paused --> Resting: scheduled day end reached while paused
    Resting --> Active: GameDayStarted (1 confirmation per team, or host §3.8)
  }
  InProgress --> Completed: last run RunScored / GameEnded(all_runs_complete)
  InProgress --> Completed: HardOutReached / GameEnded(hard_out)
  InProgress --> Abandoned: host abandons
  Completed --> [*]
  Abandoned --> [*]
```

`clockState` (active/paused/resting) is orthogonal to the current run's state;
both are needed to evaluate any timer.

### 2.4 Run state machine

```mermaid
stateDiagram-v2
  [*] --> Queued
  Queued --> Planning: previous run scored (or game start) / RunPlanningStarted
  Planning --> HidingPeriod: hider taps Start OR 10 min elapsed (planningAutoStart) / HidingPeriodStarted
  HidingPeriod --> HidingPeriod: HiderStationDeclared (may change until end)
  HidingPeriod --> Seeking: hiding period elapsed (game clock) / HidingPeriodEnded + zone locked + hider clock starts
  state Seeking {
    [*] --> Roaming
    Roaming --> MoveWindow: Move played / MoveStarted
    MoveWindow --> Roaming: window elapsed / MoveEnded (new zone)
    Roaming --> EndGame: server detects seekers in zone & off transit (EndGameDetected) OR hider declares / EndGameStarted (hiding spot fixed)
    EndGame --> EndGame: (Untethered Spirit: spot may move within zone)
  }
  Seeking --> FoundPending: HiderFoundClaimed (either side) or Sniper success
  FoundPending --> Seeking: HiderFoundDisputed (claim withdrawn, clocks re-credited)
  FoundPending --> Settlement: HiderFoundConfirmed (or 2 min with no dispute)
  Seeking --> Settlement: HardOutReached (policy score_as_found)
  Seeking --> Aborted: HardOutReached (policy void_run) / host abort
  Settlement --> Scored: all watches resolved, Duplicate assignment final / RunScored
  Scored --> [*]
  Aborted --> [*]
```

Notes:

- During **Planning** the deck is reshuffled server-side (fresh `DeckInstance`
  from the room's deck config, D1), seekers' trackers are on (native app),
  the new hider's tracker is off for seekers.
- `Planning` for run 0 starts when the host starts the game; the start location
  is set by the host (any point in the map, [01/05]).
- **Seeking** starts at the instant the hiding period ends regardless of
  whether the hider has declared a station; if not declared, an obligation
  `declare_station` is raised (§10 E-1).
- The hider clock **starts** at `seekingStartedAt`; Planning and the hiding
  period never count as hiding time (V2-3).
- The hider clock stops at `HiderFoundClaimed.at` (not at confirmation). A
  dispute removes the found claim and the clock is treated as never stopped.
- **End-game start is computed (V2-1).** The rules start the end game when
  "the seekers have entered the hiding zone and are no longer on a mode of
  transit" ([01/09]). The server checks this on every seeker fix: the
  zone comes from the referee map station and the current `radiusFactor`,
  and the transit state comes from the transit classifier (§8.1). The
  condition holds when **any** human seeker has a fresh fix inside the zone
  and is classified off-transit for ≥ `PT30S` (debounce against GPS jitter;
  Default, Q-RULE-28). The server then appends `EndGameDetected` and
  `EndGameStarted{source: 'computed'}`. The hiding spot is the anchor's
  latest fresh fix ("wherever you are standing at that moment", [04/03]).
  The hider is told at once and may correct the spot once to the nearest
  publicly accessible point. The correction distance threshold is still
  decided in PLAN R14. If seeker fixes are missing or stale, the
  hider declares the end game manually (`hider_declared`, flagged). The
  hider may also declare it early at any time. Nothing of this reaches
  seekers unless `announceEndGameToSeekers` (R1).
- Game pause/rest overlays every run state; it freezes all game-clock timers
  (§3).

### 2.5 Question state machine

```mermaid
stateDiagram-v2
  [*] --> ThermometerOpen: ThermometerStarted (thermometer only)
  ThermometerOpen --> [*]: ThermometerCancelled
  ThermometerOpen --> Asked: end pin sent [distance ≥ param] / QuestionAsked
  [*] --> Asked: QuestionAsked [no other question pending, not gated, not banned, category enabled, preconditions]
  Asked --> AutoVetoed: Gilded match OR Void roll 1–4
  Asked --> Asked: Chasm roll 1–4 / QuestionAutoResolved(chasm_randomized) → replacement
  Asked --> Pending: no auto outcome
  Pending --> Pending: Randomize played (before deadline) / replacement, deadline reset
  Pending --> Pending: AnswerComputed (preview refreshed, hider-only)
  Pending --> Vetoed: Veto played (received before deadline)
  Pending --> Answered: answer sent (received ≤ deadline): computed / trickster override / asserted / human
  Pending --> CannotAnswer: "cannot answer" (photo only)
  Pending --> Overdue: QuestionDeadlinePassed (hider clock pauses)
  Overdue --> AnsweredLate: answer received (hider clock resumes)
  Answered --> Rewarding: reward not forfeited
  CannotAnswer --> Rewarding: reward not forfeited
  Answered --> Closed: reward forfeited / Soothsayer miss
  CannotAnswer --> Closed: reward forfeited / Soothsayer miss
  Rewarding --> Closed: all DrawOffers resolved
  AnsweredLate --> Closed: no reward
  Vetoed --> Closed: no reward
  AutoVetoed --> Closed: no reward (Gilded: hider draws & keeps 3)
  Closed --> [*]
```

- "Pending" blocks new questions ([03/01]); `Rewarding` does **not** — the next
  question may be asked while the hider is still choosing cards.
- The `null` answer (no qualifying feature within the referee map's borders)
  and tentacle `not_within_reach` are ordinary `Answered` outcomes with
  rewards. Both are computed.
- "Received" always means server receipt (R9). An answer queued offline that
  arrives after the deadline is `AnsweredLate`, however early the hider
  tapped Send (§8.6).
- `Vetoed` and `AutoVetoed` count as asked (increment repetition counter).
  A randomized-away original does **not** count as asked; the replacement does.
- Exception: a question vetoed by Gilded Inquiry is removed from the run
  ([X1/02], see Q-RULE-7).

### 2.6 Curse state machine

```mermaid
stateDiagram-v2
  [*] --> InHand
  InHand --> Discarded: discarded (voluntary/overflow/cost/move)
  InHand --> CostInProgress: CurseCastingStarted [timed or must-cast-immediately cost; curse lock free for Ransom/Cairn]
  CostInProgress --> InHand: abandoned (except Ransom Note / Cairn — see note)
  CostInProgress --> Casting: cost completed (Ransom/Cairn: obligation cast_now)
  InHand --> Casting: cast intent with cost payment
  Casting --> InHand: validation fails / Pong cost failed (card retained)
  Casting --> Fizzled: dice cost says "no effect" (card discarded)
  Casting --> Applied: instant effect only (Prophet, 5-Minute King, Seventh Seal, Empty Mind…) → discarded
  Casting --> Active: CurseCast
  state Active {
    [*] --> Gate: has gate
    [*] --> Running: timed / counter / persistent
    Gate --> Watch: gate cleared, has watch (Egg, Lemon, Water Weight, Travel Agent)
    Gate --> [*]: gate cleared (no watch)
    Running --> [*]: expired / counter exhausted / auto-clear
    Watch --> [*]: watch triggered (BonusAwarded) or run ends
  }
  Active --> Ended: CurseClearConfirmed / CurseExpired / RunScored
  Fizzled --> [*]
  Applied --> [*]
  Ended --> [*]
  Discarded --> [*]
```

Clear flow: seekers submit `CurseClearClaimed` (with evidence) → hider
confirms or disputes. Clear conditions that are computed (e.g. Blind
Wanderer's distance, Rewind's position, Grass-Toucher's distance from named
streets) are checked by the server on the next ask instead (§8.2). If the
hider does nothing for `PT2M` of game clock the claim auto-confirms (the rules make clearing seeker-reported, [04/07]: "the
seekers must inform you once they have cleared a curse"). A dispute reopens the
gate and opens a `Dispute` (§8.5).

### 2.7 Move window state machine

```mermaid
stateDiagram-v2
  [*] --> Idle
  Idle --> Window: play Move [Seeking.Roaming, not end game, no other Move window, not paused]
  note right of Window
    On entry: discard entire hand (incl. hand-overflow obligations cleared),
    reveal ORIGINAL station to seekers (public), hider clock paused,
    seekers frozen (no questions), pending question deadline frozen,
    window = S10 / M20 / L60 min on the game clock
  end note
  Window --> Window: MoveStationDeclared (must differ from original; may change until end)
  Window --> Idle: window elapsed / MoveEnded [station declared] → ZoneChanged(cause move)
  Window --> Idle: window elapsed, no station / MoveEnded + obligation declare_station
```

### 2.8 Pause and game-day state machine

```mermaid
stateDiagram-v2
  [*] --> Active
  Active --> Paused: any player GamePaused (captures resume positions)
  Paused --> ResumeCheck: resume requested (any player)
  ResumeCheck --> ResumeCheck: GameResumeApproved (each = "I'm back at my paused position")
  ResumeCheck --> Active: pauser approved AND ≥1 member of each side approved / GameResumed(approvals)
  ResumeCheck --> Active: host force-resume + explicit confirmation / GameResumeForced + GameResumed(forced)
  Paused --> Active: host force-resume + explicit confirmation (no request needed)
  Active --> Resting: scheduled end of game day OR host ends day / GameDayEnded
  Paused --> Resting: scheduled end passes while paused
  Resting --> DayStartCheck: scheduled start reached (notifies everyone) OR first GameDayStartConfirmed
  DayStartCheck --> DayStartCheck: GameDayStartConfirmed (first per team counts)
  DayStartCheck --> Active: every team has ≥1 confirmation / GameDayStarted(team_confirmations)
  DayStartCheck --> Active: host starts the day + explicit confirmation / GameDayStarted(host)
  Resting --> Active: host starts the day (any time, incl. early) + explicit confirmation / GameDayStarted(host)
```

Reaching the scheduled start does **not** start the clocks by itself. It
opens the check and notifies everyone. The clocks start when the host starts
the day, or when every team has one confirmation, whichever comes first. A
day can therefore begin before its scheduled time if every team confirms
early. There is no automatic conversion into a pause (revision 1 had one);
until the day starts, the game simply stays in Resting.

While Paused or Resting: no game intents are accepted except chat, reactions,
`PlayerBackAtPosition`, resume/approval, and corrections. Location is not
broadcast to anyone (D6) — the native app may still record a private resume
fix at the transition.

---

## 3. Timers and pause semantics

### 3.1 Three clocks

| Clock | Runs when | Stops when | Used for |
|---|---|---|---|
| **Wall clock** | always | never | Hard-out timer; Sniper 60 s and Hangman 30 s reply windows (seconds-scale, see below); schedule times |
| **Game clock** | game `clockState = active` | game pause, rest period | Hiding period, planning, question deadlines, Move window, curse durations, cooldowns, curse-cost timers, Long Shot guess window, Seabird auto-clear |
| **Hider clock** (per run) | game clock running **and** run in Seeking (incl. end game) **and** no exclusion | game pause, rest, Move window, overdue question, after found; **never runs during planning or the hiding period** (V2-3) | Run score; Seventh Seal; time-trap growth; percentage bonuses |

Formally, with intervals as pairs of `Temporal.Instant` and
`I_game` = the set of intervals in which the game clock runs (derived from
`GamePaused`/`GameResumed` and `GameDayEnded`/`GameDayStarted` events):

```ts
// All values are Temporal; durations are exact-time (§0.5).
type Interval = { start: Temporal.Instant; end: Temporal.Instant };

function hiderClock(run: Run, now: Temporal.Instant): Temporal.Duration {
  if (!run.seekingStartedAt) return Temporal.Duration.from('PT0S');   // V2-3: hiding period not counted
  const T0 = run.seekingStartedAt;
  const T1 = earliest(now, run.foundClaimedAt, run.hardOutEndedAt);   // stop instant
  const active = intersect([{ start: T0, end: T1 }], I_game)
    .flatMap(i => subtract(i, run.moveWindows))                       // Move: hider timer paused
    .flatMap(i => subtract(i, overdueIntervals(run)));                // unanswered past deadline
  return active
    .map(i => i.start.until(i.end, { largestUnit: 'hour' }))
    .reduce((a, d) => a.add(d), Temporal.Duration.from('PT0S'));
}

// overdueInterval(q) = [instant at which q.deadline.remaining reached PT0S,
//                       q.answer.receivedAt ?? q.resolvedAt ?? now]
// (resolvedAt: e.g. run ended). Only the parts that fall inside I_game count;
// the subtraction above handles that.

function gameClock(from: Temporal.Instant, to: Temporal.Instant): Temporal.Duration {
  return intersect([{ start: from, end: to }], I_game)
    .map(i => i.start.until(i.end, { largestUnit: 'hour' }))
    .reduce((a, d) => a.add(d), Temporal.Duration.from('PT0S'));
}

// A game-clock ClockTimer's remaining time:
//   remaining = max(PT0S, duration − gameClock(startedAt, now))
// projectedEndAt = now.add(remaining) if the game clock is running, else null.
// A hider-clock timer works the same way with hiderClock-style exclusions.
```

The scheduler (05_tech_stack) keeps one wake-up per `projectedEndAt`. It
recomputes all projections on every pause, resume, day boundary, Move window
and overdue transition. When a timer fires it appends the timer event, so
replay never depends on wall-clock time.

Second-scale windows (Sniper 60 s, Hangman 30 s): they run on the game clock
too (a pause freezes them), but they are short enough that the UI shows a wall
countdown; a pause during them freezes the remainder.

### 3.2 What pauses what (authoritative matrix)

Rows are timers, columns are conditions. ⏸ = paused, ▶ = keeps running, — = n/a.

| Timer | Game pause | Rest period | Move window | Overdue question | End game | After found |
|---|---|---|---|---|---|---|
| Hider clock (not started before seeking, V2-3) | ⏸ | ⏸ | ⏸ | ⏸ | ▶ | stopped |
| Hiding period countdown | ⏸ | ⏸ | — | — | — | — |
| Between-run planning (10 min) | ⏸ | ⏸ | — | — | — | — |
| Question deadline (pending) | ⏸ | ⏸ | ⏸ (Default, Q-RULE-9) | — | ▶ | cancelled |
| Move window | ⏸ | ⏸ | — | — | — | — |
| Timed curse duration (Right Turn, Jammed Door, …) | ⏸ | ⏸ | ▶ | ▶ | ▶ | ended |
| Curse cooldowns (doorway, hangman loss, attempt waits) | ⏸ | ⏸ | ▶ | ▶ | ▶ | ended |
| Curse cost timers (Labyrinth, Strider, Strongman, Bird Guide) | ⏸ | ⏸ | ▶ | ▶ | ▶ | — |
| Long Shot 5-min guess window / freeze | ⏸ | ⏸ | ▶ | ▶ | ▶ | ended |
| Seabird auto-clear | ⏸ | ⏸ | ▶ | ▶ | ▶ | ended |
| Sniper 60 s / Hangman 30 s reply | ⏸ | ⏸ | ▶ | ▶ | ▶ | ended |
| Time-trap growth | ⏸ | ⏸ | ⏸ | ⏸ | ▶ | stopped |
| Claim auto-confirm (2 min) | ⏸ | ⏸ | ▶ | ▶ | ▶ | — |
| Hard-out timer | ▶ | ▶ | ▶ | ▶ | ▶ | ▶ |

Rationale for the Move-window column: the rules say only that the *hider's
timer* is paused and seekers are frozen; game pause semantics ("all in-game
timers stop", [05/01]) apply only to a real pause. So curse durations keep
running during a Move (this is part of Move's price). Anything that *rewards*
the hider (hider clock, time traps) is paused, so a hider can't profit from the
window.

#### Outage grace (PLAN R15)

After server downtime, only timers where the player must act in the app are
extended by the outage window: answer deadlines, the Long Shot guess, the
Sniper photo, Hangman replies, found-claim auto-confirm and draw-keep picks.
Real-world timers are not extended: the hiding period, the Move window, curse
durations and cooldowns, Time Trap growth and the planning break. Scheduled
times (game-day start and end, hard-out) are never extended. Each machine
handles the server's outage-grace intent for its own deadlines (SRV-04 hook).

### 3.3 Hiding period

- Duration S30/M60/L180 min of game clock from `HidingPeriodStarted`.
- Seekers may not ask questions; hider has no cards (fresh deck, empty hand),
  so no powerups/curses can be played. (Hider *could* hold nothing; there is
  nothing to validate beyond "no questions".)
- Hider may declare/change the station at any time; at expiry the last declared
  station is locked and the zone is created. Stations are the referee map's
  official hiding stations. The server compares the anchor's fix with the
  station's icon point and warns the hider only. The rules say "if the
  hiding period ends and you're somewhere else, then that's where your hiding
  zone is" ([04/02]). The distance threshold for that warning and for
  auto-suggesting the nearest station is still decided in PLAN R14.
  Working default: warn above 150 m.
- **Hiding time does not include the hiding period (V2-3).** This is a fixed
  rule, not a setting. The hider clock starts at `seekingStartedAt` (§3.1),
  and the UI labels the hiding-period countdown as "not hiding time".

### 3.4 Question deadlines

- Deadline = `PT5M` (matching, measuring, radar, thermometer, tentacle) or
  photo S`PT10M`/M`PT10M`/L`PT20M`, a `ClockTimer` on the game clock from
  `QuestionAsked` (or from `QuestionRandomized`, which resets the deadline for
  the replacement — Default, Q-RULE-8).
- Veto/Randomize allowed only while Pending (received ≤ deadline), per [04/06]
  "during the response window".
- At deadline: `QuestionDeadlinePassed`; hider clock pauses until an answer is
  **received** by the server (R9); the answer earns **no cards** ([01/07]).
- **Reminders (settled, V2-13):** to the hider team at T−`PT2M`, T−`PT30S`,
  T+`PT0S`, then every `PT2M` while overdue. Seekers get one notice at
  T+`PT0S` ("answer overdue — hider clock paused"). Offsets are on the game
  clock, so a pause or a Move window shifts them. The scheduler emits
  `DeadlineReminderDue` timer events, and notification text comes from
  `content/<locale>/game.json` (`push.question_deadline.*`). Push text never
  contains the computed answer.
- Computed questions need little hider effort (review, then Send), but the
  deadline is unchanged, because the rules' deadline also covers human
  latency and offline gaps.
- `cannot_answer` is a valid in-time answer for **photo** questions and earns
  the reward ([01/09], [03/07]). Computed questions never need it: every
  non-photo question is answerable during the end game ([01/09]).

### 3.5 Curse timers and cooldowns (catalog)

Values are written in minutes or seconds for readability. The catalog stores
each one as a `DurationBySize` of ISO strings (e.g. Jammed Door duration
`{ "S": "PT30M", "M": "PT1H", "L": "PT3H" }`).

| Card | Timer | S | M | L | Clock | Semantics |
|---|---|---|---|---|---|---|
| Jammed Door | duration | 30 min | 60 min | 180 min | game | Restriction active; on expiry all doorway cooldowns also expire |
| Jammed Door | per-doorway cooldown | 5 min | 10 min | 15 min | game | Keyed by seeker-entered doorway label |
| Right Turn | duration | 20 | 40 | 60 min | game | |
| Gambler's Feet | duration | 20 | 40 | 60 min | game | |
| Hidden Hangman | reply window | 30 s | 30 s | 30 s | game | Hider misses → curse instantly cleared |
| Hidden Hangman | post-loss cooldown | 10 min | 10 min | 10 min | game | Seekers can't challenge again |
| Hidden Hangman | final wait | 10 min after the S1/M2/L3-th loss | | | game | then cleared |
| Mediocre Travel Agent | dwell requirement | 5 | 5 | 10 min | game | Seekers start a dwell timer at destination (asserted) |
| Labyrinth | cost timer (hider) | ≤10 | ≤20 | ≤30 min | game | Starts at first line drawn (hider taps start) |
| Bird Guide | cost recording | ≤5 | ≤10 | ≤15 min | game | Recorded duration becomes the target |
| Impenetrable Fog | duration | 60 | 60 | 60 min | game | |
| Non-Dominant Hand | duration | 30 | 45 | 60 min | game | |
| Shark | duration | 30 | 45 | 60 min | game | |
| Runner | duration | 30 | 45 | 60 min | game | |
| Zipped Lip | duration | 10 | 20 | 30 min | game | |
| Passenger Princess | duration | 30 | 45 | 60 min | game | |
| Express Route | duration | 10 | 20 | 30 min | game | |
| Landline | duration | 120 | 120 | 120 min | game | |
| Plagued Word | duration | 60 | 60 | 120 min | game | Zones created by questions vanish at expiry |
| Mind Meld | between attempts | 1 | 3 | 5 min | game | After a non-matching pair |
| Oracle | after wrong call | 1 | 3 | 5 min | game | |
| Pong Champion | between attempts | 1 | 3 | 5 min | game | |
| Shrewd Critic | after wrong guess | 2 | 5 | 10 min | game | |
| Curious Explorer | dwell requirement | 10 | 20 | 30 min | game | |
| Queue | dwell requirement | 5 | 5 | 5 min | game | Per line; distinct lines |
| Seabird | auto-clear | 30 | 45 | 60 min | game | No bird photo by then → cleared |
| Long Shot | guess window | 5 | 5 | 5 min | game | No guess → treated as wrong (Default, Q-RULE-12) |
| Long Shot | freeze | 18 | 27 | 45 min | game | Frozen: no transit, no curse progress, no questions (Default) |
| Sniper | response window | 60 s | 60 s | 60 s | game | From delivery of curse+photo |
| Strider | cost timer (hider) | 30 | 30 | 30 min | game | Distance computed from the hider's on-foot track over 30 min (§5.5 #42) |
| Strongman | cost timer (hider) | 15 | 15 | 15 min | game | Count recorded |
| Move | window | 10 | 20 | 60 min | game | §2.7 |

### 3.6 Time-trap growth

```ts
// interval: S PT15M / M PT30M / L PT1H; step: S PT4M / M PT6M / L PT10M
const elapsed = hiderClock(run, t).subtract(trap.placedAtHiderClock);
const n = Math.floor(elapsed.total('second') / interval.total('second'));   // integer count of whole intervals
const value = scale(step, n);                                               // §0.5 helper
```

Starting value `PT0S` (Default; the card states no initial value). Measured
on the hider clock (Default, Q-RULE-14). The value is frozen at trigger time
and added immediately as a `BonusAward`. A trigger is classifier-detected:
a seeker's track visits the station or passes through it along a referee-map
transit line ([X1/01] "passing through": rail line for train stations, same
side of the road for bus stops). Either side may also claim a trigger
(§8.2).
Untriggered traps at run end are worth nothing (the card left the hand on
placement, [X1/01]).

### 3.7 Pause and resume

- **Any** player (either side) can pause instantly — safety first ([05/01]).
  Spectators cannot.
- On pause, the server pins each player's last fix as their resume position
  (visible only to that player and the server; post-run reveal excludes it).
- **Resume (settled, V2-13):** the game resumes when the pauser approves
  **and** at least one member of the hider team **and** at least one member
  of the seeker side approve. Each approval means "I'm back at my paused
  position". One person can cover two of these roles; for example, a pauser
  on the seeker side counts as that side's approval.
- **Host force-resume:** the host can resume immediately at any time while
  paused, with no waiting period. The client requires an explicit
  confirmation step (a dialog that names who has not approved yet). The
  intent carries `confirmed: true`, and the server rejects it without that
  flag. The force is audit-logged (`GameResumeForced`) and shown in the feed.
- If the pauser has left the game, their approval is waived and one member
  per side is enough.
- Chat continues; location broadcast stops; question/curse/cost intents are
  rejected while paused (an offline-queued one that arrives during a pause is
  rejected with `error.game_paused`, §8.6).
- A pause takes effect at **server receipt** of the intent (R9). If a pause
  queued offline arrives late, the lost time can be credited by a clock
  adjustment correction (§8.3).
- Abuse guard: the feed shows total pause time per player for transparency.

### 3.8 Rest periods, game days, hard-out

- `ScheduledGameDay` windows are set pre-game as `ZonedDateTime` in the
  room's time zone (recommended in advance for fairness, [02/04]; the lobby
  warns if a rest period is shorter than `PT10H`). At a day's end,
  `GameDayEnded` → Resting: identical semantics to a pause, plus resume
  positions captured for everyone. The hider may leave the zone during rest
  ([05/01]) but must return.
- **Starting a game day (settled, V2-13):** the **host can always start**
  the day, at or before the scheduled time, with an explicit confirmation
  step. Otherwise the day starts as soon as **every team has at least one
  confirmation** (`GameDayStartConfirmed`, meaning "our team is back at our
  positions and ready"). The first confirmation per team counts.
  Confirmations given before the scheduled start count, so an early start
  only needs every team to confirm. Reaching the scheduled start only
  notifies; it never starts the clocks (§2.8).
- A rest that begins mid-question freezes the deadline; mid-hiding-period
  freezes the hiding period; mid-Move freezes the Move window.
- **Hard-out** (`Room.hardOutAt`, a `ZonedDateTime` converted to an instant,
  wall clock, [02/05]): game ends when the run list completes or the hard-out
  passes, whichever first. Notifications at T−`PT1H`, T−`PT15M`, T−`PT5M`. If
  a run is in progress:
  - `score_as_found` (default): the run ends at `hardOutAt` as if found
    (hider clock stops; hand bonuses and Duplicate count; open watches are
    settled with the normal prompts).
  - `void_run`: the run is discarded; that team's earlier runs (if any) count.
  - A run cut off during planning or the hiding period has no hiding time
    (`PT0S`, V2-3) and an empty hand. It is treated as "did not hide",
    whatever the policy (E-37).
  Teams that never hid are listed as "did not hide" and are not eligible to
  win (Default, Q-RULE-16). The hard-out is not affected by pauses or rests.

### 3.9 Between-run planning

Up to `PT10M` of game clock after the previous run is scored ([01/10]). The new
hider may start the hiding period early. With `planningAutoStart` (default
true), the hiding period starts automatically when the `PT10M` elapse. Seekers begin the next
run from the previous hider's hiding spot (server shows the point to all
players — it is public once the previous run ends).

---

## 4. Question catalog

### 4.1 Schema

The catalog holds data only. Every visible text (category templates,
subjects, clarifications, answer labels) lives in
`content/<locale>/questions.json` under keys derived from these IDs (§0.6).

```ts
type QuestionDefId = string;    // '<category>.<slug>', stable forever; also the content-key stem

interface CategoryDef {
  id: QuestionCategory;          // text: question.category.<id>.name / .template
  reward: { draw: number; keep: number };
  chaliceReward: { draw: number; keep: number };    // Overflowing Chalice clarification [04/07]
  deadline: DurationBySize;      // { S: 'PT5M', M: 'PT5M', L: 'PT5M' } etc.
  answerKinds: AnswerKind[];
  sizes: Size[];                 // category availability
  dieFace?: number;              // default Spotty Memory mapping (§5, seekers may reassign before 1st roll)
}

interface QuestionDef {
  id: QuestionDefId;             // text: question.<id>.subject / .clarification
  category: QuestionCategory;
  group?: QuestionGroup;         // enum: 'transit' | 'admin' | 'borders' | 'natural' | 'places_of_interest' | 'public_utilities'
  sizes: Size[];                 // availability by game size
  param?: PairedLength | { kind: 'custom' };      // radar/thermometer/tentacle distance
  answerKinds: AnswerKind[];     // overrides category default if set
  answerSource: 'computed' | 'human';             // §4.7
  computation?: ComputationSpec; // required iff answerSource = 'computed'
  requiredLayers: MapLayerId[];  // referee-map layers the computation reads (02_maps owns the layer ids)
  preconditions: Precondition[]; // checked at ask
  seekerInputs: SeekerInputSpec[];
}

type AnswerKind = 'yes' | 'no' | 'closer' | 'further' | 'hotter' | 'colder' | 'photo'
  | 'place' | 'not_within_reach' | 'null' | 'cannot_answer';

/** Rule-level semantics; 02_maps owns the geometry that implements each one (§4.4). */
type ComputationSpec =
  | { kind: 'radar' }
  | { kind: 'thermometer' }
  | { kind: 'matching_nearest'; layer: MapLayerId }        // nearest feature, same id?
  | { kind: 'matching_containing'; layer: MapLayerId; enclosedCountsAsMatch?: boolean } // admin levels, landmass
  | { kind: 'matching_station_name_length' }
  | { kind: 'matching_transit_line' }
  | { kind: 'matching_street' }
  | { kind: 'measuring_distance'; layer: MapLayerId }
  | { kind: 'measuring_elevation' }                         // referee-map DEM
  | { kind: 'tentacle'; layer: MapLayerId };

type MapLayerId = string;   // e.g. 'poi.museum', 'admin.l2', 'border.international', 'coastline',
                            // 'water.named', 'transit.rail_stations', 'transit.lines.metro', 'streets.named', 'dem'

type Precondition =
  | { kind: 'seekers_on_moving_transit'; check: 'classifier' }   // Transit Line (§8.1)
  | { kind: 'size_in'; sizes: Size[] }
  | { kind: 'map_layers_available' };    // every requiredLayer is curated on the referee map (possibly empty)

type SeekerInputSpec =
  | { kind: 'ask_fix'; required: true }                        // always auto-captured
  | { kind: 'thermometer_pins' }                               // start + end fixes
  | { kind: 'custom_distance' }                                // radar "Choose"
  | { kind: 'riding_route_pattern' }                           // Transit Line: route + direction/stop pattern from referee-map transit data
  | { kind: 'note'; required: false };                         // optional free text/media for colour; never needed for correctness
```

**Layer availability.** A published map version declares each layer either
as *curated* (which includes curated-but-empty) or as *not available on this
map* (02_maps). A question whose required layer is not available is
**disabled** for the game. The composer greys it out with the reason, and
Randomize skips it. A curated but empty layer gives the computed `null`
answer. So no map-based question falls back to a human answer because data
is missing (V2-1).

### 4.2 Categories

Templates below are summaries. The real text is
`question.category.<id>.template` in content.

| Category | Template (summary) | Reward (draw/keep) | Chalice | Deadline S/M/L | Answers | Answer source | Sizes | Default die |
|---|---|---|---|---|---|---|---|---|
| Matching | "Is your nearest ___ the same as my nearest ___?" | 3 / 1 | 4 / 1 | PT5M ×3 | yes, no, null | computed | S M L | 1 |
| Measuring | "Compared to me, are you closer to or further from ___?" | 3 / 1 | 4 / 1 | PT5M ×3 | closer, further, null | computed | S M L | 2 |
| Radar | "Are you within ___ of me?" | 2 / 1 | 3 / 1 | PT5M ×3 | yes, no | computed | S M L | 3 |
| Thermometer | "After traveling ___, am I hotter or colder?" | 2 / 1 | 3 / 1 | PT5M ×3 | hotter, colder | computed | S M L | 4 |
| Photo | "Send me a photo of ___." | 1 / 1 | 2 / 1 | PT10M / PT10M / PT20M | photo, cannot_answer | human | S M L | 5 |
| Tentacle | "Within ___ of me, which ___ are you nearest to? (You must also be within ___)" | 4 / 2 | 5 / 2 | PT5M ×3 | place, not_within_reach, null | computed | M L | 6 |

`cannot_answer` exists only for photo questions. The rules say every other
question stays answerable during the end game ([01/09]), and computed answers
don't depend on where the hider can still walk.

Size totals: **S = 58**, **M = 71**, **L = 80** questions (matches "80
questions" in [03/01]).

### 4.3 Global rules applied to every question

1. **One at a time.** Ask rejected while another question is Pending/Overdue
   (thermometer travel is *not* pending, §4.4.4).
2. **The referee map defines what exists (V2-1).** A place "exists" for a
   question if and only if it is a curated feature of the relevant layer of
   the game's pinned map version. The published map contains only features
   inside the map borders, so "places outside the map's boundaries do not
   exist" ([03/03], [03/04]) holds by construction. If no qualifying feature
   exists, the answer is `null`, and it still earns cards. Reality does not
   override the map during a game: a museum that closed last week still
   counts until a new map version is published and pinned by a future game.
3. **Definitions are shown, not argued.** Each map-based question shows the
   referee map's definition of its category, for example "what counts as a
   museum on this map" (authored in 02_maps, text in content), and the
   number of qualifying features. This replaces the rules' "same maps app",
   "≥5 Google reviews" and "seekers send a screenshot to clarify" advice
   ([03/02]). None of that exists in the app.
4. **Distance to a feature.** For point-like features (POIs, parks,
   mountains, stations, airports) distance is measured to the feature's
   **anchor point**, the map's equivalent of "measure from the map icon"
   ([03/03]); large-park oddities are accepted as the rules accept them. For
   line and area features (borders, coastline, high-speed lines, metro lines,
   water bodies) distance is measured to the nearest point of the geometry,
   and is zero when the point is inside an area feature. All distances are
   geodesic on WGS 84 (02_maps implements this).
5. **Ties between features** (two features exactly equidistant) are broken by
   the lower stable feature id, so computation is deterministic.
6. **Hider location = the anchor's location at the time of answering.**
   That is the `answerFix`: the location-anchor member's fix captured when
   the hider taps Send (§4.7, R4). [03/05] states this for radar; it applies
   to every computed question. Station-based questions (station name length,
   Transit Line) use the hider's current **zone station**.
7. **Seeker location = `askLocation`.** That is the asking device's fix at ask
   time, or the thermometer pins. It is public. If the asker has no fresh
   fix, the composer requires a manual pin, which is flagged as
   seeker-asserted to everyone. Computations use whatever ask location is
   recorded.
8. **Units.** Every threshold uses the value from the room's unit system
   (§0.1).
9. **No Google Street View** for seekers ([01/07]). This is shown as a
   reminder and cannot be enforced. Other research is allowed.

### 4.4 Full catalog with rule-level semantics

Notation: `d(p, f)` = distance from point `p` to feature `f` per §4.3 rule 4;
`nearest(L, p)` = the feature of layer `L` with minimal `d(p, ·)`;
`H` = `answerFix` (hider anchor at answer time); `S` = `askLocation`.
02_maps owns the geometry and the layer contents. This section owns what
the answer *means*.

#### 4.4.1 Matching (all sizes; 3/1; PT5M; yes / no / null; computed)

```
matching_nearest(L):    L empty → null
                        nearest(L, H).id == nearest(L, S).id → yes, else no
matching_containing(L): region(L, p) = the feature of L whose polygon contains p (or none)
                        neither H nor S covered → null
                        region(H) == region(S) → yes
                        landmass only: region(H) entirely enclosed by region(S) → yes ([03/03])
                        else no
```

The seekers' side of the comparison (`nearest(L, S)` or `region(L, S)`) is
computed at ask time and published in `seekerSideFacts`, e.g. "Your nearest
museum: Kunsthaus". The rules' "name your nearest X" step is therefore
automatic.

| Id | Group | Subject | Computation / layer | Notes (summary; text in content) |
|---|---|---|---|---|
| `matching.commercial_airport` | Transit | Commercial airport | nearest `poi.commercial_airport` | The rules' "has flights on Google Flights" test becomes curation guidance for this layer (02) |
| `matching.transit_line` | Transit | Transit line | `matching_transit_line` | **Precondition:** seekers on moving transit (classifier, §8.1). **Input:** `riding_route_pattern` (classifier suggests; seekers confirm). Yes iff the pattern **stops** at the hider's zone station; passing through without stopping = no ([03/03]) |
| `matching.station_name_length` | Transit | Station name's length | `matching_station_name_length` | Compares the length in grapheme clusters of the referee map's curated display name of (a) the hider's zone station and (b) the official hiding station nearest S. Spaces and hyphens count; "Station" counts if it is part of the curated name ([03/03]). Equal length → yes |
| `matching.street_or_path` | Transit | Street or path | `matching_street` on `streets.named` | A street entity ends when its name changes, including East/West suffixes; unnamed ways run from intersection to intersection (02 builds these entities). Same entity → yes |
| `matching.admin_1` | Admin divisions | 1st admin division | containing `admin.l1` | e.g. US state, Swiss canton, JP prefecture; the map author maps OSM admin levels to L1–L4 |
| `matching.admin_2` | Admin divisions | 2nd admin division | containing `admin.l2` | |
| `matching.admin_3` | Admin divisions | 3rd admin division | containing `admin.l3` | |
| `matching.admin_4` | Admin divisions | 4th admin division | containing `admin.l4` | Commonly partial coverage (e.g. only the city has boroughs): neither covered → null; one covered → no |
| `matching.mountain` | Natural | Mountain | nearest `natural.mountain` | |
| `matching.landmass` | Natural | Landmass | containing `natural.landmass`, enclosed counts | Landmass split decisions (Cape Cod-type cases) are made once by the map author |
| `matching.park` | Natural | Park | nearest `poi.park` (anchor point) | |
| `matching.amusement_park` | Places of interest | Amusement park | nearest `poi.amusement_park` | |
| `matching.zoo` | Places of interest | Zoo | nearest `poi.zoo` | |
| `matching.aquarium` | Places of interest | Aquarium | nearest `poi.aquarium` | |
| `matching.golf_course` | Places of interest | Golf course | nearest `poi.golf_course` | Curation: outdoor only, no mini golf, no driving ranges |
| `matching.museum` | Places of interest | Museum | nearest `poi.museum` | |
| `matching.movie_theater` | Places of interest | Movie theater | nearest `poi.movie_theater` | |
| `matching.hospital` | Public utilities | Hospital | nearest `poi.hospital` | |
| `matching.library` | Public utilities | Library | nearest `poi.library` | |
| `matching.foreign_consulate` | Public utilities | Foreign consulate | nearest `poi.foreign_consulate` | Curation: honorary consulates excluded |

#### 4.4.2 Measuring (all sizes; 3/1; PT5M; closer / further / null; computed)

```
measuring_distance(L):  L empty → null
                        dH = min_f d(H, f), dS = min_f d(S, f)   (each side's own nearest feature)
                        dH < dS → closer;  dH > dS → further;  dH = dS → closer (Default, Q-RULE-10)
measuring_elevation:    eH = DEM(H), eS = DEM(S)   (referee-map DEM, ground elevation; phone altimeter ignored)
                        |eH| < |eS| → closer (to sea level); |eH| > |eS| → further; equal → closer
```

`seekerSideFacts` publishes `dS` (or `eS`) rounded for display. It is the
seekers' own information, so publishing it is safe.

| Id | Group | Subject | Layer | Notes (summary) |
|---|---|---|---|---|
| `measuring.commercial_airport` | Transit | Commercial airport | `poi.commercial_airport` | |
| `measuring.high_speed_line` | Transit | High-speed train line | `transit.high_speed_lines` (geometry) | Curation: local definition, else EU (155 mph / 250 km/h new lines, 124 mph / 200 km/h upgraded) |
| `measuring.rail_station` | Transit | Rail station | `transit.rail_stations` | Light and heavy rail, metro/subway count |
| `measuring.international_border` | Borders | International border | `border.international` (geometry, clipped to map) | Enclaves count |
| `measuring.admin_1_border` | Borders | 1st admin division border | `border.admin_l1` | |
| `measuring.admin_2_border` | Borders | 2nd admin division border | `border.admin_l2` | |
| `measuring.sea_level` | Natural | Sea level (altitude) | `dem` | Compares ground elevation from the referee map's DEM; disabled if the map has no DEM |
| `measuring.body_of_water` | Natural | Body of water | `water.named` (geometry) | Any named body of water, excluding pools |
| `measuring.coastline` | Natural | Coastline | `coastline` (geometry) | Curated per the rules' definition (ocean, great lake, or water connected via a waterway never < 1 mi / 1.6 km across; diagram). The curated layer is the definition |
| `measuring.mountain` | Natural | Mountain | `natural.mountain` | |
| `measuring.park` | Natural | Park | `poi.park` (anchor point) | |
| `measuring.amusement_park` | Places of interest | Amusement park | `poi.amusement_park` | |
| `measuring.zoo` | Places of interest | Zoo | `poi.zoo` | |
| `measuring.aquarium` | Places of interest | Aquarium | `poi.aquarium` | |
| `measuring.golf_course` | Places of interest | Golf course | `poi.golf_course` | Outdoor only |
| `measuring.museum` | Places of interest | Museum | `poi.museum` | |
| `measuring.movie_theater` | Places of interest | Movie theater | `poi.movie_theater` | |
| `measuring.hospital` | Public utilities | Hospital | `poi.hospital` | |
| `measuring.library` | Public utilities | Library | `poi.library` | |
| `measuring.foreign_consulate` | Public utilities | Foreign consulate | `poi.foreign_consulate` | Exclude honorary |

#### 4.4.3 Radar (all sizes; 2/1; PT5M; yes / no; computed)

```
radar(r): geodesic distance(H, S) ≤ r → yes, else no      (r from the room's unit set; boundary counts as "within")
```

The radar asks about the hider's **location**, not their zone ([03/05]).
Seeker input: `ask_fix` (centre).

| Id | Imperial | Metric |
|---|---|---|
| `radar.r1` | ¼ mi | 500 m |
| `radar.r2` | ½ mi | 1 km |
| `radar.r3` | 1 mi | 2 km |
| `radar.r4` | 3 mi | 5 km |
| `radar.r5` | 5 mi | 10 km |
| `radar.r6` | 10 mi | 15 km |
| `radar.r7` | 25 mi | 40 km |
| `radar.r8` | 50 mi | 80 km |
| `radar.r9` | 100 mi | 160 km |
| `radar.choose` | any distance (seeker enters a value in the room's unit system) | |

`radar.choose` is **one** catalog question: asking it again with any distance
is a repeat (×2, ×3 …) (Default, Q-RULE-6).

#### 4.4.4 Thermometer (2/1; PT5M; hotter / colder; computed)

```
thermometer: d(endPin, H) < d(startPin, H) → hotter, else colder   (equal → colder, per "otherwise", [03/06])
             H = the hider's location at answer time, not at the time either pin was sent
```

Seeker inputs: `thermometer_pins`. Flow: `ThermometerStarted` (start fix,
chosen distance) → seekers travel → `QuestionAsked` with end fix. The server
validates crow-flies `distance(start, end) ≥ param` (room-unit value; computed,
enforced). Pins must be fresh GPS fixes; a manual pin is allowed only with a
seeker-asserted flag that everyone sees.

A thermometer in progress is **not** a pending question: other questions may be
asked while travelling (Default, Q-RULE-11). Only one open thermometer per side.
Curses constraining "the next question" apply at the moment the end pin is sent.

| Id | Imperial | Metric | S | M | L |
|---|---|---|---|---|---|
| `thermometer.t1` | ½ mi | 1 km | ✓ | ✓ | ✓ |
| `thermometer.t2` | 3 mi | 5 km | ✓ | ✓ | ✓ |
| `thermometer.t3` | 10 mi | 15 km | | ✓ | ✓ |
| `thermometer.t4` | 50 mi | 75 km | | | ✓ |

(Note thermometer 50 mi ↔ **75** km vs radar 50 mi ↔ **80** km — keep both as
printed.)

#### 4.4.5 Photo (1/1; PT10M / PT10M / PT20M; photo / cannot_answer; human)

Photo questions are the only `human` category. Answer: one photo in the
phone's normal aspect ratio (the server warns on crops far from
4:3/16:9/19.5:9 but does not block); EXIF/GPS stripped. `cannot_answer` when
the subject doesn't exist in the zone, or in the end game when the required
vantage point can't be reached; it still earns the reward. "Visible on the
mapping app" in the specs below means visible on the **referee map**
(V2-1). For `photo.biggest_water_in_zone`, the app helps the hider by listing
`water.*` features that touch the zone, largest first. This is a hider-only
aid; the photo is still human.

| Id | Subject | S | M | L | Specification (summary; text in content) |
|---|---|---|---|---|---|
| `photo.building_from_station` | Any building visible from transit station | ✓ | ✓ | ✓ | Stand directly outside a station entrance (any); roof and both sides; top of building in top ⅓ |
| `photo.widest_street` | Widest street | ✓ | ✓ | ✓ | Both sides of street; background optional |
| `photo.tree` | Tree | ✓ | ✓ | ✓ | Entire tree |
| `photo.tallest_in_sightline` | Tallest structure in current sightline | ✓ | ✓ | ✓ | Tallest from your perspective; top and both sides; top in top ⅓ |
| `photo.you` | You | ✓ | ✓ | ✓ | Selfie mode, phone perpendicular to ground, arm extended, default lens, no zoom |
| `photo.sky` | The sky | ✓ | ✓ | ✓ | Phone on ground, shoot straight up, default lens, no zoom |
| `photo.tallest_building_from_station` | Tallest building visible from transit station | | ✓ | ✓ | Outside a station entrance; roof & both sides; top in top ⅓; station itself excluded unless an unrelated tall building sits atop it |
| `photo.trace_nearest_street` | Trace nearest street/path | | ✓ | ✓ | Street visible on the referee map; intersection to intersection; traced (blackout or paper) |
| `photo.two_buildings` | 2 buildings | | ✓ | ✓ | Include bottom and up to four stories |
| `photo.restaurant_interior` | Restaurant interior | | ✓ | ✓ | No zoom; through the window from outside |
| `photo.park` | Park | | ✓ | ✓ | No zoom; phone perpendicular; stand 5 ft / 2 m from any obstruction |
| `photo.grocery_aisle` | Grocery store aisle | | ✓ | ✓ | No zoom; end of aisle; shoot directly down |
| `photo.place_of_worship` | Place of worship | | ✓ | ✓ | 5'×5' / 2 m×2 m section with three distinct elements (matchable) |
| `photo.train_platform` | Train platform | | ✓ | ✓ | 5'×5' / 2 m×2 m section with three distinct elements |
| `photo.half_mile_streets` | ½ mile of streets traced | | | ✓ | Continuous, 5 turns, no doubling back, north-up; streets on the referee map. **Metric value not printed in transcription** (Q-CAT-1) |
| `photo.tallest_mountain_from_station` | Tallest mountain visible from transit station | | | ✓ | Tallest from sightline; max 3× zoom; summit in top ⅓ |
| `photo.biggest_water_in_zone` | Biggest body of water in your zone | | | ✓ | Max 3× zoom; both sides or horizon; must touch the zone; largest overall among those touching |
| `photo.five_buildings` | 5 buildings | | | ✓ | Include bottom and up to four stories |

#### 4.4.6 Tentacle (M, L only; 4/2; PT5M; place / not_within_reach / null; computed)

```
tentacle(L, dist):  C = { f ∈ L : d(S, f) ≤ dist }                 (the "tentacles" reaching out from the seekers)
                    distance(H, S) > dist → not_within_reach        ("you must also be within ___")
                    C empty              → null                     (Default)
                    else                 → place(argmin_{f ∈ C} d(H, f))   (ties: lower feature id)
```

This follows the text and the diagram (a Voronoi cell clipped to the
circle). The hider's overall nearest feature may lie outside the circle. The
answer is still the nearest feature *within* the circle (Default, 02 Q6). The
candidate list `C` depends only on S and is published in `seekerSideFacts`.
The seekers see exactly which features they asked about, which replaces the
rules' "send a screenshot of candidates".

| Id | Subject | Layer | Imperial | Metric | M | L |
|---|---|---|---|---|---|---|
| `tentacle.museums` | Museums | `poi.museum` | 1 mi | 2 km | ✓ | ✓ |
| `tentacle.libraries` | Libraries | `poi.library` | 1 mi | 2 km | ✓ | ✓ |
| `tentacle.movie_theaters` | Movie theaters | `poi.movie_theater` | 1 mi | 2 km | ✓ | ✓ |
| `tentacle.hospitals` | Hospitals | `poi.hospital` | 1 mi | 2 km | ✓ | ✓ |
| `tentacle.metro_lines` | Metro lines | `transit.lines.metro` (a line = one named or coloured service; distance to its geometry) | 15 mi | 25 km | | ✓ |
| `tentacle.zoos` | Zoos | `poi.zoo` | 15 mi | 25 km | | ✓ |
| `tentacle.aquariums` | Aquariums | `poi.aquarium` | 15 mi | 25 km | | ✓ |
| `tentacle.amusement_parks` | Amusement parks | `poi.amusement_park` | 15 mi | 25 km | | ✓ |

### 4.5 Repeat-ask cost

- `repetition(q)` = 1 + number of earlier questions in **this run** with the
  same `catalogId` whose status is Answered / AnsweredLate / CannotAnswer /
  Vetoed / AutoVetoed. Randomized-away originals don't count; their
  replacements do. Counters reset each run.
- Reward = the category reward **repeated `repetition` times as separate
  draw-keep steps** — never combined. Example: matching asked a 2nd time →
  draw 3 keep 1, then draw 3 keep 1 (not draw 6 keep 2) ([01/07]).
- Combined with other modifiers, the number of sequential steps is
  `repetition × soothsayerFactor` (Soothsayer hit = 3, miss = 0), each step
  `draw = base.draw + chaliceExtra (0/1)` and `keep = base.keep` (or all drawn
  with Divine Blessing). One question consumes one Chalice charge regardless of
  steps (Default, Q-RULE-13).
- Banned questions (Drained Brain) and the Gilded-vetoed question cannot be
  asked at any cost.
- The seekers see the repetition multiplier in the composer before sending.

### 4.6 Randomize (powerup and Chasm)

**Pool items are catalog entries.** The parameter is part of the entry, so
picking among radars *is* picking a distance ("a 10 mi radar might become a
50 mi radar", [04/06]). The pool consists of the `QuestionDefId`s that are:

- in the same category as the question being randomized, and available in
  this game size;
- enabled on the referee map (§4.1 layer availability);
- **unasked in this run**, i.e. their repetition would be 1. Vetoed and
  auto-vetoed entries count as asked; randomized-away originals don't;
- not banned (Drained Brain) and not Gilded-removed, and not the original
  entry;
- satisfying their preconditions **now**. `matching.transit_line` qualifies
  only if the transit classifier currently puts the seekers on moving
  transit *and* identifies one route pattern with high confidence; that
  pattern becomes the seeker input. Otherwise it is excluded.

Per category:

| Category | Pool items | Parameter of the replacement |
|---|---|---|
| Matching / measuring | each subject entry | the entry's layer; `seekerSideFacts` recomputed at the original `askLocation` |
| Radar | `radar.r1`…`radar.r9`; `radar.choose` only if `randomizeIncludesCustomRadar` (Default false: choosing the distance defeats the randomness) | the entry's distance. If `radar.choose` is drawn, the seekers enter any distance; the replacement's deadline starts when they submit it |
| Thermometer | the size's `thermometer.t*` entries | new distance; handled as below |
| Photo | the size's photo entries | the photo deadline of the size applies |
| Tentacle | the size's tentacle entries | the entry's layer and distance, evaluated around the original `askLocation` |

Selection is uniform over the pool, drawn by the server's seeded RNG
(`HMAC(seed, 'randomize' ‖ counter)`, §8.4) and recorded in
`QuestionRandomized`. With `diceMode = 'physical'` and a pool of at most 6,
the app shows the numbered pool and the seekers enter a physical d6 roll
(faces above the pool size are rerolled). Larger pools always use the server RNG. If the pool is empty
the Randomize card cannot be played (Chasm: no effect). Null-answer results
are permitted ([04/06]). The replacement:

- is "automatically asked" with the same ask fix and inputs; it is not
  re-checked against gates or next-question constraints. The deadline
  resets to the full category deadline (Default, Q-RULE-8);
- is checked against Gilded Inquiry (a match → auto-veto + 3 cards);
- for **thermometer**: if the new distance ≤ distance already travelled, it
  is answered with the existing pins; otherwise the question returns to
  `ThermometerOpen` with the same start pin and seekers continue (Default,
  E-11);
- gets a fresh `AnswerComputation` (computed categories) like any new
  question.

### 4.7 Computed answers: review, send, fallback (V2-1)

**What is computed, when, and by whom.**

1. At `QuestionAsked`, the server resolves `answerSource` (photo → `human`;
   every other question → `computed`, because disabled questions can't be
   asked). It computes `seekerSideFacts` (public) and a first
   `AnswerComputation` (hider team only) from the anchor's latest fix.
2. While the question is Pending or Overdue, the server recomputes on every
   new anchor fix, at most every `PT10S`, and whenever the hider taps
   "Refresh location". Each result is an `AnswerComputation` event that only
   the hider team sees. The hider client runs the same `@jetlag/rules`
   computation locally on its offline map pack, so the preview also works
   offline (§8.6).
3. The **hider reviews and sends.** The answer screen shows the computed
   answer, a plain-language explanation (from the trace, e.g. "Your nearest
   museum: Rietberg, 0.9 km. Seekers' nearest: Kunsthaus → **No**"), and the
   features involved on the hider's map. The primary action is **Send**. The
   hider cannot edit the value. The only other actions are Veto or
   Randomize (if in hand), the Trickster override (§4.8), and the asserted
   fallback below.
4. **The answer fix.** On Send, the client captures the anchor's current fix
   (or uses its latest fix if it is still usable: ≤ `FIX_MAX_AGE`, ≤ `FIX_MAX_ACCURACY`) as
   `answerFix` and recomputes locally. If the result differs from the preview
   on screen (the hider moved), the client shows the new answer and asks
   again before sending. The intent carries `computationId` (the preview),
   `answerFix` and the client-computed answer.
5. **Server check.** On receipt the server:
   - checks the deadline by receipt time (R9);
   - checks that `answerFix` comes from the current anchor device, that it
     was captured after `askedAt` (skew-corrected) and that it is plausible
     against the anchor's track (speed, zone; anomalies are logged
     hider-only and audited post-run);
   - recomputes with `answerFix` on the referee map. If the server's value
     differs from the client's (version skew only), the server's value is
     sent and the hider is told why. Provenance is `computed`.

**Borderline fixes.** If the fix's accuracy circle crosses the decision
boundary (e.g. `|distance(H, S) − r| < accuracyM` for a radar), the
computation is marked `borderline`. The hider sees this and may refresh to
get a better fix within the deadline. The answer computed from the sent fix
is binding either way (Default, Q-RULE-30). `borderline` is **never** shown
to seekers, because it would reveal that the hider is near the boundary. It
appears in the post-run audit.

**Asserted fallback (location missing or stale).** If at the moment of
Send there is no usable anchor fix (≤ `FIX_MAX_AGE`, ≤ `FIX_MAX_ACCURACY`) (location
disabled, GPS lost in a tunnel, anchor device dead), the hider picks the
answer manually from the category's answer kinds. The client sends
`locationStatus` and the age of its last fix. The server accepts the
fallback only if its own latest anchor fix is also stale or missing at
receipt; otherwise it rejects with `error.fresh_location_available`, and
the client recomputes and offers Send. Provenance is
`asserted_location_unavailable`, and seekers see a badge "Hider-asserted:
location unavailable". When the next fresh anchor fix arrives (within
`PT10M`), the server computes what the answer would have been. Any mismatch
is logged and revealed post-run. It is not penalised automatically; it is
evidence for a dispute (§8.5). The post-run summary counts asserted answers
per run, so abuse is visible.

**Hider teams of several players.** Any hider-team member may tap Send. The
`answerFix` is always the anchor's fix (R4). If the sender isn't the anchor,
the server uses the anchor's latest fresh fix at receipt instead. If the
anchor changes while a question is pending, the new anchor's fixes apply
from that moment (`LocationAnchorChanged`).

**What leaves the hider team.** Seekers receive only `answer` and
`publicProvenance`. They never receive the computation, the trace,
distances, `borderline`, the answer fix or any geometry derived from the
hider's position (D6). Push text to seekers is "Question answered: Yes" at
most. Seeker-side elimination (02_maps) is exact against the same referee
map. It uses only public inputs: the answer, ask fix and pins, catalog
parameters and `seekerSideFacts`.

**Corrections.** The referee map is never "wrong" during a game. A sent
computed answer can be corrected (§8.3) only when its input fix was
demonstrably wrong (e.g. a GPS jump contradicted by the surrounding track),
and only with approval from both sides.

### 4.8 Curse of the Trickster and computed answers

[xdeck]: "You may lie — or provide a false photo — for one of the next three
questions." [X1/02]: lying is optional.

- **Window.** Casting Trickster (or a Duplicate copying it) creates a
  `lie_allowance` effect for the **next three questions asked** after the
  cast. A randomized-away original and its replacement count as one;
  auto-vetoed and vetoed questions count (Default, Q-RULE-31). Each of these
  questions gets `tricksterWindow` set. That flag is public, because the
  curse itself is public.
- **Override.** For a question in the window that the hider answers (in
  time or late), while that Trickster's one lie is unused, the answer screen
  offers "Send a different answer (Trickster)". The hider may pick any answer
  kind valid for the category, including `null` and `not_within_reach`; for a
  tentacle, any feature of the layer. For a photo, any photo ("false photo").
  Provenance is `trickster_override`, and the computed answer is kept
  alongside. One override per Trickster instance; two Tricksters
  (via Duplicate) give two independent allowances.
- **Seekers know the window, not the lie.** Trickster is cast openly
  (cast-photo rule; [X1/02]), so seekers know it is active.
  `publicProvenance` of an override is `computed`, or `human` for photos,
  exactly like a truthful answer. For every question in the window, whether
  or not the lie is used, seekers see one uniform marker, "Trickster active —
  may be false" (03 copy, 04 `AnswerProvenance` `tricksterWindow`), so the
  marker carries no information about which answer is the lie. The actual
  override is revealed at `RunRevealed`. 02_maps may draw window answers as "soft" constraints in the
  seekers' elimination view.
- **Logged and revealed.** `QuestionAnswerProvenance` (hider team only)
  records the true provenance and the computed answer. At `RunRevealed` the
  seekers' history marks the lie, and the post-run map replays elimination
  with the truthful answer.
- Rewards are unaffected: a lie earns the normal reward.
- **Without an active allowance** the server rejects any answer value that
  differs from its own computation (`error.answer_must_match_computation`),
  except through the asserted fallback (§4.7).

---

## 5. Card catalog

The card catalog ships as versioned static data (`catalog/cards.v1.json`,
generated from a TypeScript source of truth in `@jetlag/rules`). It contains
**no display text** (V2-6, §0.6). Card names, card texts, casting-cost
texts, rule clarifications and removal advice live in
`content/<locale>/cards.json` under `card.<cardDefId>.*`. Size and unit
values are MF2 placeholders filled from the catalog at render time. Verbatim
`en` text, including the Okaihau Express lyrics (licensing ignored, V2-12),
is seeded from `rules/deck.md`, `rules/expansion_deck.md`, `[04/07]` and
`[X1/02]`. The effect and cost summaries below are for readers of this
document. The machine-readable fields drive validation and UI.

### 5.1 Schema

```ts
type CardKind = 'time_bonus' | 'time_bonus_pct' | 'powerup' | 'curse' | 'neutral';

interface CardDef {
  id: CardDefId;                       // content keys: card.<id>.name / .text / .cost / .clarification
  set: 'base' | 'expansion1' | 'custom';
  kind: CardKind;
  count: number;                       // copies in the default deck
  hasClarification: boolean;           // CI: requires card.<id>.clarification in the source locale
  messageArgs: Record<string, CatalogValueRef>;   // MF2 variables used by the card's messages → catalog values (e.g. { distance: 'costs[0].params.minDistance' })
  countsAsPowerupForCosts: boolean;    // §5.3 note
  value?: DurationBySize | { percent: number };   // time bonuses, e.g. { S: 'PT2M', M: 'PT3M', L: 'PT5M' }
  play: PlayRule;
  costs: CastingCost[];                // all must be satisfied (curses)
  effects: EffectSpec[];
  lock: 'gating' | 'none';             // counts for the curse lock (§5.4) while its gate is open
  notInEndGame: boolean;
  minSeekers?: number;                 // e.g. Passenger Princess = 2 (human seekers)
  twoSideCompatible: boolean;          // reserved for D3 two-side mode
  removalAdvice?: RemovalAdviceId[];   // enum; text at card.<id>.removalAdvice.<adviceId> (§5.6)
  mapDependencies?: MapLayerId[];      // layers whose emptiness makes the card unplayable on a map (§5.6)
  privacyFlag?: 'home_address';        // Post Office
}

type RemovalAdviceId = 'no_bridges' | 'limited_street_view' | 'spends_money' | 'ethics_purchase'
  | 'privacy_home_address' | 'single_seeker' | 'no_airports' | 'no_post_offices' | 'no_museums'
  | 'car_mode' | 'google_dependent';

type PlayRule =
  | { kind: 'never' }                                  // time bonus, Nothing
  | { kind: 'payment_only' }                           // Discard Me
  | { kind: 'response_to_pending_question' }           // Veto, Randomize
  | { kind: 'any_time' }                               // most powerups/curses (subject to lock & cost)
  | { kind: 'immediately_on_keep' };                   // Empty Mind

type CastingCost =
  | { type: 'none' }
  | { type: 'discard_any'; count: number }                         // excludes Nothing; Discard Me may pay all
  | { type: 'discard_kind'; kind: 'curse' | 'powerup' | 'time_bonus'; count: number }
  | { type: 'discard_def'; defIds: CardDefId[]; count: number }   // e.g. veto; 2/3/5 bonus
  | { type: 'discard_hand' }
  | { type: 'discard_time_minutes'; atLeast: DurationBySize }     // whole fixed-value cards only; may overpay
  | { type: 'dice'; sides: 6; noEffectOn: number[] }              // card consumed; fizzles on listed faces
  | { type: 'physical'; evidence: EvidenceKind[]; timer?: DurationBySize | Duration;
      record?: 'count' | 'duration' | 'distance' | 'category' | 'percent' | 'century' | 'attributes';
      mustCastImmediately?: boolean; cannotStartIfLocked?: boolean; canFail?: boolean }
  | { type: 'condition'; id: ConditionId;                          // text: condition.<id>.label (content)
      check: 'computed' | 'classifier' | 'asserted';               // §8.1
      params?: ConditionParams }                                    // e.g. { minDistance: PairedLengthBySize, subject: 'all_seekers' }
  | { type: 'forfeit_next_reward' }
  | { type: 'zone_radius'; factor: number; mustBeInsideNewZone: boolean }
  | { type: 'tracker_reversed' }
  | { type: 'no_more_draws' }
  | { type: 'share_home_address' };

type EvidenceKind = 'photo' | 'video' | 'link' | 'text' | 'number' | 'gps_track';

type EffectSpec =
  | { type: 'gate'; blocks: ('questions' | 'transit')[]; clear: ClearSpec; then?: EffectSpec }
  | { type: 'next_question_constraint'; count: number; constraint: ConstraintId; check: 'computed' | 'classifier' | 'asserted' }
  | { type: 'timed_restriction'; duration: DurationBySize | Duration; ruleId: EffectRuleId;   // text: effect.<ruleId>
      cooldown?: DurationBySize; check: 'asserted' }
  | { type: 'persistent_restriction'; ruleId: EffectRuleId }          // rest of run
  | { type: 'forced_action'; ruleId: EffectRuleId }                   // U-Turn
  | { type: 'question_ban'; count: 3; distinctCategories: true }
  | { type: 'category_disable_random'; reroll: 'on_each_question' }
  | { type: 'question_area_ban'; radius: PairedLengthBySize; duration: DurationBySize }
  | { type: 'auto_veto_dice'; questions: 3; vetoOn: number[] }
  | { type: 'auto_randomize_dice'; questions: 3; randomizeOn: number[] }
  | { type: 'secret_question_trap'; reward: { drawKeep: 3 } }
  | { type: 'reward_modifier'; mod: 'extra_draw' | 'keep_all' | 'prediction'; questions?: number }
  | { type: 'hand_limit'; delta?: number; unlimited?: boolean }
  | { type: 'draw'; draw: number; keep: number | 'all'; discardFirst?: number }
  | { type: 'deck_modifier'; op: 'remove_def' | 'reorder_top' | 'search_pick'; n?: number }
  | { type: 'zone_radius'; factor: number }
  | { type: 'score'; op: 'bonus_cards_multiplier' | 'double_current_hiding_time'; value?: number }
  | { type: 'watch'; failure: WatchFailureId; award: DurationBySize; once: boolean }   // text: effect.watch.<failure>
  | { type: 'freeze'; duration: DurationBySize }
  | { type: 'lie_allowance'; questions: 3 }
  | { type: 'endgame_free_movement' }
  | { type: 'subgame'; kind: 'hangman' | 'oracle' | 'mind_meld' | 'pong' | 'long_shot' | 'sniper' }
  | { type: 'role_assignment'; role: 'passenger_princess'; duration: DurationBySize }
  | { type: 'auto_clear_after'; after: DurationBySize }
  | { type: 'move'; window: DurationBySize }
  | { type: 'time_trap'; interval: DurationBySize; step: DurationBySize }
  | { type: 'duplicate' }
  | { type: 'veto' } | { type: 'randomize' };

type ClearSpec = {
  by: 'seekers_claim_hider_confirms' | 'auto' | 'subgame';
  requirementId: ClearRequirementId;       // text: clear.<id>.requirement (content)
  evidence: EvidenceKind[];
  dwell?: DurationBySize | Duration;       // time spent somewhere
  attemptCooldown?: DurationBySize;
  check: 'computed' | 'classifier' | 'asserted';
};
```

### 5.2 Base deck — time bonuses (55 cards)

| Id | S | M | L | Count |
|---|---|---|---|---|
| `tb_2_3_5` | 2 min | 3 min | 5 min | 25 |
| `tb_4_6_10` | 4 | 6 | 10 | 15 |
| `tb_6_9_15` | 6 | 9 | 15 | 10 |
| `tb_8_12_20` | 8 | 12 | 20 | 3 |
| `tb_12_18_30` | 12 | 18 | 30 | 2 |

Time bonuses: `play: never`; leave the hand only by discard; count only if in
hand at run end ([04/05]).

### 5.3 Powerups and neutral cards

| Id | Set | Count | Kind | Play | Effect (machine) | Notes |
|---|---|---|---|---|---|---|
| `veto` | base | 4 | powerup | response_to_pending_question | `veto` | No answer, no reward; question counts as asked (repeat costs ×N). Public. |
| `randomize` | base | 4 | powerup | response_to_pending_question | `randomize` | §4.6. Original not asked. Public. |
| `draw1_expand1` | base | 2 | powerup | any_time | `draw{1, keep 1}` + `hand_limit{+1}` rest of run | Silent (hider only). Stackable. |
| `discard2_draw3` | base | 4 | powerup | any_time | `draw{3, keep all, discardFirst 2}` | Needs 2 *other* cards in hand; silent |
| `discard1_draw2` | base | 4 | powerup | any_time | `draw{2, keep all, discardFirst 1}` | Needs 1 other card; silent |
| `duplicate` | base | 2 | powerup | any_time | `duplicate` | Plays as exact copy of another card in hand (incl. its casting cost); original stays. At run end: copies one time bonus (§7). Public iff the copy is public. |
| `move` | base | 1 | powerup | any_time, not end game | `move{S10, M20, L60}` | Discard entire hand; reveal original station; §2.7. Public. |
| `x_tb_20_36_60` | x1 | 4 | time_bonus | never | value S20/M36/L60 | Values as printed (M36 looks irregular — verify, Q-CAT-2) |
| `x_tb_pct_5` | x1 | 4 | time_bonus_pct | never | 5% of base hiding time | §7 |
| `x_tb_pct_10` | x1 | 4 | time_bonus_pct | never | 10% of base hiding time | §7 |
| `x_discard3_draw4` | x1 | 4 | powerup | any_time | `draw{4, keep all, discardFirst 3}` | Needs 3 other cards; silent |
| `x_draw2_expand2` | x1 | 2 | powerup | any_time | `draw{2, keep all}` + `hand_limit{+2}` | Silent |
| `x_discard_me` | x1 | 2 | neutral (payment) | payment_only | pays the **entire** casting cost of a curse whose cost involves discarding | Usable for: discard N, discard kind, discard specific card, discard hand, discard ≥X minutes. Not for non-discard costs. Hidden. |
| `x_nothing` | x1 | 5 | neutral | never | — | Cannot be played or used to pay a casting cost; may be discarded voluntarily/for overflow; may be discarded by Discard X Draw Y (Default, Q-RULE-18) and is discarded with "discard your hand" |
| `x_time_trap` | x1 | 5 | powerup | any_time | `time_trap{interval S15/M30/L60, step S4/M6/L10}` | Place on any official game station (valid hiding-zone station); public; leaves hand on placement; §3.6 |

`countsAsPowerupForCosts` ("discard a power-up"): veto, randomize, duplicate,
discard1_draw2, discard2_draw3, x_discard3_draw4, draw1_expand1,
x_draw2_expand2 (list from [X1/02] Shark/Zipped Lip) **plus Move** (the base
rules call Move a powerup) — Default; Time Trap, Discard Me and Nothing do not
count (Q-RULE-17).

**Default deck counts:** base = 55 time bonus + 21 powerups + 24 curses = **100**
(55/21/24 ≈ the recommended 50/25/25). Expansion 1 = 12 time bonus + 18
powerup/neutral + 50 curses = **80**. Curses are 1 copy each (the deck files
list no count for curses; Q-CAT-3).

### 5.4 The curse lock and "blocking" classification

Rule ([04/07]): multiple curses may be played at once, but there cannot be more
than one active curse preventing the seekers from asking questions or taking
transit; while one is active, the hider must wait for it to be cleared before
playing another curse.

Model:

- A curse has `lock: 'gating'` if it has a `gate` effect (blocks questions
  and/or transit until a clear condition) **or** a `next_question_constraint`
  (Bridge Troll, Ransom Note, Rewind, Grass-Toucher, Blind Wanderer, Freewheeler,
  Quill, Post Office): until satisfied these effectively prevent asking.
  Long Shot gates only during its freeze.
- Persistent partial restrictions (Urban Explorer, Spotty Memory, Drained
  Brain, Plagued Word, Data Leak), timed movement restrictions (Right Turn,
  Gambler's Feet, Jammed Door, Fog, Shark, Runner, …), forced actions (U-Turn,
  Express Route) and hider-side buffs are `lock: 'none'`. Rationale: treating a
  rest-of-run partial restriction as "preventing questions" would forbid all
  further curses for the run, which cannot be intended. Jammed Door (can deny
  boarding a train) and Express Route (prevents leaving transit) are the most
  debatable; their classification is a per-room override (Q-RULE-3).
- `curseLock = 'strict'` (default): while any `gating` curse's gate is open,
  **no** curse may be cast (literal reading of "you must wait for the curse to
  be cleared before you can play another curse"). `gating_only`: only another
  gating curse is refused. Either way, simultaneous multi-cast is allowed in a
  single intent as long as at most one of the batch is gating (the batch is
  validated as a unit; the gating one is applied last).
- Ransom Note and Cairn: the hider cannot *start* paying the cost while unable
  to cast a curse; once the cost is complete it must be cast immediately
  (`cast_now` obligation; the lock cannot have become occupied in between
  because nothing else can be cast while the obligation is open).
- Watches (Egg/Lemon/Water Weight/souvenir) don't count for the lock after
  their gate clears.
- Powerups are never affected by the lock.

### 5.5 Curse catalog

Notation per curse: **Effect** (summary of card text), **Cost** (machine
form), **Clear/end**, **Lock**, flags. Distances list `imperial | metric`.
"Seeker count" includes an Egg Partner egg for "all seekers must…" requirements
([04/07]) but not for minimum-seeker preconditions (Q-RULE-19).

#### 5.5.1 Base curses (24)

1. **`curse_zoologist` — Curse of the Zoologist**
   Effect: hider photographs a wild fish/bird/mammal/reptile/amphibian/bug; seekers must photograph a wild animal of the same category before asking another question.
   Cost: `physical{photo, record: category}`.
   Clear: `gate[questions]` cleared by seeker photo, hider confirms. "Bug" = insects, arachnids, millipedes, centipedes, colloquial bugs; wild = not captive (farms/sanctuaries excluded); disputes defer to Wikipedia; crustaceans etc. invalid.
   Lock: gating.

2. **`curse_unguided_tourist` — Curse of the Unguided Tourist**
   Effect: hider sends an unzoomed Street View image from a street within 500 ft | 150 m of the seekers' current location, parallel to horizon, with a human-built structure that is not part of a road (incl. curbs/sidewalks). Seekers must find it in real life without internet research before using transportation or asking; send verification photo.
   Cost: `condition{seekers_outside, asserted}`.
   Clear: `gate[questions, transit]`, seeker photo, hider confirms. App helper: map picker on the hider's map showing the 150 m/500 ft circle around seekers (computed, hider-only).
   Lock: gating. Removal advice: `limited_street_view` (e.g. Germany). The Street View image is card content that the hider fetches from outside the app. It is not a map-referee question, so V2-1 doesn't affect it (Q-RULE-29).

3. **`curse_endless_tumble` — Curse of the Endless Tumble**
   Effect: seekers must roll a die at least 100 ft | 30 m (unaided, rolled distance measured parallel to ground) landing 5 or 6 before asking. Hitting someone with the die awards the hider S10/M20/L30 min (immediately).
   Cost: `dice{d6, noEffectOn [5,6]}` (card consumed on fizzle).
   Clear: `gate[questions]`, seeker video/claim. Watch: `tumble_hit` award (each hit, asserted by seekers or hider; Default allows repeats, Q-RULE-20). Lost/unclean die doesn't count.
   Lock: gating.

4. **`curse_hidden_hangman` — Curse of the Hidden Hangman**
   Effect: before asking or boarding transportation, seekers must beat the hider at hangman: 5-letter real dictionary word in the game language; game ends on correct word guess or 7 wrong letters. Hider must reply within 30 s. After a loss, 10-min cooldown. After S1/M2/L3 losses, wait 10 more min, then cleared. Hider failing a 30 s reply → instantly cleared.
   Cost: `discard_any{2}`.
   Clear: `subgame: hangman` (in-app optional; word stored server-only; dictionary check per room language; or manual outcome logging).
   Lock: gating.

5. **`curse_overflowing_chalice` — Curse of the Overflowing Chalice**
   Effect: for the next three questions, hider draws (not keeps) one extra card. Per category: matching 4/1, measuring 4/1, thermometer 3/1, radar 3/1, photo 2/1, tentacle 5/2.
   Cost: `discard_any{1}`.
   End: `reward_modifier{extra_draw, questions 3}` — consumed by the next three question *rewards* (questions that actually draw), Default Q-RULE-13.
   Lock: none.

6. **`curse_mediocre_travel_agent` — Curse of the Mediocre Travel Agent**
   Effect: hider picks a publicly accessible place within S¼/M¼/L½ mi | S0.5/M0.5/L1 km of the seekers' location; seekers (not on transit) must go there, stay ≥S5/M5/L10 min, send ≥3 photos enjoying their vacation, and procure a souvenir. If the souvenir is lost before the hider is caught, hider gets S30/M45/L60 min.
   Cost: `condition{destination farther from hider than seekers' current location, computed}` + `condition{seekers not on transit, classifier}`. Server validates the chosen pin: within radius of the seekers' fresh fixes and `dist(pin, hider) > dist(seekers, hider)` (hider anchor fix at receipt).
   Clear: `gate[questions]` (dwell + 3 photos + souvenir), then `watch{souvenir lost before catch}` — settled at found (prompt "souvenir present?").
   Lock: gating (gate phase).

7. **`curse_luxury_car` — Curse of the Luxury Car**
   Effect: hider photographs a car; seekers must photograph a more expensive car before asking.
   Cost: `physical{photo, record: text(model+year)}`.
   Clear: `gate[questions]`; MSRP for production year, no add-ons; both cars identifiable; consensus on uncertain model/year.
   Lock: gating.

8. **`curse_u_turn` — Curse of the U-Turn**
   Effect: seekers must disembark at the next station (the next stop their vehicle will actually make), provided it is served by another transit service within S½/M½/L1 h.
   Cost: `condition{seekers heading wrong way: next station further from hider than seekers now, computed over classifier input}`. The classifier proposes the seekers' route pattern and next stopping station from referee-map transit data. The hider confirms or picks the next station ([04/07]: "tell them what you believe their next station is"). The distance comparison itself is computed. If the seekers' route can't be identified, the hider-picked station is used (flagged `classifier_overridden`).
   End: `forced_action`, cleared when seekers report disembarking.
   Lock: none.

9. **`curse_bridge_troll` — Curse of the Bridge Troll**
   Effect: next question asked from under a bridge (all seekers have part of body under it). Bridge = elevated structure acting as path/road/railway.
   Cost: `condition{all seekers ≥ S1/M5/L30 mi | S2/M10/L50 km from hider, computed}`. `mapDependencies` advisory: no bridges.
   End: `next_question_constraint{1, under_bridge, asserted}`.
   Lock: gating. Removal advice: no bridges on map.

10. **`curse_water_weight` — Curse of the Water Weight**
    Effect: seekers must acquire and carry ≥2 L of liquid per seeker (egg counts) for the rest of the run; can't ask until acquired; liquid already carried doesn't count. Lost/abandoned (>10 ft | 3 m from every seeker) → hider gets S30/M30/L60 min, hider informed immediately.
    Cost: `condition{every seeker within 1,000 ft | 300 m of a feature of water.* (natural or man-made, not a pool, on the referee map), computed}`.
    Clear: `gate[questions]` (acquired) then `watch{liquid lost/abandoned}` once; settled at found.
    Lock: gating (gate phase). "2 liters" printed in metric only — imperial rooms display "2 liters" verbatim.

11. **`curse_jammed_door` — Curse of the Jammed Door**
    Effect: for S½/M1/L3 h, to pass through a doorway into a building, business, train or vehicle, seekers roll 2d6; <7 = can't enter that space (via any doorway). A doorway may be re-attempted after S5/M10/L15 min. Roll only once the door is visible; internal doors within the same building exempt; when in doubt roll. Curse expiry ends all cooldowns.
    Cost: `discard_any{2}`.
    End: `timed_restriction` with per-doorway cooldown; app offers dice roller + cooldown list keyed by doorway label.
    Lock: none (override possible, Q-RULE-3).

12. **`curse_cairn` — Curse of the Cairn**
    Effect: hider gets one attempt to stack rocks (each touches one other; 5 s stand before adding; fall = any non-base rock touches ground); reports height last stood 5 s. Seekers must build same count before asking; restart on fall; rocks found in nature; disperse after.
    Cost: `physical{photo/video, record: count, mustCastImmediately, cannotStartIfLocked}`.
    Clear: `gate[questions]`.
    Lock: gating.

13. **`curse_urban_explorer` — Curse of the Urban Explorer**
    Effect: rest of run, seekers can't ask questions while on transit or in a transit station (platform or any building associated with the station). Questions pending from before still must be answered.
    Cost: `discard_any{2}`.
    End: `persistent_restriction` → at ask, the transit classifier must not place the asker on transit or within a referee-map station area (platform or associated building). Seekers may override a false positive, which is flagged (`classifier`).
    Lock: none.

14. **`curse_impressionable_consumer` — Curse of the Impressionable Consumer**
    Effect: seekers must enter/gain admission to a location or buy a product they saw advertised in the world (not on a device), ad ≥100 ft | 30 m from the product/location, before asking. Specific services must be bought and received; public non-business places don't count.
    Cost: `forfeit_next_reward`.
    Clear: `gate[questions]`.
    Lock: gating. Removal advice: if players don't want to spend money.

15. **`curse_egg_partner` — Curse of the Egg Partner**
    Effect: seekers must acquire a real egg before asking; egg becomes a seeker team member. If any team member is abandoned or killed (egg: any visible crack) before run end, hider gets S30/M45/L60 min. Egg counts as a seeker for other "all seekers" curses.
    Cost: `discard_any{2}`.
    Clear: `gate[questions]` (egg acquired) then `watch{member abandoned or killed}` once; settled at found. Server adds a virtual `egg` seeker to the side for curse requirement counting.
    Lock: gating (gate phase). **notInEndGame.** Removal advice: ethics/purchasing.

16. **`curse_distant_cuisine` — Curse of the Distant Cuisine**
    Effect: hider finds a restaurant in the zone explicitly serving a single foreign country's (or single-country region's) food; seekers must visit a restaurant serving food from a country at equal or greater distance before asking. Distance = from each party's exact location to the nearest point of that country.
    Cost: `condition{hider at that restaurant, asserted}` (+ hider records the country). Clear: the seekers record their restaurant's country. The rule "equal or greater distance, measured from each party's exact location to the nearest point of that country" is computed if the referee map ships the `world.countries` reference layer (02); otherwise it is asserted.
    Clear: `gate[questions]`.
    Lock: gating.

17. **`curse_right_turn` — Curse of the Right Turn**
    Effect: for S20/M40/L60 min seekers may only turn right at street intersections (roads for cars or their sidewalks); dead end with no right turn for 1,000 ft | 300 m → may do a 180.
    Cost: `discard_any{1}`.
    End: `timed_restriction`.
    Lock: none.

18. **`curse_labyrinth` — Curse of the Labyrinth**
    Effect: hider spends up to S10/M20/L30 min drawing a solvable maze (no internet, timer from first line, may restart drawing but not timer); seekers must solve before asking.
    Cost: `physical{photo, timer S10/M20/L30}`.
    Clear: `gate[questions]` (photo of solved maze).
    Lock: gating.

19. **`curse_bird_guide` — Curse of the Bird Guide**
    Effect: hider films one bird continuously up to S5/M10/L15 min; timer stops when bird leaves frame (bird must be in frame from start; any recognizable portion counts). Seekers must film a bird for ≥ that duration before asking; unlimited attempts.
    Cost: `physical{video, record: duration, timer max S5/M10/L15}`.
    Clear: `gate[questions]`.
    Lock: gating.

20. **`curse_spotty_memory` — Curse of the Spotty Memory**
    Effect: rest of run, one random category is disabled at all times; roll a die after the cast and again each time a question is asked; repeats allowed. Seekers assign die numbers to categories before the first roll; small games (5 categories) reroll a 6.
    Cost: `discard_kind{time_bonus, 1}` (fixed or percentage bonus).
    End: `category_disable_random`; server rolls (or records physical roll) per mapping (default faces §4.2). Rolled at `QuestionAsked` (after validating the ask against the *previous* roll).
    Lock: none.

21. **`curse_lemon_phylactery` — Curse of the Lemon Phylactery**
    Effect: before asking, each seeker (egg included) must affix a real lemon to their outermost clothing/skin; if any lemon stops touching its seeker, hider gets S30/M45/L60 min (inform immediately).
    Cost: `discard_kind{powerup, 1}`.
    Clear: `gate[questions]` then `watch{lemon detached}` once.
    Lock: gating (gate phase). **notInEndGame.**

22. **`curse_drained_brain` — Curse of the Drained Brain**
    Effect: hider chooses three questions in different categories; seekers can't ask them for the rest of the run (not even at increased cost).
    Cost: `discard_hand` (all other cards; Discard Me may pay it).
    End: `question_ban{3, distinct categories}`. May be cast between a question and its answer (reward then drawn into the emptied hand) but cannot ban that pending question.
    Lock: none.

23. **`curse_ransom_note` — Curse of the Ransom Note**
    Effect: the next question must be composed of words/letters cut out of printed material found in the wild (not printed by seekers), coherent, ≥5 words; abbreviations OK; extra context (thermometer pins etc.) may be sent normally.
    Cost: `physical{photo, record: none, mustCastImmediately, cannotStartIfLocked}` — spell "Ransom Note" as a ransom note, without using this card.
    End: `next_question_constraint{1, ransom_note_photo_attached, asserted}` — the ask composer requires a photo attachment.
    Lock: gating.

24. **`curse_gamblers_feet` — Curse of the Gambler's Feet**
    Effect: for S20/M40/L60 min seekers roll a d6 before taking steps, and may take that many steps before rolling again; individually or one roll for all; extra steps must be made up retroactively; unsafe situations exempt.
    Cost: `dice{d6, noEffectOn [2,4,6]}`.
    End: `timed_restriction`.
    Lock: none.

#### 5.5.2 Expansion 1 curses (50)

25. **`x_curse_five_minute_king` — Curse of the 5-Minute King**
    Effect: remove all S2/M3/L5-minute bonus cards from the deck for the rest of the run, then reshuffle.
    Cost: `discard_def{tb_2_3_5, 2}`.
    End: `deck_modifier{remove_def}` — removes all `tb_2_3_5` from draw pile and discard pile (Default) into `removedFromRun`; reshuffles draw pile. Instant.
    Lock: none.

26. **`x_curse_tiny_home` — Curse of the Tiny Home**
    Effect: all time bonus cards held at end of run are worth 50% extra.
    Cost: `zone_radius{0.5, mustBeInsideNewZone}` — playable only if the hider anchor's fresh fix is within half the current radius of the station (computed; a missing or stale fix blocks the cast, because this is the hider's own location).
    End: `zone_radius{0.5}` + `score{bonus_cards_multiplier 1.5}`.
    Lock: none. **notInEndGame.**

27. **`x_curse_mind_meld` — Curse of the Mind Meld**
    Effect: on three, two seekers say a word; if different, wait S1/M3/L5 min, then both say a word they think is the midpoint; no repeats, no signalling; can't ask until they say the same word.
    Cost: `discard_any{1}`. `minSeekers: 2` (Default; Q-RULE-19).
    Clear: `subgame: mind_meld` (attempt log + cooldown); seekers claim.
    Lock: gating.

28. **`x_curse_soothsayer` — Curse of the Soothsayer**
    Effect: rest of run, after each question is asked the hider may predict the next question; right → triple rewards (three sequential draw-keeps); wrong → no reward.
    Cost: `discard_kind{curse, 1}`.
    End: `reward_modifier{prediction}`. Prediction is optional each time, secret, locked before the next `QuestionAsked`; compared by `catalogId` (radar.choose compares id only). Applies to the predicted question's reward; if that question is vetoed/late/forfeited there is nothing to triple.
    Lock: none.

29. **`x_curse_express_route` — Curse of the Express Route**
    Effect: seekers can't disembark any transit for S10/M20/L30 min unless at the end of a line.
    Cost: `discard_time_minutes{S10/M20/L30}` (whole cards; overpay allowed; percentage cards excluded).
    End: `timed_restriction`.
    Lock: none (override possible).

30. **`x_curse_archaeologist` — Curse of the Archaeologist**
    Effect: hider sends photo of a building/structure with age verifiable within a century; seekers must find one from the same century or earlier (also verifiable) before asking. Credible source referencing the object; renovated = original date; full rebuilds/replicas = no.
    Cost: `physical{photo + link, record: century}`.
    Clear: `gate[questions]`.
    Lock: gating.

31. **`x_curse_void` — Curse of the Void**
    Effect: for the next three questions, hider rolls a die; 1–4 → automatically vetoed.
    Cost: `discard_def{veto, 1}`.
    End: `auto_veto_dice{3, [1,2,3,4]}`; rolled at ask (after Gilded and Chasm checks). Auto-veto counts as asked.
    Lock: none.

32. **`x_curse_impenetrable_fog` — Curse of the Impenetrable Fog**
    Effect: for one hour, at every street intersection (named street/path) seekers assign directions to die faces (each direction ≥1 face) and roll; RNG if >6 directions.
    Cost: `dice{d6, noEffectOn [1,3,5]}`.
    End: `timed_restriction{60 min all sizes}`.
    Lock: none.

33. **`x_curse_gilded_inquiry` — Curse of the Gilded Inquiry**
    Effect: hider secretly chooses one question; if seekers ask it after this curse, it is automatically vetoed and the hider instantly draws and keeps three extra cards.
    Cost: `forfeit_next_reward`.
    End: `secret_question_trap` (secret `catalogId`, server-only + hider). Triggers once; the question is then removed for the rest of the run ([X1/02]). Draw blocked if Empty Mind's no-draw is active.
    Lock: none.

34. **`x_curse_rewind` — Curse of the Rewind**
    Effect: seekers must ask their next question from the exact place they asked their last question.
    Cost: `condition{last question was asked during end game, computed}` (uses `endGameStartedAt`, §2.4; casting it reveals the end game to seekers).
    End: `next_question_constraint{1, askFix within max(25 m, accuracy) of previous askLocation, computed}`. The server shows seekers the previous ask point (it is theirs already) and rejects asks outside the tolerance.
    Lock: gating.

35. **`x_curse_non_dominant_hand` — Curse of the Non-Dominant Hand**
    Effect: for S30/M45/L60 min seekers may not use their dominant hand for any game-related task.
    Cost: `discard_any{1}`. End: `timed_restriction`. Lock: none.

36. **`x_curse_oracle` — Curse of the Oracle**
    Effect: seekers flip a coin and call it in the air; correct → again; wrong → wait S1/M3/L5 min; can't ask until three correct in a row.
    Cost: `discard_any{2}`. Clear: `subgame: oracle` (in-app coin optional; streak counter; cooldown). Lock: gating.

37. **`x_curse_shark` — Curse of the Shark**
    Effect: for S30/M45/L60 min seekers may not stop walking for any reason.
    Cost: `discard_kind{powerup, 1}` (powerup list §5.3). End: `timed_restriction`. Lock: none.

38. **`x_curse_runner` — Curse of the Runner**
    Effect: for S30/M45/L60 min seekers may only run (no double-support phase) or be still (both feet down ≥5 s).
    Cost: `discard_time_minutes{S4/M6/L10}`. End: `timed_restriction`. Lock: none.

39. **`x_curse_bargain_hunter` — Curse of the Bargain Hunter**
    Effect: hider sends a photo of a real-world, clearly marked discount; seekers must find an item with an equal or greater percentage discount in a physical store before asking.
    Cost: `physical{photo, record: percent}`. Clear: `gate[questions]`. Lock: gating.

40. **`x_curse_trickster` — Curse of the Trickster**
    Effect: hider may lie, or send a false photo, for one of the next three questions; lying is optional.
    Cost: `discard_kind{curse, 1}`.
    End: `lie_allowance{3}`. The window covers the next three questions asked; the hider may override **one** computed answer, or send a false photo, without seekers being told. The override is logged and revealed at run end. Full semantics in §4.8. Like all curses, cast publicly.
    Lock: none.

41. **`x_curse_untethered_spirit` — Curse of the Untethered Spirit**
    Effect: hider may move freely within the hiding zone during this run's end game.
    Cost: `tracker_reversed` — from cast until run end the hider's live location is shared with the seekers; seekers' locations are hidden from the hider (Default, Q-RULE-21). Computed answers and conditions still use seeker fixes server-side; only the hider's *view* loses them.
    End: `endgame_free_movement` (hiding spot is no longer fixed; "found" uses live position).
    Lock: none.

42. **`x_curse_strider` — Curse of the Strider**
    Effect: hider walks/runs any total distance over 30 min; seekers must each travel that distance on foot, together, before asking.
    Cost: `physical{gps_track, record: distance, timer PT30M}`. The distance is **computed** from the hider anchor's on-foot track during the timer (on-foot per the transit classifier; GPS-noise smoothing in 02/05). The hider cannot raise it. If the track has gaps longer than `FIX_MAX_AGE`, the missing part is asserted and flagged.
    Clear: `gate[questions]`; each seeker's on-foot distance since the cast is computed from their tracks. The gate clears automatically when every human seeker reaches the target, or by a seeker claim plus hider confirmation when tracks are incomplete.
    Lock: gating.

43. **`x_curse_strongman` — Curse of the Strongman**
    Effect: one hider does as many push-ups as possible in 15 min (any declared standard); seekers must collectively do that many of the same standard before asking.
    Cost: `physical{video optional, record: count + standard, timer 15}`. Clear: `gate[questions]`. Lock: gating.

44. **`x_curse_empty_mind` — Curse of the Empty Mind**
    Effect: search the deck and choose any three cards to add to your hand. Played immediately when chosen — never enters the hand.
    Cost: `no_more_draws` (for the rest of the run the hider cannot draw: question rewards, draw powerups, Gilded, Sniper all draw nothing).
    End: `deck_modifier{search_pick, 3}` — obligation `empty_mind_pick`; hider sees the draw pile (not discard pile) and picks 3; must complete before the next question is asked, otherwise the unpicked remainder is forfeited (Default, Q-RULE-22). Draw pile reshuffled afterwards (Default). Hand limit applies afterwards.
    Lock: none. Play rule: `immediately_on_keep` (only when chosen in a draw-keep, or arriving via a draw-and-keep effect).

45. **`x_curse_pomologist` — Curse of the Pomologist**
    Effect: hider sends a fruit photo + its Wikipedia page; seekers must find the same type (specificity = Wikipedia page title) before asking.
    Cost: `physical{photo + link}`. Clear: `gate[questions]`. Lock: gating.

46. **`x_curse_divine_blessing` — Curse of the Divine Blessing**
    Effect: rest of run, keep all cards drawn; hand limit still applies.
    Cost: `discard_kind{curse, 3}`. End: `reward_modifier{keep_all}`. Lock: none.

47. **`x_curse_chasm` — Curse of the Chasm**
    Effect: next three questions, seekers roll a die; 1–4 → question automatically randomized.
    Cost: `discard_def{randomize, 1}`. End: `auto_randomize_dice{3, [1..4]}` (§4.6 pool; no effect if pool empty). Lock: none.

48. **`x_curse_clone` — Curse of the Clone**
    Effect: hider notes a stranger's sleeves (long past elbow / short), pants/skirt (past knee / short), glasses, hat, bag; seekers must find a stranger with the same five attributes before asking.
    Cost: `physical{record: attributes}` (no photo of strangers required — privacy). Clear: `gate[questions]`. Lock: gating.

49. **`x_curse_featherless_flight` — Curse of Featherless Flight**
    Effect: hider builds a paper airplane (paper only), practices, one official throw (may throw from a height); seekers must build, throw and retrieve an airplane at least as far horizontally before asking.
    Cost: `physical{record: distance}`. Clear: `gate[questions]`. Lock: gating.

50. **`x_curse_anonymous_benefactor` — Curse of the Anonymous Benefactor**
    Effect: seekers place one dollar/euro/pound (local equivalent) in a public place and confirm a stranger took it, without talking to strangers about it, before asking.
    Cost: `physical{record: none}` — hider does the same. Clear: `gate[questions]`. Lock: gating. Removal advice: money.

51. **`x_curse_prophet` — Curse of the Prophet**
    Effect: rearrange the top ten cards of the deck in any order.
    Cost: `discard_any{2}`. End: `deck_modifier{reorder_top, 10}` (fewer if the pile is smaller). Instant; hider sees the 10 cards. Lock: none.

52. **`x_curse_open_mind` — Curse of the Open Mind**
    Effect: no hand size limit. Cost: `discard_hand`. End: `hand_limit{unlimited}`. Lock: none.

53. **`x_curse_seventh_seal` — Curse of the Seventh Seal**
    Effect: current hiding time, excluding bonuses, is doubled; remaining time is not doubled.
    Cost: `none` (none printed; Q-CAT-4). End: `score{double_current_hiding_time}` → `BonusAward{seventh_seal, amount = hiderClock at cast}` (a `Duration`). Lock: none.

54. **`x_curse_sniper` — Curse of the Sniper**
    Effect: hider sends a photo they took of the seekers (all seekers visible); seekers have 60 s from delivery to photograph the hider and end the run. If they fail, hider draws and keeps five cards and has no maximum hand size.
    Cost: `physical{photo}`.
    End: `subgame: sniper` — 60 s window; seekers upload photo → hider confirms → run ends (`endReason: sniped`, clock stops at photo time); timeout or rejected → `draw{5, keep all}` + `hand_limit{unlimited}`.
    Lock: none.

55. **`x_curse_okaihau_express` — Curse of the Okaihau Express**
    Effect: seekers record and send a video singing the full memorized lyrics of _Okaihau Express_ (Peter Cape) without support before asking; hider must prove any mistake. Lyrics ship as content (`rules.okaihau_lyrics`) and are shown to both sides in the curse card (licensing ignored, V2-12). The seekers' recording screen hides them (honor).
    Cost: `discard_kind{time_bonus, 3}`. Clear: `gate[questions]` (video). Lock: gating.

56. **`x_curse_data_leak` — Curse of the Data Leak**
    Effect: rest of run, seekers declare route (start, end, line) and destination each time they board transit and may not disembark elsewhere unless forced (must notify immediately).
    Cost: `discard_time_minutes{S4/M6/L10}`.
    End: `persistent_restriction` — app provides a structured "Route declaration" rich message the seekers must send on boarding (reminder triggered by the transit classifier detecting boarding).
    Lock: none.

57. **`x_curse_prosperous_home` — Curse of the Prosperous Home**
    Effect: expand hiding zone radius by 50%.
    Cost: `discard_time_minutes{S10/M15/L20}`. End: `zone_radius{1.5}` (multiplies with Tiny Home: factors compose multiplicatively). Lock: none.

58. **`x_curse_queue` — Curse of the Queue**
    Effect: seekers can't ask until they've waited in line ≥5 min (different lines allowed, never the same line twice, no letting people cut, line ≥2 people on entry; done when nobody is in front).
    Cost: `condition{hider currently in line, asserted}`. Clear: `gate[questions]` with dwell 5 min. Lock: gating.

59. **`x_curse_zipped_lip` — Curse of the Zipped Lip**
    Effect: for S10/M20/L30 min seekers communicate with each other only via gestures and closed-mouth non-word sounds (no speech/writing to each other).
    Cost: `discard_kind{powerup, 1}`. End: `timed_restriction`. App: seeker team chat composer is disabled for the duration (soft-block with override). Lock: none.

60. **`x_curse_passenger_princess` — Curse of the Passenger Princess**
    Effect: hider selects one seeker as passenger princess for S30/M45/L60 min (only one even with >2 seekers): may not carry belongings, research, hold maps or discuss the game; may help clear curses if instructed.
    Cost: `discard_any{2}`. `minSeekers: 2` (unplayable with one seeker, [X1/02]).
    End: `role_assignment` (hider picks membership; app disables that member's game UI except curse tasks). Lock: none.

61. **`x_curse_pong_champion` — Curse of the Pong Champion**
    Effect: hider throws a die into a container (≤6 in | 15 cm diameter) from a chosen distance, three attempts; seekers must land one from the same horizontal distance before asking, waiting S1/M3/L5 min between attempts. Die must come to rest in the cup; no practice or outside help.
    Cost: `physical{record: distance, canFail}` — failing all three: card stays in hand (Default).
    Clear: `subgame: pong` (attempt cooldown). Lock: gating.

62. **`x_curse_long_shot` — Curse of the Long Shot**
    Effect: seekers have 5 min to guess the hider's transit station; correct → hider must say so; incorrect → frozen S18/M27/L45 min.
    Cost: `condition{all seekers within S2/M5/L50 mi | S3/M8/L80 km of hider, computed}`.
    End: `subgame: long_shot` — guess is a station from the map list; server compares with the zone station automatically (hider sees the result first and confirms). Correct → station revealed to seekers (D6 exception, add to list). Wrong/no guess → `freeze`: no transit (disembark at next opportunity and wait at that station), no progress clearing other curses, no questions (Default, by analogy with Move's "frozen"); may walk for non-game reasons but resume from freeze point.
    Lock: gating during freeze only.

63. **`x_curse_planespotter` — Curse of the Planespotter**
    Effect: seekers must photograph an airplane and send it before asking.
    Cost: `condition{every seeker within 10 mi | 15 km of a poi.commercial_airport feature, computed}`. `mapDependencies`: `poi.commercial_airport`. Clear: `gate[questions]`. Lock: gating.

64. **`x_curse_post_office` — Curse of the Post Office**
    Effect: seekers must successfully mail a letter containing their next question to the hider's home address before asking (may then also ask normally).
    Cost: `condition{every seeker within 0.5 mi | 1 km of a poi.post_office feature, computed}` + `condition{that post office open for the next hour, asserted}` (computed if the map carries curated opening hours) + `share_home_address`. `mapDependencies`: `poi.post_office`.
    End: `next_question_constraint{1, letter mailed (photo evidence)}`.
    Lock: gating. **privacyFlag:** the address is entered by the hider at cast time, shown only to the seeker side for this run, never stored on the card/profile, purged from projections after the run (kept only as an encrypted audit blob or not at all — 05_tech_stack). Recommend removing from deck unless all players know each other (deck builder warning).

65. **`x_curse_landline` — Curse of the Landline**
    Effect: for two hours seekers may only use their phone for game purposes while charging from a wall outlet.
    Cost: `condition{all seekers ≥ S2/M5/L50 mi | S4/M8/L80 km from hider, computed}`. End: `timed_restriction{PT2H}`. Note: affects use of this app itself — UI shows a banner, doesn't block. Lock: none.

66. **`x_curse_grass_toucher` — Curse of the Grass-Toucher**
    Effect: next question must be asked ≥250 ft | 75 m from any named street (no trespassing).
    Cost: `condition{hider anchor ≥250 ft | 75 m from any streets.named feature, computed}` (the card's "named street (on Google Maps)" becomes the referee map's named streets, V2-1). End: `next_question_constraint{1, askFix ≥ 250 ft | 75 m from any named street, computed}`. Lock: gating.

67. **`x_curse_freewheeler` — Curse of the Freewheeler**
    Effect: next three questions must be asked while on a moving form of transit.
    Cost: `condition{all seekers ≥ S2/M5/L50 mi | S4/M8/L80 km from hider, computed}`. End: `next_question_constraint{3, asker on moving transit, classifier}`. Lock: gating (until 3 asked). Conflicts with Urban Explorer → see E-27.

68. **`x_curse_seabird` — Curse of the Seabird**
    Effect: seekers must photograph a bird within 10 ft | 3 m of a body of water (natural or man-made, visible on map). If none after S30/M45/L60 min, automatically cleared.
    Cost: `condition{seekers off-transit (disembarked and vehicle departed), classifier}` + `condition{every seeker within 0.5 mi | 1 km of a natural water.* feature, computed}`.
    End: `gate[questions]` (Default — the card omits "before asking another question", Q-RULE-23) + `auto_clear_after{S30/M45/L60}`. Lock: gating.

69. **`x_curse_curious_explorer` — Curse of the Curious Explorer**
    Effect: seekers spend ≥S10/M20/L30 min in a museum (lobby/outside if fee; may wait outside if closed on arrival) before asking.
    Cost: `condition{seekers off-transit, classifier}` + `condition{every seeker within 0.5 mi | 1 km of a poi.museum feature, computed}` + `condition{open ≥ PT1H more, asserted}` (computed if curated opening hours exist). "Museum" = the referee map's museum layer ([X1/02] "categorized as a museum by the mapping app"). Clear: `gate[questions]` with dwell. Lock: gating.

70. **`x_curse_quill` — Curse of the Quill**
    Effect: before asking, seekers spell the name of the category they intend to use (MATCHING, MEASURING, RADAR, THERMOMETER, PHOTO, TENTACLES) via photos of handwritten letters found in the world, made by others, not machine-printed, no letter reused.
    Cost: `condition{every seeker ≥500 ft | 150 m from any transit.stations feature, computed}`.
    End: `next_question_constraint{1, category = spelled category}` — server enforces the next question's category matches.
    Lock: gating.

71. **`x_curse_blind_wanderer` — Curse of the Blind Wanderer**
    Effect: next question asked at least S1/M3/L10 mi | S2/M5/L15 km from where the seekers are now.
    Cost: `condition{all seekers ≥ S2/M6/L20 mi | S4/M12/L30 km from hider, computed}`.
    End: `next_question_constraint{1, askFix ≥ d from cast-time reference (centroid of seeker fixes at cast), computed}`. Lock: gating.

72. **`x_curse_plagued_word` — Curse of the Plagued Word**
    Effect: for S1/M1/L2 h, each question asked creates a S¼/M1/L5 mi | S0.5/M2/L8 km radius zone where questions can't be asked until the curse expires.
    Cost: `condition{all seekers ≥ S1/M3/L25 mi | S2/M6/L40 km from hider, computed}`.
    End: `question_area_ban` — zones (public, centered on askFix) validated server-side at ask. Lock: none.

73. **`x_curse_hide_and_seek_ception` — Curse of the Hide-and-Seek-ception**
    Effect: all seekers but one close their eyes; the remaining one goes ≥1,000 ft | 300 m away, out of direct sight; the others must find them without information (the hiding seeker may only signal "in position") before asking.
    Cost: `condition{seekers off-transit, classifier}` + `condition{every seeker ≥1,000 ft | 300 m from any transit.stations feature, computed}`. `minSeekers: 2` (Default). Clear: `gate[questions]`. Lock: gating.

74. **`x_curse_shrewd_critic` — Curse of the Shrewd Critic**
    Effect: without internet, seekers must find and visit (inside or immediately outside) a place with ≥4.3-star average on Google Maps before asking; wrong guess → wait S2/M5/L10 min; no guesses while on transit; unpinned/unreviewed place → immediate new guess.
    Cost: `condition{seekers off-transit, classifier}` + `condition{within 500 ft | 150 m of a ≥4.3-star place, asserted}`. The referee map holds no ratings, and the card text inherently refers to Google Maps ratings, so the rating stays human and asserted. Removal advice `google_dependent` (Q-RULE-29).
    Clear: `gate[questions]` with attempt cooldown. Lock: gating.

### 5.6 Deck composition and per-room customization

- `DeckConfig` (room): list of `{ defId, count }` plus `customCards[]`. Default
  = base 100 (+ expansion 80 when enabled and unlocked).
- **Ratio guidance** ([04/08]): target ≈50% time bonus / 25% powerup / 25%
  curse. The deck builder shows a live ratio bar. Base alone is 55/21/24.
  Base + full expansion is 67 TB (37%) / 39 powerup+neutral (22%) / 74 curses
  (41%) — curse-heavy; the builder suggests presets: "Base", "Base + expansion
  balanced" (all expansion powerups/bonuses + a curated 24-curse subset (PLAN R13: keep 12 base curses, not 0), removing
  an equal number of base curses), "Everything".
- **Removal advisories** shown per curse, from rules and app knowledge: no
  bridges → Bridge Troll; limited Street View → Unguided Tourist; no buying /
  ethics → Egg Partner, Impressionable Consumer, Anonymous Benefactor, Bargain
  Hunter (buying not required, flagged lightly); privacy → Post Office; single
  seeker → Passenger Princess, Mind Meld, Hide-and-Seek-ception; no airports in
  map → Planespotter; car mode → curses requiring transit (U-Turn, Express
  Route, Freewheeler, Data Leak adapt to "moving car", [06/02]); Google-only
  conditions → Shrewd Critic (`google_dependent`, Q-RULE-29). Advice texts are
  content (`card.<id>.removalAdvice.<adviceId>`).
- **Map-driven removal (V2-1).** The referee map is authoritative, so the deck
  builder reads it. A curse whose `mapDependencies` layer is empty or not
  available on the pinned map version can never have its condition met
  (Planespotter without `poi.commercial_airport`, Post Office without
  `poi.post_office`, Curious Explorer without `poi.museum`). It is
  **unchecked by default**, with the reason shown. Bridge Troll is unchecked
  by default when the map has no bridges ([04/07]: "should be removed"). The
  host can re-include any of them. Changing the room's pinned map version
  re-runs the check.
- **Custom cards** (blank cards, [04/08]): `CustomCardDef` with name, text
  (user-authored strings stored with the room, not in content files: they are
  user content, not app strings), kind, S/M/L values, and a cost/effect
  picked from a constrained subset
  (`discard_any`, `discard_kind`, `physical`, `condition{asserted}`, `none`;
  effects `gate`, `timed_restriction`, `next_question_constraint`,
  time-bonus value). Custom curses default to `lock: 'gating'` if they gate.
- Deck config is frozen into the game at start; mid-game changes only by
  correction with all-sides approval.
- Reshuffle: each run builds a fresh shuffled `DeckInstance` from the config
  ([01/10]). When the draw pile is empty and a draw is required, the discard
  pile (minus `removedFromRun`) is shuffled into a new draw pile (Default; the
  rules are silent, Q-RULE-15). If both are empty, the draw yields fewer cards.

---

## 6. Hand management

### 6.1 Hand limit

```
limit = 6
      + Σ (+1 per Draw 1 Expand 1 played this run)
      + Σ (+2 per Draw 2 Expand 2 played this run)
limit = 'unlimited' if Open Mind cast OR Sniper failed this run
```

Expansions last for the rest of the run ([04/06]); everything resets at the
next run (fresh deck, empty hand).

### 6.2 Over-limit rule

"If, at any point, the hider has exceeded their hand limit, they must
immediately play or discard cards until they only have [limit] remaining"
([01/08], [04/04]).

- Whenever `cards.length > limit` after any event, the server raises
  `reduce_hand{excess}`. While open, the server accepts only: discard, play a
  playable card (powerup/curse, subject to its own rules), answer/veto a pending
  question, and chat. It rejects starting new draw offers in a multi-step reward
  (the next step waits until the hand is legal).
- A card kept from a draw offer enters the hand first, then the obligation is
  checked — i.e. the hider may keep a great card and discard an older one.
- Playing a Discard X Draw Y card while over the limit is allowed only if the
  net result reduces the excess or the hider then discards (the obligation
  simply persists).
- Timeout: none (it's the hider's own loss), but seekers aren't blocked by it.

### 6.3 Draw-keep mechanics

1. Server pops `draw` cards from the top of the draw pile into a `DrawOffer`
   visible only to the hider (reshuffling discard if needed, §5.6).
2. Hider selects `keep` cards (or all, with Divine Blessing / "draw and keep"
   effects). Unkept cards go to the discard pile.
3. If a kept card is **Empty Mind**, it is not added to the hand; it is cast
   immediately (§5.5 #44). If the curse lock prevents casting a curse at that
   moment, Empty Mind cannot be chosen (UI disables it; Default, E-24).
4. Multi-step rewards (repeat ×N, Soothsayer ×3) create offers sequentially;
   the next offer opens only after the previous is resolved and the hand is
   legal.
5. Draw offers do **not** block the seekers' next question; they persist
   until resolved. (Empty Mind's pick and Soothsayer predictions are the only
   hider actions with a "before next question" deadline.)

### 6.4 Modifiers on rewards (evaluation order for one question)

```
if run.noMoreDraws                       → 0 offers   (Empty Mind cost)
if question.answeredLate / vetoed        → 0 offers
if question.rewardForfeited              → 0 offers   (Gilded / Impressionable Consumer cost)
steps   = question.repetition                         (§4.5)
if Soothsayer prediction exists for this question:
    steps *= (hit ? 3 : 0)
draw    = category.draw + (chalice charge available ? 1 : 0)   (consume one charge if steps > 0)
keep    = divineBlessing ? draw : category.keep
→ `steps` sequential offers of (draw, keep)
```

Gilded trigger reward: one `draw{3, keep all}` offer (not affected by Chalice or
Soothsayer). Sniper fail: one `draw{5, keep all}`.

### 6.5 Specific cards

| Card | Hand effect |
|---|---|
| Overflowing Chalice | +1 draw (not keep) on the next three question rewards |
| Divine Blessing | Keep everything drawn for rest of run; limit still applies → likely overflow discards |
| Open Mind | Limit unlimited; cost discards the current hand (Discard Me can pay instead) |
| Empty Mind | +3 chosen cards from the draw pile; no further draws for the rest of the run |
| Soothsayer | Per question: optional secret prediction → ×3 sequential rewards or nothing |
| Sniper (fail) | Draw & keep 5, unlimited limit |
| Draw 1 / Draw 2 Expand | Draw-and-keep + limit increase |
| Discard X Draw Y | Requires X *other* cards (Nothing allowed); discard first, then draw-and-keep Y |
| Move | Discards entire hand (all cards incl. time bonuses) |
| Drained Brain / Open Mind | "Discard your hand": all other cards in hand |
| Unanswered in time | That question yields no cards |

---

## 7. Scoring

### 7.1 Run score formula (exact order)

All quantities are `Temporal.Duration` (exact time, §0.5). Inputs at run end
(found / sniped / hard-out with `score_as_found`):

1. **H** = `hiderClock(T_end)` (§3.1). It counts from `seekingStartedAt`;
   the hiding period is never included (V2-3).
2. **S** = Σ Seventh Seal awards, each = `hiderClock` at the moment it was
   cast (a Duplicate copying Seventh Seal adds another, valued at its own cast
   moment).
3. **Base B = H + S.** ("Hiding time excluding bonuses", doubled by Seventh
   Seal, is still hiding time — Default, Q-RULE-24.)
4. **Hand bonuses** (cards in hand at `T_end`):
   - Fixed time bonus cards: Σ size value (`card.value[size]`).
   - Percentage cards: each `scale(B, p / 100)` (excludes all other bonuses;
     they don't stack on each other, [X1/01]).
   - Each remaining **Duplicate** copies one time-bonus card in hand (fixed or
     percentage). Default assignment: the server picks the highest-value
     bonus for each Duplicate independently (two Duplicates may copy the same
     card); the hider may override during settlement. Duplicates cannot copy
     each other. No time bonus in hand → Duplicate worth `PT0S`.
   - `handBonus = scale(fixed + pct + duplicateCopies, tinyMult)`, where
     `tinyMult = 1 + 0.5 × (number of Tiny Home effects cast this run)`
     (Default additive if duplicated, Q-RULE-25).
5. **Awards A** = Σ `BonusAward.amount` with status `awarded`, excluding Seventh
   Seal (already in S): time traps (value frozen at trigger), curse penalties
   (Egg, Lemon, Water Weight, souvenir, Endless Tumble hit). Not multiplied by
   Tiny Home (they are not cards in hand).
6. **Total = B + handBonus + A**, built with `Duration.add`, balanced to
   `largestUnit: 'hour'`, wire `PT4H41M30S`; displayed as h:mm:ss.

```ts
const B = H.add(S);
const pct = pctCards.map(c => scale(B, c.percent / 100)).reduce(sum, PT0S);
const handBonus = scale(fixed.add(pct).add(duplicateCopies), tinyMult);
const total = B.add(handBonus).add(A).round({ largestUnit: 'hour', smallestUnit: 'second', roundingMode: 'trunc' });
// ranking: Temporal.Duration.compare(a.total, b.total)
```

Example (M game): H = `PT2H10M` (counted from seeking start), Seventh Seal
cast at hider clock `PT1H` → B = `PT3H10M`. Hand: 6, 9, 10% card, Duplicate.
Fixed `PT15M`; 10% × B = `PT19M`; Duplicate copies the 10% (`PT19M`,
highest) → `PT53M`; Tiny Home ×1.5 → `PT1H19M30S`. Time trap `PT12M`.
Total = `PT3H10M` + `PT1H19M30S` + `PT12M` = **`PT4H41M30S`**.

```ts
interface RunScore {
  hiderClock: Duration;            // H
  seventhSeal: Duration;           // S
  base: Duration;                  // B
  handFixed: Duration;
  handPct: Duration;
  duplicate: Duration;
  duplicateAssignments: { duplicateCardId: Id<'Card'>; copiesCardId: Id<'Card'> }[];
  tinyMultiplier: number;          // a factor, not a time
  handBonus: Duration;
  awards: Duration;
  total: Duration;
  computedAt: Instant;
  finalizedAt: Instant | null;     // after the settlement dispute window (PT5M) closes
}
```

### 7.2 Settlement step

Before `RunScored`, the server runs prompts (both sides see them):

- Open watches (prompt texts are content keys `game.settlement.watch.<failure>`):
  egg intact, lemons attached, liquid kept, souvenir present. Seekers answer;
  a "no" (or a hider-asserted earlier failure) → award.
- Duplicate assignment (hider may override default).
- Any open curse clear claims are closed (curses end at run end).
- `PT5M` dispute window; then score finalized. Corrections remain possible
  later via §8.3 (re-scoring emits `RunScored` again with a new version).

### 7.3 Winner determination

- Team score = **max** total over that team's runs (not cumulative, [01/02],
  D2). Live standings show each team's best run so far and the current run's
  public part (H + S + public awards; hand bonuses hidden from seekers).
- Ties (to the second): tie-break by the team's second-best run (if rotations
  > 1), then shared win (Default, Q-RULE-16). UI displays seconds when the
  top-two difference is < 1 min.
- Hard-out: §3.8. A run that never reached seeking scores `PT0S` and counts as "did not hide" (E-37).

---

## 8. Validation matrix, corrections and disputes

### 8.1 Validation levels

Revision 2 replaces revision 1's "hint + assert" level. Because the referee
map is authoritative (V2-1), a check is either computed and enforced, or it is
a physical or human fact.

- **V (validated):** checked against game state (hand, phase, counters,
  timers). The server rejects the intent if the check fails.
- **C (computed):** the server evaluates the condition on the referee map with
  fresh location fixes (§8.6) and **enforces** the result. The inputs and
  the numbers stay with the party allowed to see them (§9). **C→A:** if a
  required fix is missing or stale at receipt, the check falls back to
  asserted by the intent's actor, with a flag that every party to the
  intent can see ("asserted: seeker location unavailable"). The hider's
  *own* location is never allowed to fall back for cast-time conditions
  about the hider (Tiny Home): the hider can just turn location on. For
  answers, the fallback is the asserted answer of §4.7.
- **K (classifier):** a computed but probabilistic judgement over location
  tracks and referee-map transit data. It covers on/off transit, moving
  transit, the route pattern being ridden, the next stopping station, a
  visit to or pass through a station, and distance travelled on foot. The
  server's result applies by default. The **side whose fact it is** may
  override it (seekers for their own transit state, the hider for their
  own on-foot track), and the override is flagged and visible to the other
  side. 02_maps and 05_tech_stack own the classifier implementation; this
  model owns where it is used.
- **A (asserted):** a player's word, optionally with evidence. Used for
  physical facts the app cannot observe: photos' content, dice thrown in
  reality, rock towers, "hider is in a queue", "spotted within 5 ft",
  restaurant countries, opening hours when the map has none, Google ratings
  (Shrewd Critic).

Seeker-visible flags never contain hider-derived numbers. A flag says *that*
something was asserted, never *what the computation would have needed*.

### 8.2 Intent matrix

**Offline** column (§8.6): **Q** = may be queued offline and applied on
receipt (commutative, no deadline). **R** = may be queued; judged entirely
at server receipt time against the state at that moment, and the client must
show "not delivered" prominently. **O** = online only: the client does not
queue it. It needs a server round-trip (RNG reveal, a fresh computed
condition, or an immediate shared-state change), and the UI asks for a
connection.

| Intent | Actor | Checks | Level | Offline |
|---|---|---|---|---|
| StartGame | host | §1.2 preconditions, unlocks | V | O |
| Pause | any player | game active | V (effective at receipt) | R |
| ApproveResume | players | paused; approver back at paused position (asserted; resume-position distance shown to the approver only) | V + A | R |
| ForceResume | host | paused; `confirmed: true` (explicit confirmation step) | V | O |
| ConfirmGameDayStart | any player | resting; first confirmation per team counts | V | R |
| HostStartGameDay | host | resting; `confirmed: true` | V | O |
| StartHidingPeriod (early) | hider team | run in Planning | V | R |
| DeclareStation | hider | official hiding station of the referee map; during hiding period or Move window; ≠ original station on Move; anchor-fix distance to station warned (warn at 150 m, audit-flag at 300 m; PLAN R14) | V + C(warn) | R |
| DeclareEndGame (manual) | hider | run Seeking.Roaming, not in Move window; allowed any time (early declaration); automatic detection otherwise (§2.4) | V | R |
| CorrectHidingSpot | hider | once per run, right after end-game start; target publicly accessible and within 30 m of the original pin and inside the zone (PLAN R14) | V + A | R |
| ClaimFound | either side | run Seeking; "within 5 ft and spotted" asserted; proximity of fresh fixes shown to the hider team only | V(state) + A | R |
| ConfirmFound / Dispute | other side | claim open | V | R |
| StartThermometer | seeker | category available in size; one open per side; not banned | V | R |
| AskQuestion | seeker | no pending/overdue question; not in Move window or freeze; size availability; question enabled on the referee map (§4.1); not banned (Drained Brain) / not Gilded-removed; category not Spotty-disabled; no open gating curse; next-question constraints: Quill category **V**; Ransom Note photo attached **V**; Blind Wanderer distance, Rewind position, Plagued Word zones, Grass-Toucher distance from named streets **C** (all seeker-side geometry); Freewheeler and Urban Explorer transit state **K**; Bridge Troll "under a bridge" **A**; Transit Line precondition **K** + route pattern input; thermometer distance **C**; ask fix fresh, else manual pin flagged **C→A**; repetition cost shown | V/C/K/A | R |
| SendAnswer (computed) | hider team | question Pending/Overdue; `answerFix` from the anchor, captured after ask, plausible; server recomputes on the referee map; the value must equal the computation | V + C | R (fix captured at tap; deadline by receipt, §8.6) |
| SendAnswer (Trickster override) | hider team | question in a Trickster window; that allowance's lie unused; answer kind valid | V | R |
| SendAnswer (asserted, location unavailable) | hider team | no fresh anchor fix on client **and** server at receipt; answer kind valid | V + C→A | R |
| SendAnswer (photo / cannot answer) | hider team | photo question; media attached (EXIF stripped) or `cannot_answer` reason | V; content A | R (commit-then-upload, 05 §3.4: the answer counts at receipt of the intent carrying the photo's `sha256` commitment; the resumable upload must then deliver a file with that hash. If it hasn't by run end, the answer is "photo lost" and resolved by correction, §8.5) |
| RefreshComputation | hider team | question pending | V | O (offline: the client computes locally) |
| PlayVeto / PlayRandomize | hider | card in hand; question Pending and received before deadline; randomize pool non-empty (§4.6) | V | R (Randomize result needs the server RNG) |
| ResolveDrawOffer | hider | selection size = keep; cards from offer | V | R |
| Discard | hider | card in hand | V | R |
| PlayDiscardXDrawY / PlayDrawExpand | hider | X other cards selected; noMoreDraws false | V | O (RNG draw) |
| PlayDuplicate | hider | target card in hand, playable (not time bonus mid-run, not Nothing/Discard Me, not Duplicate); then target's own validation | V | O |
| PlayMove | hider | not end game; seeking; no active Move | V | O |
| PlaceTimeTrap | hider | station is an official hiding station of the referee map | V | R |
| TriggerTimeTrap | classifier or either side | trap placed, untriggered; a seeker track visited or passed through the station along a referee-map line | K (claim by either side = override, flagged) | Q |
| StartCurseCost | hider | card in hand; for Ransom/Cairn: curse lock free | V | R |
| CastCurse | hider | card in hand; curse lock (§5.4); notInEndGame against `endGameStartedAt`; minSeekers; discard costs (counts, kinds, whole-card durations ≥ X, Nothing excluded, Discard Me eligibility); hider-in-new-radius **C** (Tiny Home); distance-to-hider and distance-to-feature conditions **C** (C→A when a *seeker* fix is stale); off-transit **K**; physical conditions **A**; dice costs (server roll or recorded physical roll); evidence attachments present | V/C/K/A | O (conditions are evaluated against fresh positions at receipt) |
| SubmitCurseAttempt / ClaimClear | seeker | curse active; cooldowns elapsed; not frozen (Long Shot); computed clears (Strider distance) evaluated automatically | V; success A or C | Q (evidence) / R (cooldown-sensitive attempts) |
| ConfirmClear / DisputeClear | hider | claim open | V | R |
| ReportWatchFailure | either side | watch active | A | Q |
| HangmanGuess / Reply | seekers / hider | subgame rules (letters, 7 misses, `PT30S` reply judged at receipt) | V | R |
| LongShotGuess | seeker | received within `PT5M`; station of the referee map | V; correctness computed (station ids compared) | R |
| SniperPhoto | seeker | received within `PT60S` | V; validity A (hider confirms) | R |
| SoothsayerPredict | hider | Soothsayer active; received before next ask | V | R |
| GildedChoose | hider | at cast; valid catalog id | V | O (part of cast) |
| DrainedBrainChoose | hider | 3 ids, distinct categories, not the pending question | V | O (part of cast) |
| ProphetReorder | hider | permutation of top-10 | V | O |
| EmptyMindPick | hider | 3 cards from draw pile; before next ask | V | O |
| SpottyMemoryMapping | seekers | before first roll; faces → categories (S: 6 rerolls) | V | R |
| PostMessage / React | any | channel permission (§9); media EXIF stripped | V | Q |
| LocationBatch | any device | samples with `capturedAt`; used for tracks always, for computations only if fresh at use (§8.6) | V | Q |

### 8.3 Undo, correction and audit trail

- **Self-undo window:** the actor can undo their own last intent within `PT30S`
  if no other event has depended on it (e.g. a discard before any draw; a
  mistyped answer before the seekers have *opened* it is still visible to them
  — undo of a sent answer always becomes a correction instead). Draws and dice
  are never undoable (information has been revealed).
- **Corrections** (`Correction` entity): any player proposes "replace events
  [a, b] with [c]" via guided UIs (fix answer, revert curse clear, adjust clock
  by a `Duration`, e.g. to credit a pause that was delivered late (§3.7), restore a
  discarded card, re-award/revoke bonus, change station). A computed answer
  can be corrected only for a demonstrably wrong input fix (§4.7); "the map
  is wrong" is never grounds during a game (V2-1).
  Approval policy by type: hider-team-owned facts (answers, hand) → hider team
  plus one seeker; seeker-owned facts (clear claims, found claim) → seeker side
  plus hider; clock/score adjustments → both sides; host may break deadlocks
  after `PT5M` (logged). Applied corrections re-fold projections; all clients
  receive a "state corrected" notice describing the change.
- **Card information leaks** from a corrected draw (hider already saw cards)
  are accepted; restored cards go back to their prior location; the draw
  pile's top is not restored to the pre-draw order (it is re-shuffled), to
  avoid the hider knowing upcoming cards.
- **Audit log:** every event, superseded events, computations vs sent
  answers (incl. Trickster overrides and asserted fallbacks with their
  post-hoc checks), condition evaluations, RNG results, approvals, offline
  delivery delays — viewable by all players after the run (hider-private
  items unlock at `RunRevealed`).

### 8.4 RNG auditability

Per game, the server commits `sha256(seed)` at `GameStarted`; all shuffles,
server dice and random picks derive from `HMAC(seed, purpose || counter)`. The
seed is revealed at `GameEnded`, letting anyone verify the hiding order,
shuffles and rolls. Corrections that re-shuffle use a new counter value.

### 8.5 Disputes

`DisputeOpened` on any question, curse cost, curse clear, found claim, or
award. A dispute: pauses nothing by default (an option lets the opener request
a game pause), pins the relevant evidence in a dispute thread in the feed, and
ends in either withdrawal or a correction (§8.3). The app never adjudicates
physical facts (D5). Computed facts are settled by the referee map. A
dispute about one can only challenge its *inputs* (a fix), not the map.

### 8.6 Offline, queued and late intents (V2-5)

Connectivity loss (trains, tunnels, mountains) is normal play, so the rules
engine defines exactly how late intents behave. 05_tech_stack owns the
transport (outbox, retry, resumable uploads). 03 owns the UX.

**Envelope.** Every intent carries:

```ts
interface IntentEnvelope<T> {
  intentId: string;            // UUIDv7 generated on the device; the idempotency key
  membershipId: Id<'Membership'>;
  deviceId: string;
  clientCreatedAt: Instant;    // device time, skew-corrected (§0.5); informational only
  basedOnSeq: number;          // last event seq this client had applied when the intent was created
  payload: T;                  // may include pinned fixes (askFix, answerFix) with their own capturedAt
}
```

**Idempotency.** The server stores `intentId → outcome` for the life of the
game. A retry with the same `intentId` returns the original outcome (the
events, or the rejection) and never applies the intent twice. A
different `intentId` with an identical payload is a new intent. That is how
a player deliberately asks the same question again. Two hider-team members
answering the same question concurrently: the first one received wins; the
second is rejected with `error.already_answered`. The rejection is shown
as information, not as an error.

**Judging time.** The server evaluates every intent **at receipt** (R9):
against the state after all previously received events, with deadlines,
windows and cooldowns measured at receipt time. `clientCreatedAt` is never
used to decide an outcome. It is shown in the audit trail ("sent offline at
14:02, delivered 14:09"). Consequences:

- An answer tapped before the deadline but received after it is
  `AnsweredLate`: no cards, and the hider clock was paused from the
  deadline until receipt. This is the R9 rule. The UI's job is to make
  "not yet delivered" impossible to miss (03).
- A Veto or Randomize received after the deadline is rejected
  (`error.response_window_closed`); the card stays in hand.
- A Hangman reply received after `PT30S`, a Sniper photo after `PT60S`, or a
  Long Shot guess after `PT5M`: the window had already closed at the server,
  and its timeout consequence (cleared, draw 5, freeze) already applied.
- Any game intent received while paused or resting is rejected
  (`error.game_paused`), except those listed in §2.8.
- `basedOnSeq` lets the server explain a rejection. If the relevant state
  changed after the client's `basedOnSeq` (e.g. a gating curse was cast
  while the seeker was in a tunnel), the rejection carries the newer event
  so the client can show *why*. Intents are never silently re-targeted.

**Which intents may be queued.** These are the Offline column of §8.2:

| Class | Meaning | Examples | Optimistic UI |
|---|---|---|---|
| **Q** queue & apply | Commutative, no deadline, can't be invalidated by other players | chat, reactions, media, location batches, watch-failure reports, curse-attempt evidence, time-trap claims | yes; shown "sending…" |
| **R** queue, judged at receipt | Valid to send offline, but the outcome depends on receipt time and state | ask, answer, veto, declare station, end-game declaration, discard, resolve draw offer, pause, approvals, game-day confirmation | **no** state change until acknowledged; the client shows a pending card with an "undelivered — deadline at risk" banner when a deadline is involved |
| **O** online only | Needs the server's RNG, a fresh computed condition, or a shared-state change that must be confirmed before anyone acts on it | cast curse, play Move, draw powerups, Duplicate, Prophet, Empty Mind, host force-resume, host start day, start game | disabled offline with an explanation |

Queued **R** intents keep their order per device. If an earlier queued
intent is rejected, the later ones are still evaluated on their own merits.
The client may cancel any queued intent before delivery.

**Location staleness and computed checks.** A fix is *fresh* for a use if
`use instant − fix.capturedAt ≤ FIX_MAX_AGE` (`PT60S`) and its accuracy is
≤ `FIX_MAX_ACCURACY` (50 m) (constants owned by 02 §4.2.1), where
the use instant is the instant the rule cares about:

| Use | Use instant | If no fresh fix |
|---|---|---|
| Computed answer (hider side) | the Send tap (`answerFix` is captured then; freshness is judged on device time, skew-corrected) | asserted fallback, flagged (§4.7) |
| Ask location (seeker side) | the Ask tap | manual pin, flagged seeker-asserted |
| Thermometer pins | each pin tap | manual pin, flagged |
| Curse cost conditions about seekers' positions | server receipt of the cast | C→A for that seeker's part, flagged to both sides |
| Curse cost conditions about the hider's own position | server receipt of the cast | cast rejected (`error.hider_location_required`) |
| Next-question constraints (Blind Wanderer, Rewind, Grass-Toucher, Plagued Word) | the Ask tap (askFix) | the ask is accepted with a manual pin, and the constraint is checked against the pin (flagged) |
| End-game detection | each seeker fix as received | no automatic detection; the hider may declare (§2.4) |
| Classifier (transit state, visits) | the track around the use instant | the override path of K, flagged |

Fixes from a device that comes back online are ingested with their
`capturedAt`. They complete tracks (Strider, time-trap pass-through,
post-run path), but they never re-evaluate a decision already made at
receipt. A late seeker track that shows a time-trap pass-through still
triggers the trap; the trap's value is frozen at the moment of
pass-through, because the trigger is a fact about that moment. It does not
retroactively unblock or block an earlier intent.

**Hider computing offline.** The hider client holds the referee map's offline
pack (02_maps, V2-5) and the shared `@jetlag/rules` code. It can therefore
preview and pre-compute an answer with no connection. The queued SendAnswer
carries the `answerFix` and the client's value; the server recomputes on
receipt (§4.7). Seekers' clients can compute their own `seekerSideFacts`
offline the same way. Those facts are public and derived only from seeker
inputs.

**Server outage.** This is different from player offline: an outage extends
the affected deadlines by the outage length; it does not pause the game
(R9). That is the one case where receipt time is adjusted, because the
failure is on the server's side.


---

## 9. Visibility matrix

Roles: **HT** hider team; **SS** seeker side; **SpS** spectator (seeker view);
**SpO** spectator (omniscient, only with all teams' consent and never also a
player); **Post** after `RunRevealed` (end of run) — visible to everyone in the
room.

| State | HT | SS | SpS | SpO | Post | Notes |
|---|---|---|---|---|---|---|
| Hider live location | ✓ | ✗ (✓ when tracker reversed) | ✗ (same as SS) | ✓ | path ✓ if `revealHiderPathAfterRun` (rest/pause excluded) | D6; never in push text, never derivable from computations or flags |
| Hider station / zone center | ✓ | ✗ (except Move original station, Long Shot correct guess) | ✗ | ✓ | ✓ | |
| Zone radius factor | ✓ | ✓ | ✓ | ✓ | ✓ | Tiny/Prosperous Home are public curses |
| Hiding spot | ✓ | ✗ | ✗ | ✓ | ✓ | |
| End game started (computed or declared) | ✓ | ✗ (✓ if setting) | ✗ | ✓ | ✓ | Implied publicly by Rewind cast; `EndGameDetected` inputs are hider-only |
| Seeker live locations | ✓ (✗ when tracker reversed) | ✓ | ✓ | ✓ | ✓ | Rules require seeker trackers |
| Ask locations / thermometer pins | ✓ | ✓ | ✓ | ✓ | ✓ | Seekers send these to hider anyway |
| Questions & sent answers (incl. photos) | ✓ | ✓ | ✓ | ✓ | ✓ | |
| `seekerSideFacts` (seekers' nearest feature, their distance, tentacle candidates) | ✓ | ✓ | ✓ | ✓ | ✓ | Derived from seeker inputs only |
| Computed answer **before it is sent** (preview, `AnswerComputation`) | ✓ | ✗ | ✗ | ✓ | ✓ | Seekers learn the value only when the hider sends it |
| Computation inputs and trace (hider fix, answer fix, hider's nearest feature, distances, `borderline`) | ✓ | ✗ | ✗ | ✓ | ✓ | Hider-location-derived (D6) |
| Public provenance badge (computed / asserted: location unavailable / human; Trickster window) | ✓ | ✓ | ✓ | ✓ | ✓ | An override's public provenance is `computed`; in a Trickster window seekers see the uniform "Trickster active — may be false" marker on every answer instead (§4.8) |
| True provenance (Trickster override, computed value behind it) | ✓ | ✗ | ✗ | ✓ | ✓ | Revealed at `RunRevealed` |
| Asserted-fallback post-hoc check | ✗ (server) | ✗ | ✗ | ✓ | ✓ | Audit only |
| Curse cost condition outcomes (met / asserted) | ✓ | ✓ | ✓ | ✓ | ✓ | The outcome only; it is already implied by the card |
| Curse cost condition inputs (distances, features, fixes) | ✓ | ✗ | ✗ | ✓ | ✓ | |
| Classifier results about seekers (on transit, route, next station) | ✓ (✗ when tracker reversed) | ✓ | ✓ | ✓ | ✓ | Seeker-derived; the hider sees them because they see seeker tracks |
| Classifier results about the hider (on-foot track, Strider distance) | ✓ | result only (Strider target) | same | ✓ | ✓ | |
| Hand contents | ✓ | ✗ | ✗ | ✓ | ✓ | |
| Hand count | ✓ | setting (default ✗) | same | ✓ | ✓ | |
| Draw offers / discarded cards | ✓ | ✗ | ✗ | ✓ | ✓ | |
| Deck order | ✗ (top-10 during Prophet; draw pile during Empty Mind) | ✗ | ✗ | ✗ | seed reveal at game end | Server only |
| Discard pile contents | ✓ | public plays only | same | ✓ | ✓ | |
| Silent powerups (Discard/Draw, Expand, Duplicate copying silent card) | ✓ | ✗ | ✗ | ✓ | ✓ | [04/06] only inform when it affects seekers |
| Veto / Randomize / Move / Time Trap plays | ✓ | ✓ | ✓ | ✓ | ✓ | |
| Curses cast (text, params, cost evidence) | ✓ | ✓ | ✓ | ✓ | ✓ | All curses announced ([X1/02] Trickster note) |
| Curse in casting (cost in progress) | ✓ | ✗ | ✗ | ✓ | ✓ | |
| Gilded Inquiry secret question | ✓ | ✗ until triggered | ✗ | ✓ | ✓ | |
| Soothsayer predictions & results | ✓ | ✗ | ✗ | ✓ | ✓ | |
| Drained Brain banned questions | ✓ | ✓ | ✓ | ✓ | ✓ | Seekers must know |
| Spotty Memory disabled category | ✓ | ✓ | ✓ | ✓ | ✓ | |
| Hangman word | ✓ | ✗ (revealed letters only) | ✗ | ✓ | ✓ | |
| Time trap stations & values | ✓ | ✓ | ✓ | ✓ | ✓ | [xdeck] "inform the seekers of its location" |
| Hider clock (H) | ✓ | ✓ | ✓ | ✓ | ✓ | |
| Bonus awards | ✓ | ✓ | ✓ | ✓ | ✓ | |
| Projected score incl. hand | ✓ | ✗ | ✗ | ✓ | ✓ | |
| Post Office home address | ✓ | ✓ (that run) | ✗ | ✗ | ✗ (purged) | Privacy |
| Resume positions | own only | own only | ✗ | ✗ | ✗ | Private |
| Team chat | own team | own side's teams | ✗ | ✓ read-only | ✓ | |
| Game feed chat | ✓ | ✓ | ✓ read-only | ✓ | ✓ | |

Exceptions summary (D6, extended): Move reveals the original station;
Untethered Spirit reverses the tracker; Long Shot correct guess reveals the
station; Time Trap stations are public; end of run reveals all; Rewind implies
end game. During pause/rest no live location is sent to anyone.

Side channels to guard:

- **Push text:** comes from content templates (`push.*`, V2-6) whose
  arguments are restricted to public facts (answer values, curse names). It
  never contains computed previews, distances, station names, provenance
  internals or secret choices. Hider-team pushes are delivered only to hider
  devices.
- **Timing:** a computation runs for every question as soon as it is asked,
  whether or not the hider opens it. Answer latency therefore says nothing
  about the computation. Seekers see no "hider is reviewing" indicator.
- **Flags:** `borderline` is never public. "Asserted: location unavailable"
  is public. It reveals only that the hider's device had no fresh fix,
  which is acceptable and needed for trust.
- **Media:** EXIF/GPS is stripped from all uploads. Incidental location content
  in photo answers is accepted, because that is the game.
- **Errors and validation messages:** rejection codes are content keys with
  parameters (V2-6). A seeker intent can only be rejected for seeker-side
  geometry (Plagued Word zones, Blind Wanderer, Rewind, Grass-Toucher) or
  game state, never for a hider-derived value. Hider-derived conditions
  (curse costs) are evaluated only on hider intents, and their failure
  reasons go only to the hider team.
- **End-game detection** runs on seeker fixes but produces hider-only events.
  Seekers get no change in behaviour, prompts or rate limits from it.
- **Map tiles / offline packs:** all clients download the same referee-map
  pack (02_maps). Hider-specific requests (zone details, computation
  traces) go over the hider's own authenticated stream only.

---

## 10. Edge cases

| # | Situation | Resolution |
|---|---|---|
| E-1 | Hiding period ends while the hider is between stations / hasn't declared | Seeking (and the hider clock) start on time; `declare_station` obligation; the app suggests the referee-map station nearest the anchor fix ("wherever you are is your zone", [04/02]); seekers can't ask until declared (max `PT5M`, then seekers may ask anyway and computed answers use the anchor's current location). Distance thresholds: warn at 150 m, audit-flag at 300 m (PLAN R14). |
| E-2 | Question pending when a curse is cast | Allowed; the pending question must still be answered normally; a gating curse blocks the *next* question. |
| E-3 | Move played while a question is pending | Allowed; deadline frozen for the window; hider may answer any time. The computed answer uses the anchor fix at the Send tap, wherever the hider is in transit. Overdue logic resumes after the window. |
| E-4 | Pause during hiding period | Hiding period countdown frozen; everyone returns to paused position. |
| E-5 | Game day ends mid-question | Deadline frozen; resumes with remaining time on next day. |
| E-6 | Hider caught with Duplicate in hand | Duplicate copies the best time bonus in hand (§7.1); worth 0 if none. |
| E-7 | Spotty Memory in a small game | Six-sided die over 5 categories: 6 → reroll (server loops). |
| E-8 | Spotty Memory disables the category of a pending/randomized question | Disablement is checked only at ask time; a Randomize/Chasm replacement stays in the same category regardless. |
| E-9 | Urban Explorer cast with question pending that was asked on transit | Must still be answered ([04/07]). |
| E-10 | Curse of the Rewind location | Server keeps `askLocation` for every question; the next ask fix must be within max(25 m, fix accuracy) of the previous one (computed, enforced). With no fresh fix the seekers drop a manual pin, flagged. |
| E-11 | Randomize turns a thermometer into a longer one | Returns to ThermometerOpen with same start pin; seekers continue; answered when distance met. Shorter → answered immediately. |
| E-12 | Veto played after deadline | Rejected (response window over); hider must answer late (no cards). |
| E-13 | Drained Brain cast between question and answer | Hand discarded, reward then drawn; pending question can't be banned. |
| E-14 | Discard Me used for Drained Brain / Open Mind | Allowed: pays the whole "discard your hand" cost; the rest of the hand is kept. |
| E-15 | Nothing card and "discard 2 cards" cost | Nothing can't count toward it; if the hider has only Nothing cards + 1 other, the curse isn't castable. |
| E-16 | Discard time-bonus minutes with only big cards | Must discard whole cards; overpay allowed; percentage cards not eligible. |
| E-17 | Hider team of >1 | One `isLocationAnchor` member's fix is "the hider's location" for every computed answer, cost condition, end-game spot and the Untethered tracker (R4); any member may answer; "You" photo: any/all; Strongman: one hider. The anchor is initially the member who confirmed the station; any hider-team member can switch it later (logged `LocationAnchorChanged`). |
| E-18 | Seekers split up | Ask location = asking device. "All seekers ≥ X from hider" and "seekers within X of feature" conditions are computed per human seeker and must hold for every one (the egg rides with its carrier and has no fix). A seeker with a missing or stale fix → their part becomes asserted by the hider, flagged to both sides (C→A). End-game detection triggers on any one seeker (§2.4). |
| E-19 | Passenger Princess / Mind Meld / Hide-and-Seek-ception with one seeker | Unplayable (minSeekers 2 humans; egg doesn't count). |
| E-20 | Egg Partner then Lemon / Water Weight | Egg needs its own lemon / its own 2 L (it "counts as a seeker"). |
| E-21 | Empty Mind drawn while Chalice active / multi-step reward in progress | Empty Mind cast immediately; remaining steps of the reward draw nothing (no-draw cost begins immediately after the pick). |
| E-22 | Empty Mind via Discard 1 Draw 2 | Both cards are drawn together, so the other card is kept. Empty Mind is cast immediately (3 picks). "Cannot draw" applies from the moment Empty Mind resolves onward (Default). |
| E-23 | Soothsayer with repeated question | Triple of an ×2 reward = 6 sequential draw-keeps. |
| E-24 | Empty Mind chosen while curse lock is held (strict) | Can't be chosen; goes to discard with the other unkept cards. |
| E-25 | Gilded secret question is asked via Randomize/Chasm replacement | Triggers (auto-veto + draw 3). |
| E-26 | Gilded + Impressionable Consumer both cast before next question | Both "next question is free" costs apply to the same next question (Default, Q-RULE-26). |
| E-27 | Freewheeler + Urban Explorer active | Contradictory (must ask on moving transit vs. never on transit): the next three questions are impossible; Default: hider cannot cast the second of these if the first is active (server conflict check); if it happens via correction, Freewheeler is auto-cleared. |
| E-28 | Tiny Home then Prosperous Home | Radius factor 0.5 × 1.5 = 0.75. Tiny Home cast requires hider within the *current* radius × 0.5. |
| E-29 | Move after Tiny Home | New zone keeps the current radius factor (effects are run-scoped). |
| E-30 | Time trap on the hider's own station / seekers pass it during Move freeze | Allowed (bluff); seekers are frozen during Move so can't trigger then. A trap triggered by a seeker passing on a train counts ([X1/01] "passing through"). |
| E-31 | Long Shot freeze while on a train | Seekers disembark at next opportunity and wait there; freeze timer runs from cast-time wrong guess (not from disembarking — Default). |
| E-32 | Sniper success | Run ends immediately with `sniped`; scoring as found. Clock stops at seekers' photo time. |
| E-33 | Hider found while a draw offer is open | Default: the hider may still resolve open offers during settlement, because those cards were earned before being found. No other card play is allowed. |
| E-34 | Hand over limit at the moment of being found | Overflow must be resolved first (highest-value cards kept by default suggestion) — score uses a legal hand. |
| E-35 | Duplicate as a copy of Move / curse | Pays the copied card's own cost; Move copy discards whole hand (incl. original Move). |
| E-36 | Overdue question, then hider plays Move | Hider clock already paused; Move window starts; deadline frozen; answer still yields no cards. |
| E-37 | Hard-out during planning or hiding period | Hiding time never started (V2-3), and the hand is empty, so the run would score `PT0S`. It is recorded as "did not hide" under either policy (§3.8); the team's earlier runs, if any, still count. |
| E-38 | Pause requested during Sniper's 60 s | Freezes remaining seconds (safety first); abuse visible in audit. |
| E-39 | Seekers ask while the hider is in Planning/hiding period | Rejected. |
| E-40 | Long Shot guess when hider has Moved | Compares with current station; original station already public. |
| E-41 | Curse with "cannot be played during end game" cast just as seekers enter the zone | The end game is server-detected (§2.4). A cast received after `EndGameStarted` is rejected. If detection is not possible (stale seeker fixes) and the hider hasn't declared, the cast is allowed and flagged; a dispute may follow. |
| E-42 | Seeker-side member loses connectivity | Their last fix ages; conditions about their position fall back to asserted once stale (C→A, flagged); end-game detection ignores them; their queued intents are judged at receipt (§8.6), with original client timestamps shown in the audit only. |
| E-43 | Deck runs out | Reshuffle discard (minus removed) into draw pile; if still short, offer contains fewer cards. |
| E-44 | Untethered Spirit cast before end game | Tracker reversed immediately (cost), free movement only applies once end game starts. |
| E-45 | Seventh Seal duplicated later | Second award = hider clock at that later cast (doubling "current" time again, excluding bonuses). |
| E-46 | Hider moves between reviewing and tapping Send | The client recomputes with the fix captured at the tap. If the value changed, it shows the new answer and asks again. The server recomputes on receipt with that same fix, so the sent answer always matches the location at the time of answering ([03/05]). |
| E-47 | Hider's location is off or stale when answering | Asserted fallback (§4.7): the hider picks the answer; public badge "asserted: location unavailable"; post-hoc check on the next fresh fix, logged for post-run. Rejected if the server holds a fresh anchor fix. |
| E-48 | Hider answers offline before the deadline; the answer arrives after it | `AnsweredLate` (R9): no cards; hider clock paused from the deadline to receipt. The computed value still uses the fix captured at the tap. |
| E-49 | Two hider-team members tap Send at once | Idempotency and first-received wins; the second gets `error.already_answered` (§8.6). |
| E-50 | Referee map is wrong about reality (museum closed, new park opened) | The map wins for the whole game (V2-1). Players may note it in chat; the map author fixes it in a new map version for future games. Not grounds for a correction. |
| E-51 | Trickster active and the computed answer is `null` / `not_within_reach` | The hider may override it with any valid answer kind of the category, including a named feature. Seekers see it with the same uniform "Trickster active — may be false" marker as every other answer in the window (§4.8). |
| E-52 | Trickster lie used, then the question is corrected later | The correction replaces the sent answer. The lie allowance stays consumed (the lie happened), and the audit keeps both. |
| E-53 | Randomize hits `radar.choose` (setting on) | Seekers enter a distance; the replacement's deadline starts when they submit it (§4.6). |
| E-54 | Randomize pool for a radar that was itself `radar.choose` | Pool = the unasked fixed radars; `radar.choose` is the original and is excluded. |
| E-55 | Host force-resumes while some players aren't back | Allowed after the explicit confirmation step; the feed records who had not confirmed (V2-13). |
| E-56 | A team has no member online at day start | That team can't confirm, so the day starts only when the host starts it (V2-13). |
| E-57 | Scheduled day start falls in a DST gap | `ZonedDateTime` resolves with `disambiguation: 'compatible'` (e.g. 02:30 → 03:30); the lobby shows the resolved offset (§0.5). |
| E-58 | Pause intent queued offline | Takes effect at receipt (R9). Lost time between the tap and receipt can be credited with a clock-adjustment correction approved by both sides (§3.7, §8.3). |
| E-59 | Seekers' late track shows they passed a time-trap station while offline | Trap triggers on ingestion, valued at the pass-through moment's hider clock (§8.6). |
| E-60 | A map-based question's layer is not available on the referee map | Question disabled for the game (composer shows why); never in a Randomize pool (§4.1). |

---

## Open questions

Resolved since revision 1 (kept here for traceability, not open):
Q-RULE-1 (hiding period is not hiding time, V2-3), Q-RULE-2 (clock stops at
found claim), Q-RULE-5 (end-game announcement: setting, default off, R1),
Q-PROD-1 (locked users can't create maps/rooms, R2), Q-PROD-4 (auto-answer:
superseded by computed answers, V2-1), old Q-CAT-5 (lyrics licensing,
ignored per V2-12). Pause-resume, game-day start and deadline reminders are
settled by V2-13.

Rule interpretations (all have defaults implemented as room settings or
documented behaviour; confirm with the product owner):

- **Q-RULE-3** Which curses count as "preventing questions or transit" for the
  lock — especially Jammed Door, Express Route, U-Turn, next-question
  constraints. Default per §5.4, per-room override.
- **Q-RULE-4** Curse lock strictness: no curses at all vs. no second gating
  curse while one gates. Default strict.
- **Q-RULE-6** Is radar "Choose" one question (repeats cost ×N) regardless of
  distance? Default yes.
- **Q-RULE-7** A Gilded-vetoed question is "removed for the rest of the
  round", but a normal veto allows re-asking at ×N. Default: follow each text
  literally.
- **Q-RULE-8** Randomized replacement deadline resets. Default yes.
- **Q-RULE-9** Pending question deadline during a Move window: frozen.
- **Q-RULE-10** Measuring ties → "closer". (Rare now that answers are computed;
  mostly both-inside-an-area cases.)
- **Q-RULE-11** May other questions be asked while a thermometer is being
  travelled? Default yes.
- **Q-RULE-12** Long Shot: no guess in 5 min = wrong; frozen includes no
  questions.
- **Q-RULE-13** Chalice "next three questions" counts only questions that
  produce draws; one charge per question even when repeated.
- **Q-RULE-14** Time-trap growth on the hider clock; initial value `PT0S`.
- **Q-RULE-15** Empty draw pile → reshuffle discard pile.
- **Q-RULE-16** Ties and teams that never hid due to hard-out.
- **Q-RULE-17** "Discard a power-up": does Move count? Time Trap? Default Move
  yes, Time Trap/Discard Me/Nothing no.
- **Q-RULE-18** Can Nothing be discarded via Discard X Draw Y? Default yes.
- **Q-RULE-19** Does the egg count toward minimum-seeker preconditions? Default
  no. Mind Meld / Hide-and-Seek-ception with one seeker: unplayable.
- **Q-RULE-20** Endless Tumble hit bonus: once or per hit? Default per hit.
- **Q-RULE-21** "Tracker reversed": are seekers' locations hidden from the
  hider afterwards? Default yes (swap).
- **Q-RULE-22** Empty Mind pick not finished before the next question →
  forfeit remainder.
- **Q-RULE-23** Seabird blocks questions (text omits it). Default yes.
- **Q-RULE-24** Percentage bonuses use H + Seventh Seal as base.
- **Q-RULE-25** Multiple Tiny Home (via Duplicate): additive +50% each.
- **Q-RULE-26** Two "next question is free" costs stack on the same question.
- **Q-RULE-27** Penalty watches (Egg/Lemon/Water Weight) award once, then end.
- **Q-RULE-28** *(new)* Automatic end-game start: does **any** seeker inside
  the zone and off transit start it (default), or must all seekers be? Is a
  `PT30S` debounce right? Should the hider get a short grace period to reach
  their chosen spot? Default: no grace period ("wherever you are standing",
  [04/03]).
- **Q-RULE-29** *(new)* Cards that depend on Google products by text: Shrewd
  Critic (Google star ratings) and Unguided Tourist (Street View image), plus
  Grass-Toucher ("named street (on Google Maps)"). Default: Grass-Toucher uses
  the referee map's named streets (computed). The other two stay
  human/asserted, and Shrewd Critic gets removal advice `google_dependent`.
  Should Shrewd Critic be default-removed?
- **Q-RULE-30** *(new)* Borderline GPS fixes: is the answer computed from the
  sent fix binding even when its accuracy circle crosses the threshold
  (default yes; the hider may refresh first)? Or should borderline cases be
  resolved in the hider's favour or the seekers'?
- **Q-RULE-31** *(new)* Trickster "next three questions": count asks
  (including vetoed/auto-vetoed; a randomized pair counts once, default) or
  only answered questions?
- **Q-RULE-32** *(new)* Station-name-length matching: compare the hider's
  **zone station** (default) or the station nearest the hider at answer time?
  The seekers' side uses their nearest official hiding station.
- **Q-RULE-33** *(resolved — PLAN R14: warn 150 m, audit-flag 300 m; one hiding-spot correction of up to 30 m)* Station-distance thresholds: how far may
  the anchor be from the declared station at the end of the hiding period
  before the app flags it or suggests another station (working default
  150 m)? And how may the hiding spot be corrected after automatic end-game
  detection (once, and how far)?
- ~~**Q-RULE-34**~~ *(resolved)* Fix usability uses one pair of constants
  for answers and cost conditions: `FIX_MAX_AGE = PT60S`,
  `FIX_MAX_ACCURACY = 50 m` (02 §4.2.1 is canonical). The former
  `locationStaleAfter` room setting is removed.

Catalog data to verify against printed materials:

- **Q-CAT-1** Metric value for "½ mile of streets traced" (not in transcription).
- **Q-CAT-2** Expansion time bonus S20/M36/L60 (M36 looks irregular).
- **Q-CAT-3** Curse counts (assumed 1 each) and any card text differences in
  the investigation book vs. rulebook.
- **Q-CAT-4** Seventh Seal has no printed casting cost.

Product:

- **Q-PROD-2** Omniscient spectators: allow at all? Default: only with consent
  of every team.
- **Q-PROD-3** Post Office: keep in default deck, or default-removed for
  privacy (it requires the hider's home address)? Recommend default-removed.
  This is still relevant: it is a privacy question, not a licensing one.
- **Q-PROD-5** *(new)* Map-driven default removal (§5.6): should curses whose
  map layer is empty be removed automatically (default: unchecked, host can
  re-add), or only flagged?

## Dependencies on other sections

- **02_maps (owns the geometry of computing answers):**
  - Every layer named in §4.4 and §5.5 with stable layer ids and feature
    ids: official hiding stations (with icon/anchor points and curated
    display names), `transit.stations`, `transit.rail_stations`, route
    patterns with stop sequences (Transit Line, U-Turn, Data Leak, time-trap
    pass-through; Transitous evaluation per V2-10), `transit.lines.metro`,
    `transit.high_speed_lines`, `admin.l1`–`l4` and their borders,
    `border.international`, `coastline`, `water.*` (named and natural flags),
    `natural.mountain`, `natural.landmass` with the "enclosed by" relation,
    every `poi.*` category including `poi.post_office`, `streets.named`
    street entities (name-change and intersection rules), `dem`, the optional
    `world.countries` reference layer, and bridges for advisories.
  - A per-layer availability declaration (curated / curated-empty / not
    available) on each published map version (§4.1).
  - Category definitions shown to players ("what counts as a museum on this
    map"), with text keys in content.
  - The implementations of `d(p, f)`, `nearest`, `region`, tentacle
    candidate sets and DEM sampling, shared by server and clients via
    `@jetlag/rules`/`@jetlag/geo`, so offline previews equal server results
    (§4.7, §8.6).
  - The transit/on-foot classifier jointly with 05 (§8.1).
  - Seeker-side elimination from public data only, including "soft"
    rendering of Trickster-window answers (§4.8).
  - Offline map packs of the referee map (V2-5), the map centroid time zone
    (§0.5), and zone rendering with `radiusFactor`.
- **03_app_layout_and_flows:** screens for every intent in §8.2; the hider's
  answer review screen (computed value, explanation, Send, Trickster
  override, asserted fallback, borderline refresh); public provenance and
  Trickster-window badges; obligations (§1.5) with blocking/non-blocking UI;
  settlement prompts (§7.2); correction and dispute flows; pause/resume with
  host force-resume confirmation and game-day start with per-team
  confirmations (V2-13); deadline reminders T−2 min/T−30 s/T+0/every 2 min;
  "not yet delivered" states for R-class intents (§8.6); disabled-question
  reasons; deck builder with ratio bar, removal advisories and map-driven
  removal; curse cards with gate/timer/cooldown/watch/subgame states.
- **04_design_system:** components for question card (all answer kinds and
  provenance badges), answer-review panel, curse card (states in §2.6),
  draw-offer picker, hand view with overflow, timers for three clocks (each
  labelled with its clock, R8), sync/delivery state indicator, dice/coin
  roller, hangman board, ratio bar, size pill, unit display driven by the
  room setting only (V2-2).
- **05_tech_stack:** Temporal polyfill and the ISO 8601/RFC 9557 codecs for
  API, events and storage (§0.5); clock-skew estimation; event store with
  per-viewer projections and visibility scopes (§2.1, §9); server-side
  scheduler working from Temporal instants; seeded RNG with commit/reveal
  (§8.4); location time-series store, freshness and pinning; intent envelope,
  idempotency store and offline outbox (§8.6); i18n content pipeline for
  `content/<locale>/*.json` with per-key review status and the CI checks of
  §0.6; EXIF stripping; push templates from content that never contain secret
  data; encrypted/ephemeral handling of the Post Office address; unlock
  challenge import (bank supplied by the product owner, V2-8).
- **Brief assumptions:** D1–D12 as amended by revision 2 (V2-1…V2-15)
  followed. D7's room setting is removed per V2-3; D9 is superseded by V2-1.
  Objections recorded: none blocking.
