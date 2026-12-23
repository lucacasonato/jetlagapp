# Planning brief (shared by all plan authors)

This file is the shared context for everyone writing a section of the JetLag app
plan. Read it in full before writing anything. Where it states a **decision**,
follow it; if you strongly disagree, follow it anyway and record your objection
under "Open questions" in your own section.

## 0. Required reading

You must read **every** file under `rules/` before writing, not skim:

- `rules/01_quickstart/*` through `rules/07_expansion_pack_1/*` (all files, in order)
- `rules/deck.md` (base hider deck: card list, counts, curse texts with S/M/L values)
- `rules/expansion_deck.md` (expansion hider deck)
- the diagrams in `rules/images/*.png` (radar, thermometer, matching, measuring, tentacle, coastline)

The rule *clarifications* in `rules/04_hiding/07_curses.md` and
`rules/07_expansion_pack_1/02_curses.md` change how the card texts in the deck
files work. Read both together.

## 1. Product requirements (verbatim from the product owner)

> The JetLag app should facilitate users playing the "Jet Lag: The Game" card
> game (Hide and Seek) in the real world. It is important to fully understand
> the rules before we implement the app.
>
> The app should facilitate by doing the following:
> - keeping track of which player's turn it is
> - keeping track of each player's current score (max hiding time incl time bonuses)
> - enabling teams to exchange simple, and rich content messages
>   - simple messages can be plain text, images, videos, etc. they should support
>     emoji reactions and basic formatting
>   - rich content messages should be:
>     - playing curses against the opposing team, including relevant timers, etc.
>     - question cards, including answer timeout timers, and relevant response
>       handling (yes/no, image responses, etc)
> - tracking the status and effects of active curses
> - tracking the status of active question cards
> - viewing history of answered questions
> - providing notifications for turn changes, curse effects, and question card deadlines
> - viewing a "game map", which shows live user locations, valid hiding positions,
>   the selected hiding position, relevant map POIs, administrative divisions, etc
>   (as relevant to the game cards)
>   - must not reveal "sensitive" information about the hider to seekers, but the
>     hider should be able to see seeker location
> - managing "game day" timers, for coordinating the start, pause, and resumption
>   of games during multi day sessions
>
> "Pre-game" = creating player maps, creating game rooms with configuration, teams, etc.
> "In-game" = tracking turns, scores, curses, question cards, the game map and notifications.
>
> Fully functional on Web, iOS and Android.
> - Only native apps can do background location sharing (the primary reason they
>   exist). The web app must be usable for all other features, particularly
>   pre-game (creating maps, rooms), and should share location while open.
> - Push notifications on native (APNs, FCM) and web (Web Push API).
> - Web and native share a common design system and code base, but are "platform
>   adjusted" to feel native on each platform.
>
> Accounts: email + passkey, social login, or phone + SMS verification. Minimum
> personal info (one sign-in credential, one contact credential, a display name).
> Optional profile picture.
>
> Unlock: to access pre-game features (map creation etc.) a user must prove they
> own the physical game: the app asks for a specific page, line and word number
> from the physical game materials; the user types the word. A game can only be
> started if at least one playing player owns the game. The expansion likewise only
> works after its own unlock.
>
> Very simple to use, intuitive navigation, clear guidance. After account creation
> the user is guided through relevant processes (like unlock).
>
> Invites to a game room: unique but anonymous link via share sheets, and a QR code.
>
> Technology options under consideration:
> - UI: (a) native apps embedding a webview of a web app (e.g. Svelte) with a
>   native bridge, or (b) fully native apps via something like React Native,
>   possibly also usable on the web.
> - Backend: a singleton server handling all game logic, state, timers,
>   communication, auth is acceptable; vertically scaled. Structured data in SQLite
>   or PostgreSQL. Media in S3-compatible storage.
> - Brief backend downtime for maintenance is acceptable if clients handle it well
>   (indicators, automatic retries).
> - Structured, consistent, well-documented API. AuthN/AuthZ centrally defined
>   and enforced across all endpoints. Realtime via WebSockets or similar.
> - Backend handles unlock verification.
> - Proper logging, monitoring and tracing.
>
> **All UI elements must come from a component gallery, which is built before the
> app itself.**

## 2. Decisions already made (all authors follow these)

**D1. The app digitizes the hider deck and the investigation book.** The server
holds the shuffled deck, the hider's hand, the discard pile, hand-size limit, and
the question catalog. Draws ("draw N keep K") happen in-app. This is what makes
scoring (time bonuses in hand at round end), curse casting, and question costs
trackable. Physical dice rolls required by curses (e.g. Jammed Door, Endless
Tumble's casting cost) are done in real life; the app offers an optional in-app
die roller but a player can always record a physical result.

**D2. "Turn" means "which team is hiding this round."** A game has an ordered
list of hiding *runs*. The hiding order is randomized at game start. Default:
each team hides once ("one rotation"); the room can configure more rotations.
Score = a team's **best single run**, not cumulative.

**D3. Players are grouped into teams.** A team of one is a solo player. In each
run, exactly one team hides and all other teams seek together as one seeker
side. The two-teams-of-seekers experimental mode is **out of scope for v1**, but
the data model must not make it impossible. Cars/on-foot mode (street terminus
instead of transit station) is a v1 map option only if cheap; otherwise v2.

**D4. The server is authoritative** for all game state, all timers, card draws
(server-side RNG, auditable), and visibility. Clients render state and submit
*intents* ("ask question X", "answer yes", "play card Y", "cast curse Z with
cost paid by discarding A, B"). The server validates intents against the rules
where the rule is machine-checkable, and otherwise records them as
player-asserted (e.g. "the seekers are within 300 m of a body of water" is
asserted by the hider, optionally with an app-computed hint).

**D5. Rules the app can't check are honor-system with good UX.** Many casting
costs and curse clear conditions (photo of a car more expensive, rock tower
height, lemon still attached) are physical. The app's job is to present them
clearly, run the timers, collect the evidence (photo/video/text) in the chat,
and let the affected side mark them done. Disputes are resolved by humans; the
app supports undo/correction by the hider team (or by consensus) with an audit
trail.

**D6. Location privacy is enforced server-side.** Seekers' live locations are
always visible to the hider (the rules require seekers to run a tracker). The
hider's live location, hiding zone, station and hiding spot are **never** sent
to seeker clients, except where the rules reveal them: (a) Move powerup reveals
the *original* station, (b) Curse of the Untethered Spirit reverses the tracker
(hider location becomes visible to seekers), (c) end of run / end of game
reveals everything, (d) Time Trap stations are public, (e) a correct Curse of
the Long Shot guess confirms the hider's station to seekers. App-computed answers
(e.g. "is the hider within 1 km?") must be computed server-side and only the
answer is sent to seekers. During any pause or rest period, locations are not
broadcast. Hiders' location must also not leak through side channels (push
notification text, photo EXIF/GPS metadata in uploads — strip it, timing, etc.).

**D7. Time accounting.** _(Amended by revision 2, V2-3.)_ All timers are server-side, derived from an event log
with explicit pause intervals. Things that pause the hider's clock: global game
pause (safety), scheduled rest periods / end of game day, the Move powerup's
relocation window, and an unanswered question past its deadline (hider time
pauses until answered, and the hider earns no cards for that question). Whether
the hider's clock includes the hiding period is **not specified by the rules**;
make it a room setting (default: clock starts at the start of the hiding period)
and list it as an open question. Final run score = hiding time + time bonus
cards in hand at end (incl. Duplicate copying a bonus, Tiny Home +50%,
percentage bonuses based on time excluding other bonuses) + awarded bonuses
(curse penalties like Egg Partner/Lemon/Water Weight, Time Traps triggered) +
Seventh Seal doubling.

**D8. Game size (S/M/L) is a room setting** _(Units amended by revision 2, V2-2.)_ and drives: hiding period
(30/60/180 min), zone radius (¼ mi / 500 m for S/M, ½ mi / 1 km for L), photo
answer deadline (10/10/20 min), question availability per size (tentacles not in
small; thermometer/photo/tentacle lists grow with size), time bonus values,
curse values, move duration. Units (imperial/metric) are a room/user display
setting. The rules use paired imperial/metric values that are *not* exact
conversions (e.g. radar ¼ mi ↔ 500 m); the chosen unit system selects the
value set and the app must use that exact set, never convert.

**D9. ~~Map data is an aid, not the referee.~~** _(Superseded by revision 2, V2-1: the player map is authoritative.)_ The rules define legitimacy by
"your mapping app" (Google Maps by default: places with ≥5 reviews count). We
cannot legally store Google Places data. The app uses open data (OSM, GTFS,
admin boundaries) to *assist* — show candidate POIs, compute hints, draw
eliminated areas — but humans can always override, and the room records which
external maps app the group agreed to use. Map authors can curate data
(add/remove stations or POIs) when creating a player map.

**D10. Unlock.** _(Amended by revision 2, V2-8.)_ Unlock is per user account and per product (base game,
expansion pack 1). The challenge asks for page/line/word in the *physical*
printed materials; we will need to build a challenge bank from the printed
editions (the `rules/` markdown is a digital transcription without page/line
numbers). A game room can start only if ≥1 member has the base unlock; expansion
cards may be enabled only if ≥1 member has the expansion unlock. Locked users can
join and play in rooms; they just cannot create player maps / rooms. (Authors:
decide whether a locked user can create a room if an unlocked friend provides
the map — flag as open question if unsure.)

**D11. Component gallery first.** Every UI element in the app is a component
from a shared design-system package, each documented and demoed in a gallery
app (with all states, variants, light/dark, platform variants) before it's used
in a screen. Screens compose gallery components; no ad-hoc styling in screens.

**D12. Naming.** Use these terms consistently across all plan sections:

| Term | Meaning |
|---|---|
| Player map | A reusable, user-authored map definition: borders, exclusion zones, transit systems/stations, curated POIs, admin divisions, recommended size. |
| Room | A configured game instance: player map + size + units + teams + settings + schedule. Lobby until started. |
| Game | A started room: the sequence of runs, scores, game days. |
| Run | One team's hiding turn (hiding period → seeking → end game → found). |
| Hider team / Seeker side | The team hiding this run / all other teams. |
| Hiding period | Time the hider has to reach a station (S30/M60/L180 min). |
| Hiding zone | Circle around the hider's chosen station. |
| Hiding spot | The final fixed spot during the end game. |
| End game | Begins when seekers are inside the zone and off transit. |
| Game day | A scheduled active window; between game days is a rest period. |
| Pause | An unscheduled stop of all game clocks. |
| Question | An instance of asking a catalog question (category + parameter). |
| Card | A hider deck card instance. |
| Curse (active) | A cast curse with its effect state and clear conditions. |
| Feed | The per-game message stream that mixes chat and rich cards (questions, curses, system events). |

## 3. Plan sections and owners

All sections live in `plan/`. Write **only** your own file. Each file must be
self-contained, detailed and concrete (tables, state machines, schemas, screen
lists, mermaid diagrams welcome). End each file with an "Open questions" list and
a "Dependencies on other sections" list.

| File | Owner focus |
|---|---|
| `plan/01_game_model.md` | Rules → domain model: entities, run/game state machines, timers & pause semantics, full question catalog per size, full card catalog (base + expansion) with machine-readable effect modelling, curse effect taxonomy, validation rules, scoring, edge cases. |
| `plan/02_maps.md` | Player-map authoring, data sources & pipeline, map rendering, in-game layers per role, question visualizations & elimination shading, privacy filtering of map data, offline/low-bandwidth. |
| `plan/03_app_layout_and_flows.md` | Information architecture, navigation per platform, every screen, onboarding/unlock, room creation, invites, lobby, in-game flows for hider and seekers, feed/chat, notifications UX, multi-day, error/offline states. |
| `plan/04_design_system.md` | Visual language, tokens, platform adaptation, accessibility, the full component inventory with specs, the component gallery app, and the build order. |
| `plan/05_tech_stack.md` | Client framework choice (with explicit comparison of the two options), native shells & bridge, backend architecture, data stores, realtime protocol, API design/docs, auth, unlock verification, push, media, location pipeline, observability, deployment, testing, repo layout. |

Other sections are being written in parallel; you cannot read them. Where your
section depends on another (e.g. layout needs component names), state your
assumption explicitly so the integrator can reconcile.

## 4. Revision 2 — product owner feedback (overrides everything above)

The product owner reviewed the first full draft. These decisions are binding
and override any conflicting statement in this brief or in any section.
`../PLAN.md` holds the integrated overview and the reconciliation decisions
R1–R10 from the first pass (still valid unless contradicted here).

**V2-1. The player map is authoritative. One map, no external maps app.**
The rules defer to "your mapping app" (Google Maps). We drop that: the
published player-map version pinned by the room *is* the referee. Its curated
stations, POIs per category, admin divisions, coastline, water bodies, borders,
streets and transit lines define every question and curse condition. There is
no "which external maps app" room setting, no "≥5 Google reviews" rule, and no
instruction to cross-check in Google/Apple Maps. Consequences:
- Map curation becomes a first-class, high-quality authoring experience
  (review queues for ambiguous POIs, category definitions shown to players).
- Because the map is authoritative and the server knows the hider's location,
  **the server can compute the correct answer** to radar, thermometer,
  matching, measuring and tentacle questions (and many casting-cost
  conditions). Default: the app pre-computes the answer; the hider reviews and
  sends it. The hider can only send a different answer when a rule allows it
  (Curse of the Trickster) or when location data is missing/stale (then it is
  hider-asserted and flagged). Photo questions stay human.
- Seekers' elimination becomes exact against the same data.
- Players see the definitions in-app (e.g. "what counts as a museum on this
  map") instead of arguing about map apps.
- Only one map renderer is wanted. Avoid designs that need two different map
  stacks where possible (weigh this in the client framework comparison).

**V2-2. Units are a game setting only.** Imperial/metric is chosen per room and
every player sees the same units everywhere in that game. There is no per-user
unit override in games. (Outside games, e.g. map authoring, the user's locale
picks the default.)

**V2-3. The hiding period is NOT part of hiding time.** The hider clock starts
when the hiding period ends (seeking starts). This is fixed rule, not a
setting. Remove the `hiderClockStartsAt` setting.

**V2-4. Time handling uses Temporal.** All time values in code use the TC39
Temporal API (`Temporal.Instant`, `Temporal.Duration`,
`Temporal.ZonedDateTime`, `Temporal.PlainTime`, etc.; polyfill where the
runtime lacks it). Wire and storage formats use Temporal's structured string
formats: ISO 8601 / RFC 9557 (e.g. `2026-12-22T18:11:00Z` for instants,
`2026-12-23T09:00:00+01:00[Europe/Zurich]` for scheduled game-day times,
`PT5M` for durations). No epoch-millisecond numbers in APIs or schemas.

**V2-5. Offline and low connectivity are first-class in v1.** Offline map packs
for the whole player map are in v1. The whole app must degrade gracefully on
poor/no connectivity (trains, tunnels, mountains): local cache of game state,
outbox of intents with idempotency, optimistic UI where safe, clear sync state,
background retry, small payloads, resumable media uploads, and deterministic
reconciliation when back online. The server still judges deadlines by receipt
time (R9), so the UX must make "not yet delivered" very visible.

**V2-6. All user-visible strings live in separate message files.** No visible
string literal is embedded in app code (client, native shells, server-generated
push/email/error text). Strings live in message catalogs (one source locale,
Unicode MessageFormat 2) keyed by stable IDs, are human-reviewed before
release (review status tracked per message), and are ready for translation
later. Errors are returned by the server as codes + parameters and rendered
from the catalog. Game content (card and question texts, rule clarifications)
also lives in content files separate from code. Enforce with lint/CI.
All user-facing text must be reviewed by a human and rewritten so it doesn't
sound AI-generated. Example copy in this plan is placeholder only and must not
ship as-is (03 §12.2).

**V2-7. Auth for v1: email + passkey, and social login. No SMS in v1** (cost).
Email must be verified (one-time code or link) before the account is usable.
Keep the design open to add phone/SMS later.

**V2-8. Unlock challenges are provided by the product owner.** We build the
import format, storage, admin tooling and verification; the product owner
supplies the page/line/word bank.

**V2-9. Hosting: Railway, EU region only for now.** Use Railway services (and
Railway's volumes/buckets/other features where they fit). Re-plan the
singleton deploy story, storage, CDN, backups and observability around
Railway's actual capabilities (check the Railway docs). Brief downtime during
deploys is acceptable if clients handle it gracefully.

**V2-10. Transit data: evaluate Transitous** (transitous.org — community-run,
MOTIS-based routing over an open catalog of GTFS/GTFS-RT feeds) as the GTFS
feed catalog and/or routing source (e.g. U-Turn "next station", Transit Line
stops, Data Leak routes, Time Trap pass-through), alongside or instead of
Mobility Database/Transitland. Respect its usage policy.

**V2-11. Visual style is inspired by the real Jet Lag: The Game cards, imagery,
logos and videos.** Ignore licensing for now. Research the actual look (the
Hide and Seek home game box, cards, investigation book, the show's graphics
and title cards) and base the design language on it.

**V2-12. Ignore licensing issues for now** (card text verbatim, lyrics, art).

**V2-13. Settled product rules:**
- *Resume after pause:* the player who paused plus one member of each side
  must confirm. The host can force-resume immediately, with an explicit
  confirmation step.
- *Starting a game day:* the host can always start it; otherwise one
  confirmation per team is required.
- *Answer-deadline reminders:* T−2 min, T−30 s, T+0, then every 2 minutes.
- *Hiding spot correction / station-distance thresholds:* still open.

**V2-14. Native shell navigation:** choose what makes the most sense and feels
best for users on each platform (decided in the tech-stack section, together
with the framework comparison).

**V2-15. Framework re-evaluation.** Capacitor 9 is current. Produce a fresh,
fair breakdown of **React Native + Expo (with web)** vs **Svelte + Capacitor 9**
against the updated requirements: native feel and navigation, one map renderer
(V2-1), offline-first (V2-5), i18n (V2-6), Temporal (V2-4), passkeys + social
login, background location, push, and **ease of updating the app without
shipping a new native binary** (OTA/live updates: what can change without
store review, store policy limits, tooling such as EAS Update vs Capacitor live
update options, and how native/bridge changes are versioned). End with a
recommendation; the rest of the plan should state which parts depend on it.

**V2-16. The whole system runs locally, end to end.** Backend and all its
services, the web app on localhost, and the iOS and Android apps on
simulators/emulators, all connected to a local backend, with no dependency
on cloud services after setup. E2E tests run against this stack, locally and
in CI. See 05 §17.

**V2-17. Views and controllers are separate.** Every UI component and every
screen is a view: it renders only from props (state, `Msg` strings, flags)
and reports user actions through callback props. Views never fetch data,
call the API, the realtime client, the outbox, the bridge, timers or
`navigator`, and never read global stores. That logic lives in controllers:
plain TypeScript modules (Svelte runes classes or functions in
`@jetlag/client` or the app's controller layer) that own state, talk to the
client and bridge, and pass view-models to the view. Controllers are unit
tested without rendering. Every screen therefore has a view that renders in
Storybook from fixtures, in every state, with no running backend. Enforce
with lint (no imports of `@jetlag/client`, `@jetlag/bridge` or the API from
view modules) and with a screen story per screen (04 §7.1).
