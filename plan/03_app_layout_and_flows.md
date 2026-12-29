# 03 — App layout, screens and flows

This section defines what the user sees and does: information architecture,
navigation on each platform, every screen and sheet, onboarding and unlock,
pre-game flows (maps, rooms, invites, lobby), in-game flows for both sides,
the feed, notifications, multi-day handling, failure states, accessibility
and in-app guidance. It ends with the full list of UI components that the
screens need.

**Every screen in this document is composed only of components from the
component gallery (D11).** Screens contain layout and data binding, never
ad-hoc styling. Where a screen needs something the gallery does not have yet,
the component is added to the gallery first (see §11 for the full list this
section depends on).

### Revision 2 changes

This revision applies the product-owner decisions V2-1…V2-15 (brief §4).
Where this file and the brief disagree, the brief wins.

- **Authoritative map (V2-1).** Radar, thermometer, matching, measuring and
  tentacle answers are **computed by the server** from the room's pinned
  player-map version. The hider reviews the computed answer with an
  explanatory map visual and taps Send (§2.9.4, §5.6). The hider can send a
  different answer only under Curse of the Trickster, or when their location
  is stale or missing; that answer is hider-asserted and flagged. Photo
  questions stay manual. All "agreed external maps app" settings, Google Maps
  guidance and "≥5 reviews" text are gone. New **Map rules** screen (G37,
  §5.16) shows this map's category definitions. It opens from question cards,
  the ask flow, the answer sheet, curse cards and the Game tab. The ask flow
  shows which map features the question will use (§2.9.3).
- **Units (V2-2)** are a room setting only. No per-user unit override in game
  contexts. Profile keeps a default for map authoring only (P6).
- **Hiding period is not hiding time (V2-3).** `RunClock` starts when seeking
  starts. The room setting for this is removed, and the run summary changed to
  match (§4.2, §5.2, §5.12, §6.4).
- **Offline-first (V2-5).** §9 is rewritten. It now has a per-action offline
  matrix (optimistic / queued / blocked), very visible "not yet delivered"
  states (most of all for answers under a deadline), the Outbox (G38), offline
  map packs in the lobby, behaviour in tunnels and on trains, resumable uploads,
  stale locations, reconnect and catch-up, and deploy blips.
- **No strings in code (V2-6).** New §12 covers content and copy: message
  catalogs, key naming, how copy is reviewed, and error codes. Every
  notification in §7.2 now has a message key.
- **Auth (V2-7).** Sign-in is email + passkey (email verified by one-time code
  first) or Apple/Google. SMS and phone flows are removed (A7/A8 deleted;
  noted as future in §3.1).
- **Unlock bank (V2-8)** is supplied by the product owner. Open questions about
  it are removed, and the guided UX stays.
- **Settled rules (V2-13).** Resume after a pause needs the pauser plus one
  member of each side, or a host force-resume with explicit confirmation
  (§8.4). A game day starts when the host starts it, or with one confirmation
  per team (§8.3). Deadline reminders are T−2 min, T−30 s, T+0, then every
  2 min (N8/N9).
- **Licensing ignored (V2-12).** Licensing open questions are removed. The Rules
  tab shows full text to unlocked users; what locked users see is proposed in
  §1.1.
- **Time (V2-4).** Scheduled times are `Temporal.ZonedDateTime` in the room's
  time zone. They are shown in room time, with local time as a secondary line
  when the viewer's zone differs (§4.2, §8.6).
- **Platform navigation** is described as user-visible behaviour only (§1.2).
  05 recommends Svelte 5 + SvelteKit 3 + Capacitor 9 and specifies how each
  element is hosted (05 §1.4, 04 §3.5).

Terminology follows D12 in the brief. Additional UI terms used here:

| Term | Meaning |
|---|---|
| Game shell | The in-game navigation container (in-game tabs + active strip). Replaces the app's normal tabs while you are inside a started game. |
| Active strip | The pinned, always-visible strip under the top bar in the game shell showing the pending question and active curses with live countdowns. |
| Status sheet | The persistent, draggable bottom sheet on the in-game Map tab. Holds the role-specific "what do I do now" content. |
| Rich card | A non-text feed item rendered from a game event (question, answer, curse, powerup, system). |
| Intent | An action the client submits to the server (D4). Every intent has a visible delivery state: *queued* → *sending* → *delivered* (server receipt time shown) or *rejected* (§9.2). |
| Computed answer | The answer the server derives from the pinned player map and the hider's location (V2-1). The hider reviews and sends it; it is not a "hint". |
| Asserted answer | An answer the hider chose themselves because the rules allow it (Trickster) or location data was stale/missing. Asserted-for-location answers are flagged to everyone. While a Trickster window is active, *every* answer in it carries the same "Trickster active — may be false" marker for seekers, so the actual lie can't be identified; it is revealed at run end (01 §4.8). |
| Map rules | The per-map-version definitions of every feature category questions and curses use (G37). |
| Outbox | The list of this device's intents not yet delivered to the server (G38). |
| Primer | A screen shown immediately before an OS permission prompt, explaining why. |
| Between runs | The 10-minute planning window after a hider is found and before the next hiding period starts. |
| Room time | Wall-clock time in the room's IANA time zone (e.g. `Europe/Zurich`). All scheduled times are stored and shown in room time (V2-4). |

Version markers: **v1** = launch scope, **v1.x** = shortly after launch, nice
to have, may slip; **v2** = explicitly later.

---

## 1. Information architecture and navigation

### 1.1 Two navigation contexts

The app has exactly two navigation contexts. Keeping them separate is the
single most important simplicity decision: in a game, everything you need is
at most one tap away and nothing else competes for attention.

```mermaid
flowchart LR
  subgraph App["App context (outside a game)"]
    Games["Games (home)"]
    Maps["Maps"]
    Rules["Rules"]
    Profile["Profile"]
  end
  subgraph Room["Room context (pre-game)"]
    Lobby["Lobby"]
  end
  subgraph Shell["Game shell (in a started game)"]
    Map["Map"]
    Feed["Feed"]
    Third["Questions (seekers) / Hand (hider) / Next run (between runs)"]
    Game["Game"]
  end
  Games -->|open room| Lobby
  Lobby -->|host starts| Shell
  Games -->|open live game| Shell
  Shell -->|"‹ Games" / leave shell| Games
```

**App context — 4 top-level destinations**

| Tab | Purpose | Locked user (no base unlock) |
|---|---|---|
| **Games** (home) | Live game (prominent "Return to game" card), upcoming rooms (lobbies you are in), past games, "Create room", "Join with code / scan QR". | Sees everything; "Create room" shows lock state with "Unlock" CTA. Join works. |
| **Maps** | Your player maps, maps shared with you, create/edit map (editor is web-desktop-first). | Full-screen lock state explaining why, with "Unlock now" CTA. Shared maps can be *viewed* read-only (they reach you via a room). |
| **Rules** | Rulebook browser, question catalog, card catalog, glossary, "How to play" tour. Unlocked users see the full rule text, the full investigation book and every card text, including the curse clarifications (V2-12). | **Proposal:** the Quickstart chapter, the glossary and the "How to play" tour in full, plus a table of contents for everything else. The other chapters, the question catalog and the card catalog show titles and structure with an `EmptyState` (`variant=locked`): "Unlock with your copy of the game to read the full rulebook". **Exception:** inside a room or game, a locked member can read everything that game uses: all rule chapters, every question available in its size, and every card in its deck, including the expansion if enabled. `RulesSnippet` links in game screens therefore never hit a lock. Rationale: playing is never blocked, and unlocking still gives value outside a game. |
| **Profile** | Account, sign-in methods, unlocks, notification and location settings with live diagnostics, appearance, data saver, offline maps storage, help, legal, delete account. (No unit setting for games; units are a room setting, V2-2.) | Same; "Unlocks" row is highlighted. |

**Room context (pre-game)** — a room in lobby state is a single stacked screen
(Lobby) pushed on top of Games. It is not a tab context: it has a back button
to Games. All configuration lives in sheets/pages pushed from the Lobby.

**Game shell — 4 in-game tabs**

| Tab | Hider team | Seeker side | Between runs / game over |
|---|---|---|---|
| **Map** (default) | Own position, seekers' live positions + staleness, own zone & station & hiding spot (private), valid stations, curse-related overlays (e.g. Mediocre Travel Agent destination, Time Trap stations), status sheet with answer CTA. | Own team positions, eliminated-area shading from answered questions, question visualizations, revealed info (Move original station, Time Traps), status sheet with ask CTA. | Last hider's revealed zone/spot/path, everyone's positions, planning status sheet. |
| **Feed** | Channels: Everyone, My team (if >1 member). | Channels: Everyone, Seekers (run-scoped seeker-side chat), My team (if team ≠ whole seeker side and >1 member). | Everyone, My team. Run-scoped Seekers channel becomes read-only archive. |
| **Hand** (hider) / **Questions** (seekers) | **Hand**: cards in hand, hand limit, deck count, discard pile count, "Hider log" (private draw/discard history). | **Questions**: question catalog browser with costs/availability, history of this run with filters. | **Next run**: hiding order, who hides next, handoff checklist, planning countdown. |
| **Game** | Scoreboard, run clock, game day timer, schedule (room time + local), room settings (read-only), players & permissions health, **Map rules** (G37), offline map pack status, Outbox, pause, rules quick-reference, corrections/audit log, leave game. | Same (hider's in-hand bonuses hidden). | Same + run summaries. |

The third tab's label and icon change with role. Role change happens only at
run boundaries and is always accompanied by a full-screen transition
("You're hiding now" / "You're seeking now") so nobody is confused about which
view they are looking at. The hider view uses a distinct accent tint on the top
bar and tab bar (from the design system's role tokens) so a glance tells you
which side you are on; screenshots shared out-of-band are therefore also
recognizable.

**Leaving the shell:** the top bar has "‹ Games" (iOS) / up-arrow (Android) /
"Exit game view" (web). Leaving the shell never leaves the game; the Games tab
then shows a sticky **Return-to-game bar** above the tab bar with the run clock
and pending question indicator. Users with an active game launch directly into
the game shell.

### 1.2 Platform-adjusted navigation

The information architecture is identical on all platforms; only the
navigation chrome and gestures differ. All of these are gallery components
with platform variants (`TabBar`, `NavigationRail`, `TopBar`, `Sheet`, …).

**Behaviour, not implementation (V2-14/V2-15).** 05 recommends Svelte 5 +
SvelteKit 3 + Capacitor 9 (pending product-owner confirmation) and decides
hosting in 05 §1.4 / 04 §3.5: on iOS a native tab bar drives the web router
over one webview, while bars, stacks and sheets are web-rendered with
interactive swipe-back; on Android Material 3 chrome is web-rendered with
native predictive-back progress; alerts, menus, share and pickers are native.
The table below describes what the user **sees and feels**, and it is the
acceptance test for that implementation: the
gestures, the back behaviour, the sheet detents, the title behaviour and the
haptics must match. Implementation notes in parentheses are examples, not
requirements.

| Concern | iOS (native) | Android (native) | Web desktop (≥1024 px) | Mobile web (<768 px) / tablet web (768–1023 px) |
|---|---|---|---|---|
| Top-level nav | Bottom `TabBar` (4 items, SF-style icons, labels always shown). | Material 3 `NavigationBar` (4 items, active indicator pill). | Left `NavigationRail` (icons + labels), collapsible. | Bottom `TabBar` with neutral styling (iOS look on iOS Safari, Material look elsewhere, chosen by UA). Tablet: `NavigationRail`. |
| Titles | Large titles on top-level screens collapsing to inline on scroll; inline titles on pushed screens. | Material 3 top app bar (`TopBar`, medium on top-level screens, small on pushed). | Page header in content column; breadcrumbs for map editor & settings. | Compact top bar; no large titles. |
| Back | Swipe-from-edge back on pushed pages, following the finger interactively; sheets dismiss by swipe down (unless blocking, see below). | System back gesture/button + **predictive back** animation (Android 14+): pages peek the previous page, sheets shrink. Back from a blocking sheet collapses it to its "Peek" bar instead of dismissing. | Browser back = app back. Every pushed page and every sheet pushes a history entry so browser back closes the sheet first. `Esc` closes sheets/dialogs. | Same as desktop web; swipe gestures are browser-native only. |
| Sheets | Native-feel sheets with detents (medium/large). Ask/answer/draw sheets use large detent. | Material modal bottom sheets; full-screen dialogs for multi-step flows (cast curse, ask question) on compact width. | Sheets render as **side panels** (right, 420 px) or centered dialogs for short confirmations. Multi-step flows render as side panel with stepper. | Bottom sheets (full height for multi-step). |
| Primary action | Bottom-anchored button inside sheets; nav-bar trailing button for secondary. | `FAB` (extended) on Map tab ("Ask question" / "Answer"); bottom-anchored buttons in sheets. | Button in panel footer; keyboard shortcut shown in tooltip. | Bottom-anchored button. |
| Haptics | `UIImpactFeedback` on card keep, success notification haptic on answer received, warning haptic on deadline warning. | `HapticFeedbackConstants` equivalents. | None. | `navigator.vibrate` on Android browsers only, for deadline warnings. |
| Pull to refresh | On Games, Maps lists only (in-game data is live; pull shows "Live — already up to date"). | Same. | Not offered. | Same as native. |

**Web desktop in-game layout (split view).** At ≥1024 px the game shell
becomes a three-region layout: the map fills the center; the Feed is a fixed
right column (380–440 px); the third tab (Hand / Questions / Next run) and
Game open as a left drawer over the map or are pinned as a left column at
≥1440 px. The active strip spans the top of the map region. Sheets that would
be modal on mobile (ask, answer, draw, cast) open in the right column *above*
the feed (feed remains visible underneath when collapsed), so a seeker can
read the chat history while composing a question.

```
Web desktop ≥1440 px, seeker
┌────────┬──────────────────────────────────────────┬───────────────────────┐
│ ◉ Map  │ ⏳ Radar 1 km · awaiting answer 03:12     │ Feed  [Everyone ▾]    │
│ ☰ Feed │ 🟥 Curse of the Right Turn · 27:40 left   │───────────────────────│
│ ? Qs   ├──────────────────────────────────────────┤ ▸ Radar 1 km — asked  │
│ ★ Game │                                          │   by Mia · 2m ago     │
│        │                MAP                       │ ▸ Curse cast: Right   │
│────────│  (eliminated areas shaded, own team,     │   Turn (40 min)       │
│ Ques-  │   question visualizations)               │ Mia: left at next     │
│ tions  │                                          │   intersection?  👍2  │
│ panel  │                                          │                       │
│ (cata- │                                          │                       │
│ log +  │                                          │───────────────────────│
│ hist.) │      [ + Ask question ]                  │ [ Message…     ] (➤)  │
└────────┴──────────────────────────────────────────┴───────────────────────┘
```

Keyboard shortcuts (web desktop, discoverable via `?`): `A` ask question
(seekers), `R` answer pending question (hider), `H` hand, `F` focus feed
composer, `M` toggle map fullscreen, `G` game info, `Esc` close panel.

### 1.3 Modal hierarchy rules

1. **Pages** are for things you navigate to and back from (Room settings,
   Map detail, Question detail, Run summary).
2. **Sheets** are for focused tasks started from the current context (ask,
   answer, draw, cast, play powerup, pause). A sheet can contain a stepper.
3. **Blocking sheets** cannot be dismissed by gesture; they are used only when
   the rules force an immediate action: **forced discard over hand limit**,
   **draw & keep picker** (the draw already happened server-side), **confirm
   station at hiding period end**, **found confirmation** (other side), and the
   **resume-position check** (only for players whose confirmation is still required, §8.3–8.4). Blocking sheets still allow navigating to the
   Map/Feed tab underneath via a "Peek" affordance on mobile (the sheet
   collapses to a bar that says "Finish keeping a card ›"), because
   a hider must be able to look at the map while deciding.
4. **Dialogs** (alerts) only for destructive confirmations (leave game,
   delete map, discard hand for Drained Brain/Open Mind) and for "are you sure"
   on irreversible game actions (cast curse, play Move, declare end game).
5. **Full-screen takeovers** only for: role change transitions, hiding order
   reveal at game start, pause overlay, rest period overlay, game over.

### 1.4 Routes and deep links

All routes exist on web (path URLs) and resolve in native apps via Universal
Links (iOS, `apple-app-site-association`) and Android App Links
(`assetlinks.json`). `<app-domain>` is a placeholder for the production domain.

| Route | Opens | Auth needed | Notes |
|---|---|---|---|
| `/` | Games tab | yes (else Welcome) | |
| `/join/<inviteToken>` | Invite landing → Lobby | sign-in first, then resumes | Token is random (≥128 bits), carries no room name; link previews show only a generic app card (no OG data about the room). |
| `/join?code=ABC123` | Join-with-code prefilled | yes | Short code for verbal sharing. |
| `/rooms/<roomId>` | Lobby (or game shell if started) | member only | |
| `/rooms/<roomId>/settings` | Room settings | host edits, others view | |
| `/games/<gameId>` | Game shell, Map tab | member only | |
| `/games/<gameId>/feed[/<channel>]` | Feed tab, scrolled to bottom | member | channel: `everyone` / `seekers` / `team` |
| `/games/<gameId>/questions/<questionId>` | Question detail (for hider with pending question: Answer sheet opens) | member | Push for "question asked" lands here. Opened from the Map or Feed it carries `?from=map` / `?from=feed`: that tab stays selected (rail, tab bar and native bar) and back without history goes to it. Otherwise the third tab is selected. |
| `/games/<gameId>/curses/<curseId>` | Active curse detail | member | Push for "curse cast" lands here. |
| `/games/<gameId>/draw/<drawId>` | Draw & keep picker | hider team only | Server returns 404 for others (no existence leak). |
| `/games/<gameId>/hand` | Hand tab | hider team only | |
| `/games/<gameId>/runs/<runId>` | Run summary | member, after run ends | |
| `/games/<gameId>/score` | Game tab, scoreboard | member | |
| `/games/<gameId>/map-rules[/<categoryId>]` | Map rules (G37), optionally scrolled to one category | member | Linked from question/curse cards. Renders from the cached map bundle, so it works offline. |
| `/games/<gameId>/outbox` | Outbox (G38) | member (own device only) | Local-only screen; never fetched from the server. |
| `/maps/<mapId>/versions/<version>/rules` | Map rules outside a game (from M2) | owner or room member with access | |
| `/maps/<mapId>` | Map detail | owner or room member with access | |
| `/maps/<mapId>/edit` | Map editor | owner, unlocked | |
| `/rules/<slug>` | Rule article | no | Contextual help links. |
| `/unlock[/expansion]` | Unlock flow | yes | Linked from lock states and onboarding. |

**Behaviour:**

- Notification payloads carry **only** a route and opaque ids; all content is
  fetched after open, so a stale notification never shows stale state
  (e.g. tapping "Question asked" after it was answered opens the answered
  question detail, not an answer sheet).
- If the app is not installed, links open the web app, which shows a
  dismissible "Open in app / Get the app" banner (iOS Smart App Banner on
  Safari; custom banner elsewhere). The web app is fully functional, so the
  banner is never blocking.
- Unauthenticated deep link → Welcome/sign-in, then the original route is
  resumed (stored in a short-lived "return to" state, never in a cookie
  readable by other sites).
- Route to a game you are not a member of → "You're not in this game" empty
  state with "Go to Games".
- Routes the server deems hider-only respond identically to non-existent
  routes for seekers, so URL guessing cannot reveal whether a draw happened.

### 1.5 Global indicators (present on every screen)

| Indicator | Where | When |
|---|---|---|
| `ConnectionStatusBanner` | Under top bar (all contexts) | Offline / reconnecting / maintenance / catching up (§9.5). |
| Outbox indicator (`DeliveryStatus`, `variant=summary`) | Top bar trailing in game shell, left of the location pill | Any intent of this device is not yet delivered: "⇡ 2 waiting". Turns red ("⇡ Answer not delivered") when a waiting item is under a deadline. Tap → Outbox (G38). |
| `ReturnToGameBar` | Above tab bar in app context | A game you are in is live (or paused/resting with a countdown). |
| `ActiveStrip` | Under top bar in game shell (Map, Feed, third tab, Game) | Pending question, thermometer in progress, active curses, Move window, pause, rest. Tapping an item opens its detail. Collapses to a single line with "+2" when >2 items. |
| `LocationSharingPill` | Top bar trailing in game shell | Your own sharing state: green "Sharing", amber "Stale (4 min)", red "Not sharing" (tap → fix), grey "Buffering offline" (fixes are recorded and uploaded later). Hider sees "Private" (their location goes only to the server, which uses it to compute answers; see §5). |

---

## 2. Screen inventory

Every screen and sheet, with ID, type, purpose, key content, primary actions,
states, and role differences. Wireframes for the key screens follow in §2.9.
Phone wireframes are ~44 characters wide; `[ ]` = button, `( )` = chip/toggle,
`▸` = row/link, `⏳` = countdown.

Universal state conventions (apply to every screen unless overridden):

- **Loading:** skeleton placeholders (`Skeleton` component) — never spinners
  for content that has a known shape; spinners only inside buttons sending an
  intent.
- **Error:** inline `ErrorState` with retry; never a dead end. The message
  comes from the catalog entry for the server's error code, and the code
  itself is shown in small text for support (§12.5).
- **Offline:** cached content stays visible and read-only actions work. Each
  write action is optimistic, queued or blocked as the offline matrix in
  §9.2 says, and is never silently dropped.
- **Locked:** `EmptyState` (locked; icon, one-sentence explanation, "Unlock" CTA,
  "Why?" link to rule/help article).

### 2.1 Onboarding and account (A)

| ID | Screen | Type | Purpose & content | Primary actions | States / notes |
|---|---|---|---|---|---|
| A1 | Launch | system | Splash; restores session; routes to deep link, live game, or Games. | — | If maintenance: maintenance banner, app usable from cache (§9.5, §9.10). |
| A2 | Welcome | page | App name, one-line pitch, illustration, "You need the physical Jet Lag: Hide and Seek game to create games. Friends without it can join yours." | [Get started] [I have an account] | If arrived via invite link: "Mia invited you to a game" is **not** shown (anonymous link) — instead "You've been invited to a game. Create an account to join." |
| A3 | Sign-in method | page | Platform-ordered options (§3.1). | Continue with Apple / Google / Email | Apple first on iOS, Google first on Android, both equal on web. |
| A4 | Email | page | Email field. | [Continue] | Validation inline. Existing account → passkey sign-in prompt directly (conditional UI); "Use a code instead" link for lost-passkey recovery. |
| A5 | Verify email code | page | 6-digit `CodeInput` (OS one-time-code autofill from mail where supported), resend timer, "Change email". | auto-submit on 6th digit | **Required:** the account is not usable until this succeeds (V2-7). Rate-limit message; expired code (`error.auth.codeExpired`). |
| A6 | Create passkey | page | Explains passkeys in one sentence; platform illustration. | [Create passkey] | Shown right after A5 for every email sign-up. If the device/browser can't create a passkey: explained, and the account signs in with email codes until a passkey is added from a capable device (P2 reminds). |
| ~~A7~~ ~~A8~~ | ~~Phone / SMS code~~ | — | **Removed in v1 (V2-7, cost).** Phone + SMS is a future sign-in method; the flow and IDs are reserved so it can be added without renumbering. | — | — |
| A9 | Add email | page | Only if a social provider returns no usable email (rare; Apple private relay **is** usable). Email field → A5 code. | [Continue] | Not skippable: every account needs a verified contact email. |
| A10 | Profile setup | page | Display name (required, 1–30 chars), optional photo (`MediaPicker` (with `Avatar`): camera / library / initials). | [Continue] | Name prefilled from social provider, editable. |
| A11 | Own the game? | page | "Do you own Jet Lag: Hide and Seek?" with product photo. Two big choices. | [Yes, I own it] [No / not with me] | |
| A12 | Unlock challenge | page | `UnlockChallenge`: instruction ("Open the **Rulebook** to **page 14**. Count to **line 6**. What is **word 3**?"), illustration of how to count lines (the counting convention comes with each challenge in the product owner's bank, V2-8), `TextField` for the word. | [Check] [Try a different page] | Wrong: "That's not it — check you're counting from the top of the page, including headings." After N=5 wrong attempts: cooldown (server-driven) shown as countdown. |
| A13a | Unlock success | page | Celebration, list of what's now available. | [Continue] | Offers "Do you also own Expansion Pack 1?" → A12 for expansion. |
| A13b | Skip explanation | page | What you can and cannot do without unlocking (§3.3). | [Got it] [Unlock instead] | |
| A14 | Permission primers | sheet | One per permission (§3.4). | [Continue] → OS prompt; [Not now] | Shown at the moment needed, never in initial onboarding. |
| A15 | PWA install guide (iOS Safari) | sheet | Step-by-step "Share → Add to Home Screen" with screenshots, why: "to get notifications on iPhone from the web". | [Show me] [Use the app instead] | Shown only on iOS Safari when web push is needed. |

### 2.2 Games (H)

| ID | Screen | Type | Purpose & content | Primary actions | States / role notes |
|---|---|---|---|---|---|
| H1 | Games (home) | tab root | Sections: **Live** (`RoomCard` (live): room name, your role, run clock, pending question/curse badges, "⇡ not delivered" if the Outbox has items), **Upcoming** (lobbies, start date in room time + local if different, offline-map-pack status), **Past** (winner, date). | [Create room] (FAB on Android, nav-bar "+" on iOS, button on web), [Join] | Empty: illustration + "Create a room" (if unlocked) and "Join with a code". Locked user: Create shows lock badge → A11. |
| H2 | Join | sheet | `CodeInput` (6 chars) + [Scan QR] (camera, native & mobile web via `BarcodeDetector` or JS fallback). | [Join] | Invalid / expired / room full / game already started (if host disallows late joins). |
| H3 | Invite landing | page | Generic: map name, size, date range, number of players, host display name **after** sign-in (link itself is anonymous). | [Join room] [Not now] | Already a member → opens Lobby. Room started → "This game already started" (late join v2). |
| H4 | Past game | page | Winner banner, scoreboard, runs list → run summaries, feed archive (read-only), map replay (v2). | [Share result] (image card) | |

### 2.3 Maps (M)

| ID | Screen | Type | Purpose & content | Primary actions | States |
|---|---|---|---|---|---|
| M1 | Maps list | tab root | My maps, Shared with me, Templates (curated public maps, v1.x). Each `MapCard`: thumbnail, name, station count, area, recommended size, last edited. | [New map] | Locked: `EmptyState` (locked). Empty: "Create your first map" + link to "Setting up your map" rules. |
| M2 | Map detail | page | Preview map (borders, exclusions, stations), stats (stations, area, admin levels, POI categories), recommended size with rule guidance (S 30–100 stations etc.), validation warnings, version list. | [Edit] [Duplicate] [Create room with this map] [Share] [Map rules] (G37 for the selected version) | Read-only for non-owners. |
| M3 | Map editor | page (web-first) | Stepper: Basics → Borders → Exclusions → Transit → Stations → Places → Divisions → Review (§4.1, wireframe §2.9.10). | [Save draft] [Publish] | On phones: read-only preview + "Open on a computer for full editing" with light edits (name, notes, station toggles). Autosave; conflict if edited elsewhere. |
| M4 | Station detail | sheet (in M3) | Display name (**authoritative**: it is the name used for "Station name's length" and shown to players, V2-1), modes/lines, include/exclude, merge duplicates. | [Save] | |
| M5 | Share map | sheet | Share with specific users / link (read-only) | [Copy link] | |

### 2.4 Rules (R)

| ID | Screen | Purpose & content |
|---|---|---|
| R1 | Rules home | Sections mirroring the rulebook (Quickstart, Setting up your map, Seeking, Hiding, General tips, Experimental, Expansion), search, "How to play" interactive tour. |
| R2 | Rule article | Rendered rule text (from the game-content files, V2-6) with size-aware values (`SizePill`, `DynamicUnit`). Opened from a game: the game's size and **the game's units** only. Outside a game: both value sets, the user's locale picks which is shown first. Diagrams from `rules/images`. Where the printed rule defers to "your mapping app", the article shows an inline `Banner`: "In this app, the game's player map is the referee — see Map rules" (link to G37 when opened from a game). |
| R3 | Question catalog | All categories, per-size availability, costs, each question's clarification text. |
| R4 | Card catalog | Base and expansion cards with S/M/L values, casting costs and the curse clarifications merged. Expansion section locked unless expansion unlocked (or you are in a game with expansion enabled). Locked-user visibility: §1.1. |
| R5 | Glossary | D12 terms + rule terms ("off-transit", "publicly accessible", …). |

### 2.5 Profile (P)

| ID | Screen | Content |
|---|---|---|
| P1 | Profile | Avatar, name, rows to P2–P9. |
| P2 | Account | Sign-in methods (passkeys list: add/remove; link Apple/Google), contact email (change → new email verified by code before it takes effect), sessions/devices, sign out. |
| P3 | Unlocks | Base game: Unlocked ✓ / Unlock; Expansion Pack 1: Unlocked ✓ / Unlock; explanation of what each enables. |
| P4 | Notifications | Master toggle, per-category toggles (chat, reactions, game events are not fully disableable — see §7.4), quiet hours outside game days, test notification. |
| P5 | Location & permissions | Live diagnostics: OS permission level (While using / Denied; the app never asks for Always, 05 §8.1), precise location on/off, run sharing session active (iOS background activity session + Live Activity / Android foreground service), last session end (e.g. "stopped because the app was closed from the app switcher"), background refresh, battery optimization (Android), last fix age & accuracy, push token registered. Each row has "Fix" deep-linking to OS settings. |
| P6 | Preferences | Time format (12/24 h; locale default), appearance (system/light/dark/sunlight), language (v1.x; English only in v1), map style, **data saver** (media shown as thumbnails until tapped; auto-download of offline packs only on Wi-Fi). **Units for map authoring** (default from locale). This setting never applies inside a room or game, where the room's units are used everywhere (V2-2). |
| P7 | Help & about | Help center, contact, licenses, version (app version + content/copy version), terms, privacy. |
| P8 | Delete account | Explains consequences (past games keep an anonymized name), confirm. |
| P9 | Offline maps & storage | Downloaded map packs (`OfflinePackManager`): per pack the map name, version, size, rooms using it, last verified, [Delete]; total storage used; free space on device; "Wi-Fi only" toggle. |

### 2.6 Room / lobby (L)

| ID | Screen | Type | Purpose & content | Primary actions | States / roles |
|---|---|---|---|---|---|
| L1 | Create room | stepper page/sheet | Map → Size → Rules & deck → Schedule → Review (§4.2). | [Create room] | Locked user: not reachable (lock). |
| L2 | Lobby | page | Room header (map + pinned version, size, units, schedule summary in room time), Invite card, Teams board, **Offline map pack card** (§4.5), Readiness checklist, Start (host). Wireframe §2.9.9. | Host: [Start game]; all: [Invite], [Ready ✓] | Host vs member; members can edit only their own team name & readiness. Room-level states: Forming / Ready / Starting. |
| L3 | Room settings | page | All settings from L1, editable by host until start; read-only for members (and in-game from Game tab). | [Save] | Changing size/units/map version after members readied → readiness resets. Changing the map version also invalidates downloaded offline packs (members are told to re-download). |
| L4 | Invite | sheet | Share link (`ShareLink` → OS share sheet / Web Share API / copy), QR code (`InviteQR`, full-screen "show to friends" mode with max brightness on native), join code (large, monospaced, tap to copy), "Reset link" (host). | [Share] [Copy] | |
| L5 | Team editor | inline in L2 + sheet | Drag players between team columns (long-press drag on touch, keyboard alternative: "Move to…" menu), add/remove team, rename, team color/emoji. | [Add team] [Shuffle into teams] | Members can only move themselves (host can move anyone). Warns >4 players without teams ("the rulebook recommends teams for more than four players"). |
| L6 | Readiness detail | sheet | Per-player checks with fix actions (§4.4). | [Fix] per row | |
| L7 | Start sequence | full-screen | Countdown 3-2-1, hiding order reveal (randomized server-side, animated "draw" of team cards), "Team B hides first". | [Let's go] | Shown to all simultaneously. |

### 2.7 In-game (G)

| ID | Screen / sheet | Type | Hider team | Seeker side | Between runs |
|---|---|---|---|---|---|
| G1 | Game shell | container | Hider tint, tabs Map/Feed/Hand/Game | Tabs Map/Feed/Questions/Game | Tabs Map/Feed/Next run/Game |
| G2 | Map tab | tab | Hider map + `Sheet` (persistent; hider). Wireframe §2.9.1 | Seeker map + `Sheet` (persistent; seeker). Wireframe §2.9.2 | Reveal map + planning sheet |
| G3 | Feed tab | tab | Feed with channel switcher (§6) | same | same |
| G4 | Questions tab | tab | — (hider uses Game → History) | Catalog browser + run history (§5.5) | read-only history |
| G5 | Ask question | sheet (stepper) | — | Wireframe §2.9.3 | — |
| G6 | Thermometer in progress | strip item + sheet | Sees "Thermometer started at 📍, 10 km" card with live seekers' distance from start | Progress meter, [Finish & ask] | — |
| G7 | Question detail | page | Full question, deadline, answer (computed / asserted badge), the map features used, delivery and receipt times, attachments, draw result (private section), [Map rules ›] | Full question, answer, the map features used, map visualization button, [Map rules ›] | read-only |
| G8 | Answer question | sheet | Review computed answer + Send; wireframe §2.9.4 | — | — |
| G9 | Draw & keep picker | blocking sheet | Wireframe §2.9.5 | — | — |
| G10 | Forced discard | blocking sheet | Hand shown, must play/discard down to limit | — | — |
| G11 | Hand tab | tab | Hand grid, limit meter, deck/discard counts, hider log | — | — |
| G12 | Card detail | sheet | Card face with size-resolved values, rule clarification, play/cast/discard actions with disabled reasons | Seekers see card detail only for cards revealed to them (cast curses, played public powerups) | — |
| G13 | Play powerup | sheet (per type) | Discard N draw M, Draw & expand, Duplicate, Move, Time Trap, Discard Me usage, Veto/Randomize (from answer sheet) | — | — |
| G14 | Cast curse | sheet (stepper) | Wireframe §2.9.6 | — | — |
| G15 | Active curse detail | page | Hider variant: what seekers must do, evidence received, verify/dispute, award penalty | Seeker variant: wireframe §2.9.7 | archive |
| G16 | Submit evidence | sheet | — | Camera/video/library/text with checklist | — |
| G17 | Dice & coin | sheet | In-app d6 ×1/×2, coin flip; or "Record physical roll" number pad. Results posted to feed when the rule requires the other side to know. | same | — |
| G18 | Hangman | sheet (v1.x) | Hider: choose secret word, respond to guesses within 30 s | Seekers: guess letters/words | — |
| G19 | Game tab | tab | Scoreboard (wireframe §2.9.8), run clock with breakdown, game day timer, schedule (room time + local), players & health, settings (read-only), Map rules, offline pack, Outbox, corrections log, rules, pause, leave | same; hider's hand bonuses shown as "+ ? in hand" | same |
| G20 | Hiding period | Map tab mode | Countdown, valid stations, seekers' positions, "Go to any station" guidance; `RunClock` shows "Hiding time starts when seeking starts" (V2-3) | Countdown, "Stay at the start", tracker check, waiting tips | — |
| G21 | Confirm station | blocking sheet | Declared station locked at hiding-period end (shown for confirmation, warning if > 150 m away); if none declared, nearest stations to current GPS, pick one | Asking waits until the station is declared (max 5 min, 01 E-1) | — |
| G22 | End game | sheet | Hider: end game started by server detection (or started manually when detection can't run / early); confirm or correct hiding spot once | Seekers: "End game has begun" only if `announceEndGameToSeekers` is on (default off) | — |
| G23 | Found | blocking sheet (for the confirming side) | "Seekers say they found you — confirm?" / "We've been found" | "We found them!" / "Hider says you found them — confirm?" | — |
| G24 | Run summary | page | Score breakdown, reveal, timeline | same | — |
| G25 | Next run (planning) | tab | Next hider, 10-min countdown, checklist | same | — |
| G26 | Game over | full-screen → page | Winner, final scoreboard, share | same | — |
| G27 | Pause | sheet | Reason picker, note | same | — |
| G28 | Paused overlay | full-screen (dismissible to read) | Who paused, why, elapsed, resume approvals (pauser + one per side, §8.4), host force-resume | same | same |
| G29 | Rest period | full-screen (dismissible) | Day ended, next game day start (room time + local), your recorded position, start confirmations (§8.3) | same | same |
| G30 | Resume check | sheet (blocking only for the players whose confirmation is required) | Return to your recorded position; distance; [I'm in position] | same | — |
| G31 | Question history | page | Filterable list (§6.5) | same | same |
| G32 | Move window | Map mode | Countdown, new zone selection, confirm new station | Frozen banner, original station revealed on map, no asking | — |
| G33 | Corrections | sheet | Propose correction (answer, curse status, penalty, time), approval flow | same | same |
| G34 | Players | page | Presence, role, team, location freshness (hider sees seekers'; seekers see own side only), permission health; hider team: which member is the location anchor, [Make me the anchor] (logged) | same (no hider location) | same |
| G35 | Media viewer | full-screen | Pinch zoom, video playback, save (EXIF already stripped server-side) | same | same |
| G36 | Location pin composer | sheet | Drop/send pin. Hider gets an explicit warning "This shares a location with the seekers." | Seekers: send own location or a map point | same |
| G37 | Map rules | page (sheet when opened from a question/curse) | Definitions of every feature category this map version uses (§5.16) | same | same |
| G38 | Outbox | sheet | This device's undelivered intents with state, age, deadline impact, retry/cancel (§9.3) | same | same |

### 2.8 Role-dependent visibility rules for the UI

These are presentation rules; enforcement is server-side (D6). The UI must
never *receive* data it shouldn't show — these rules describe what the server
sends and therefore what each screen can render.

| Data | Hider team | Seeker side | Notes |
|---|---|---|---|
| Hider live location, zone, station, hiding spot | ✓ | ✗ (until revealed by Move original station, Untethered Spirit tracker reversal, a correct Curse of the Long Shot guess (reveals the station), run end) | Exceptions per D6 + PLAN.md R7 (01 §9). |
| Seeker live locations | ✓ (with staleness) | ✓ own side | Not broadcast during pause/rest. |
| Hand, deck order, draws, discards, hider log | ✓ | ✗ | Seekers see deck size? ✗ (open question: rules don't say; default hidden). |
| Hider clock (elapsed hiding time) | ✓ incl. bonuses in hand | ✓ elapsed only, "+ cards in hand hidden" | Time is public knowledge in the physical game. |
| Pending question & deadline | ✓ | ✓ | |
| Computed-answer explanation (hider position, distances, the hider's nearest feature) | ✓ | ✗ (until run end) | Seekers get only the answer plus the *public* geometry (their own ask point, radius, their own nearest feature). |
| Answer provenance | ✓ (computed / asserted: location / Trickster lie) | Computed, or "asserted — hider's location unavailable". In an active Trickster window (the curse is cast openly), **every** answer shows the same marker "Trickster active — may be false", whether or not the hider lied | Which answer was the lie is revealed in the run summary. |
| Curse cast (card, resolved effect, public cost evidence) | ✓ | ✓ | Secret parameters hidden from seekers: Gilded Inquiry question, Hangman word, Soothsayer predictions, Trickster lie usage. |
| Powerup played | ✓ | Only Veto, Randomize, Move, Time Trap (placement) and Duplicate-as-curse | Discard/draw and Expand are silent. |
| Time bonus penalties awarded (lemon, egg, water, souvenir, tumble hit, time trap) | ✓ | ✓ | Seekers must inform hider; both see the award. |
| End game started | ✓ | Only if room setting `announceEndGameToSeekers` is on (default **off**, 01 Q-RULE-5) — then "End game has begun" | Rewind cast implies it publicly (01 §9). |
| Hider-team channel | ✓ | ✗ | |
| Seekers channel | ✗ | ✓ | |

### 2.9 Key wireframes

#### 2.9.1 In-game hider home (Map tab, seeking phase)

```
┌──────────────────────────────────────────┐
│ ‹ Games   HIDING · Run 2 of 3  🔒Private │  ← hider tint top bar; pill = own
├──────────────────────────────────────────┤    location sent to server only
│ ⏳ Radar 1 km — answer in 03:41   [Answer]│  ← ActiveStrip (pending question)
│ 🟥 Right Turn · 27:40   🟧 Water Weight ✓ │  ← active curses (✓ = cleared)
├──────────────────────────────────────────┤
│                                          │
│        ◯ your zone (500 m)               │
│       ( ◉ Bahnhof Enge )   ● you         │
│                                          │
│   🧍 Mia (now)      🧍 Leo (2 min ⚠)       │  ← seekers w/ staleness
│        ↘ 4.2 km                           │
│                                          │
│ [layers]                       [recenter]│
├──────────────────────────────────────────┤
│ ━━━━  (drag)                              │  ← status sheet: Sheet persistent (30%)
│ Hiding time  1:42:18   +38 min in hand   │
│ Seekers 4.2 km away · on transit (S8)    │
│ ┌──────────────────────────────────────┐ │
│ │ 📡 Radar · 1 km              ⏳ 03:41 │ │
│ │ "Are you within 1 km of me?"         │ │
│ │ Answer ready: NO (4.2 km from Mia)   │ │
│ │                 [ Review & send ]    │ │
│ └──────────────────────────────────────┘ │
│ Hand 5/6   [Open hand]  [Cast curse]     │
├──────────────────────────────────────────┤
│  ◉ Map     ☰ Feed (2)    🂠 Hand    ★ Game │
└──────────────────────────────────────────┘
```

Status sheet content priority for the hider (top wins):

1. Blocking task (draw & keep in progress, forced discard, confirm station,
   found confirmation, resume check).
2. An answer that has been sent but **not yet delivered** (red card with
   deadline, §9.4). This outranks everything except blocking tasks.
3. Pending question with deadline and [Review & send].
4. Curse evidence awaiting the hider's verification ("Seekers submitted a
   photo for Luxury Car — verify").
5. End game started (server-detected): "End game has started — seekers are
   in your zone. Confirm your hiding spot." (spot confirm/correct sheet).
6. Idle: hiding clock, hand summary, quick actions [Cast curse] [Play
   powerup], tips (e.g. "Scout your hiding spot now").

During the **end game** the map additionally shows the locked hiding spot pin
and a "You must stay here" chip; the zone shading is dimmed.

#### 2.9.2 In-game seeker home (Map tab, seeking phase)

```
┌──────────────────────────────────────────┐
│ ‹ Games   SEEKING · Run 2      ● Sharing │
├──────────────────────────────────────────┤
│ ⏳ Waiting for answer: Radar 1 km  03:41  │
│ 🟥 Right Turn · 27:40 left        [View] │
├──────────────────────────────────────────┤
│░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░│
│░░░░░  eliminated  ░░░░░┌─────────┐░░░░░░░│  ← shading from answers
│░░░░░░░░░░░░░░░░░░░░░░░░│ possible│░░░░░░░│
│░░░░░░░░░░░░░░░░░░░░░░░░│  area   │░░░░░░░│
│░░░░░░░░░░░░░░░░░░░░░░░░└─────────┘░░░░░░░│
│   ● you   ● Leo                          │
│   ◌ 1 km radar (pending)                 │
│ [layers]                       [recenter]│
├──────────────────────────────────────────┤
│ ━━━━                                      │
│ Hider has hidden for 1:42:18              │
│ ┌──────────────────────────────────────┐ │
│ │ 📡 Radar · 1 km · asked by you       │ │
│ │ Waiting for hider…           ⏳ 03:41 │ │
│ └──────────────────────────────────────┘ │
│ Can't ask: a question is pending.         │
│ [ + Ask question ] (disabled)             │
│ Curses: Right Turn (27:40) [View]         │
├──────────────────────────────────────────┤
│  ◉ Map     ☰ Feed       ? Questions ★ Game│
└──────────────────────────────────────────┘
```

Seeker status sheet priority:

1. Frozen states (Move window "Hider is moving — stay where you are, 14:20",
   Long Shot freeze, pause, rest).
2. Blocking curse(s) with what to do next and [Submit evidence].
3. Pending question + countdown ("Overdue — hider's clock is paused" when past
   deadline), or a question this device has queued but not delivered
   ("Not asked yet — waiting for connection; the hider's deadline starts when
   it arrives").
4. Thermometer in progress with distance meter and [Finish & ask].
5. Ready: [+ Ask question] with a one-line reason if disabled; next-question
   constraints from curses ("Next question: under a bridge (Bridge Troll)").

#### 2.9.3 Ask-question sheet (seekers)

Step 1 — category (sheet, large detent):

```
┌──────────────────────────────────────────┐
│ Ask a question                       ✕   │
│ Medium · metric · Zürich S-Bahn v3       │
│ Answers use this map.     Map rules ›    │
├──────────────────────────────────────────┤
│ ⚠ Spotty Memory: PHOTO disabled           │
│   (re-rolls after each question)         │
├──────────────────────────────────────────┤
│ 🔗 Matching      draw 3 · keep 1    18 ›  │
│ 📏 Measuring     draw 3 · keep 1    17 ›  │
│ 📡 Radar         draw 2 · keep 1     9 ›  │
│ 🌡 Thermometer   draw 2 · keep 1     3 ›  │
│ 📷 Photo         disabled (Spotty Mem.)   │
│ 🐙 Tentacles     draw 4 · keep 2     4 ›  │
│                                          │
│ Overflowing Chalice active: +1 draw for  │
│ the next 2 questions.                     │
└──────────────────────────────────────────┘
```

The count on the right is "available to ask" in this size. Tentacles row is
absent in Small games (not just disabled), with a footnote "Tentacles aren't
used in small games".

Step 2 — question within category (e.g. Radar):

```
┌──────────────────────────────────────────┐
│ ‹ Radar                              ✕   │
│ "Are you within ___ of me?"   2 · keep 1 │
├──────────────────────────────────────────┤
│ 500 m                         Asked ×1 › │ ← repeat → cost ×2
│ 1 km                          Asked ×1 › │
│ 2 km                                    ›│
│ 5 km                                    ›│
│ 10 km              🚫 Drained Brain      │ ← banned, cannot be asked
│ 15 km                                   ›│
│ 40 km                                   ›│
│ 80 km                                   ›│
│ 160 km                                  ›│
│ Choose a distance…                      ›│
│                                          │
│ ⓘ Radar asks about the hider's location   │
│   at the time of answering, not the zone.│
└──────────────────────────────────────────┘
```

Step 3 — confirm (parameters, attachments, curse requirements, cost):

```
┌──────────────────────────────────────────┐
│ ‹ Radar · 1 km                       ✕   │
├──────────────────────────────────────────┤
│ "Are you within 1 km of me?"             │
│ Asked from: your location (Mia) ● ±12 m  │
│   [use Leo's location instead]           │
│ [mini-map: 1 km circle around you]       │
│ The app answers from the hider's exact   │
│ position on this map when they send.     │
├──────────────────────────────────────────┤
│ Already asked once this run.             │
│ Asking again costs double:               │
│ hider draws 2 keep 1, twice.             │
├──────────────────────────────────────────┤
│ Before you ask (active curses):          │
│ ☐ We're all under a bridge (Bridge Troll)│
│   [Add photo] optional                   │
├──────────────────────────────────────────┤
│ Clarification (optional)                 │
│ [ Add note ] [ Add screenshot ]          │
├──────────────────────────────────────────┤
│ Hider has 5:00 to answer.                │
│        [   Ask question   ]              │
└──────────────────────────────────────────┘
```

**"This question uses" block (V2-1).** Every computed category shows, on
the confirm step, exactly which features of the pinned map the answer will
be computed from. These are the seekers' side only, from public map data and
the seekers' own location. It is computed on the seeker's device from the
cached map bundle, so it also works offline. Each feature is tappable
(highlights it on a `MiniMap`), and a [Map rules ›] link opens that category's
definition in G37. Nothing is free text and nothing is "confirm in another
app": what the block shows is what the server will use.

| Category | "This question uses" + extra fields on the confirm step |
|---|---|
| Matching (POI / natural / transit subjects) | "Your nearest museum on this map: **Kunsthaus Zürich** · 1.2 km (measured to its map point)". If several are within GPS accuracy of a tie: "Too close to call between Kunsthaus and Landesmuseum (±40 m) — move a little or wait for a better fix" (asking is still allowed; the server uses the location attached at ask time). If the category has no features on the map: "No museums on this map — the answer will be *none on the map*" (rules: null counts as answered; the hider draws). |
| Matching — admin divisions | "Your 3rd-level division (Gemeinde): **Zürich**", with the division outline on the mini-map. |
| Matching — Transit line | Line picker listing lines on this map that serve stops near the seekers (`TransitLineLayer` data). Required assertion: "We are on this line and it is moving" (the rules require being on moving transit; the app shows speed as supporting evidence, not as a gate). The line's stopping pattern **from the map** is shown ("Stops: 14 stations ›"), replacing the screenshot the rules suggest. |
| Matching — Station name's length / Street or path | "Your station / street on this map: **Stadelhofen** (11 characters)" / "**Seefeldstrasse** (ends at Feldeggstrasse and Kreuzstrasse)". |
| Measuring | "Your distance to the nearest coastline on this map: 3.4 km" (plus the feature, highlighted). **Sea level**: uses the elevation source 02 defines for this map (DEM), not the phone's altimeter; shows "Your elevation on this map: 412 m". |
| Radar | Distance (fixed list or "Choose" numeric input with unit). Circle preview around the ask point. |
| Thermometer | Two-phase: this step is "Start thermometer" (see §5.4). Preview shows start pin and target distance ring. |
| Photo | Shows the full photo requirements the hider must meet, so seekers know what to expect. No parameters. Not computed: the hider takes the photo. |
| Tentacles | Subject + fixed radius ("Within 2 km of me, which museum are you nearest to?"). "This question uses: 7 museums on this map within 2 km of you" (list + mini-map). Seekers' location attached. |

**Ask location quality.** The ask point is the asker's live fix (or a chosen
teammate's). If there is no usable fix (older than `FIX_MAX_AGE` = 60 s or
less accurate than `FIX_MAX_ACCURACY` = 50 m; constants owned by 02 §4.2.1),
step 3 shows a warning and offers [Wait for a better fix]. Otherwise the
seekers may place the ask point manually on the map; the question is then
marked "ask point placed by seekers" (seeker-asserted, flagged, audited;
01 §8.6).

Disabled reasons shown in-line (row stays visible but disabled, with the
reason as secondary text; tapping shows a `RulesSnippet` sheet):

| Reason | Source |
|---|---|
| A question is pending | Core rule: one question at a time. |
| Not in this game size | Size availability (e.g. Tentacles in S, 50 km thermometer in S/M). |
| Banned for the rest of the run | Curse of the Drained Brain. |
| Category disabled until next question | Curse of Spotty Memory (shows the current rolled category). |
| Can't ask on transit / in a station | Curse of the Urban Explorer (rest of run). App can't know reliably → shown as a required assertion "We're not on transit or in a station", not a hard block. |
| Blocked by an active curse | Any curse that blocks questions until cleared (shows which and links to it). |
| Seekers are frozen | Move window, Long Shot freeze. |
| Game paused / resting / hiding period | Clock state. |
| Plagued Word zone | Server-checked against seekers' current location: "You're inside a 2 km zone created by your last question (Plagued Word, 1:12 left)". |
| Blind Wanderer distance | Server-checked: "Must ask at least 5 km from where you were (you're 3.1 km away)". |
| Rewind | Server-checked with tolerance: "Return to where you asked your last question (📍 shown on map)". |

Curse *requirements* on the next question(s) are **server-checked against
the map** where the map defines them (V2-1). **Grass-Toucher** (≥75 m /
250 ft from any named street on this map) shows "You're 92 m from
Seefeldstrasse ✓" and blocks with the distance when not met. **Urban
Explorer**'s "in a station" part is checked against station areas on the map.
What the map can't know stays as required checkboxes with optional/required
evidence: Bridge Troll (under a bridge; the map's bridges are shown as a
help layer), Ransom Note (attach photo of the ransom-note question —
required), Freewheeler (on moving transit, next 3), Quill (category spelled
out — letters submitted as curse evidence first), Post Office (letter mailed
— attach photo), Urban Explorer's "not on transit". If the asker's location is
stale, map-checked requirements fall back to an assertion checkbox that is
flagged on the question card.

Cost line rules: shows `draw N keep K` × repeat multiplier, adjusted by active
effects (Overflowing Chalice +1 draw; "Next question is free" from Impressionable
Consumer / Gilded Inquiry casting costs → "Hider gets no cards for this
question"). Soothsayer/Gilded Inquiry/Void/Chasm effects are **not** revealed
in the cost line (they are secret or random); Void and Chasm show "A die will
be rolled for this question" because the seekers know those curses are active.

#### 2.9.4 Answer-question sheet (hider) — review the computed answer, then send

The player map pinned by the room is the referee (V2-1). For radar,
thermometer, matching, measuring and tentacle questions, the **server
computes the answer** from the map and the hider's location
(`isLocationAnchor` device). The hider's job is to **review and send**. The
explanatory visual exists so the hider understands *why* and can catch bad
GPS. It is not there so the hider can argue with the map.

```
┌──────────────────────────────────────────┐
│ Answer · Radar 1 km               ⏳ 03:41│  ← Countdown (answer, game clock)
├──────────────────────────────────────────┤
│ Mia asks: "Are you within 1 km of me?"   │
│ Asked from 📍 at 12:04 · Note: —          │
├──────────────────────────────────────────┤
│ ┌──────────────────────────────────────┐ │
│ │  [mini-map: 1 km circle around Mia's │ │  ← MiniMap + QuestionGeometryOverlay
│ │   ask point; you ● 4.2 km outside;   │ │    (hider-only explanation)
│ │   dashed line Mia→you]               │ │
│ └──────────────────────────────────────┘ │
│ You are 4.2 km from where Mia asked.     │
│ Your location: 12 s old · ±8 m ✓        │
├──────────────────────────────────────────┤
│ Answer                                    │
│ ┌──────────────────────────────────────┐ │
│ │               NO                     │ │  ← AnswerControls mode=computed
│ └──────────────────────────────────────┘ │
│ Computed from Zürich S-Bahn v3. Map rules›│
├──────────────────────────────────────────┤
│        [   Send answer: NO   ]           │
│ Instead: [Veto] (2)   [Randomize] (1)    │
│ You'll draw 2, keep 1 after answering.   │
└──────────────────────────────────────────┘
```

**Three answer modes** (`AnswerControls` `mode`):

| Mode | When | What the hider sees and can do | Seekers see |
|---|---|---|---|
| `computed` (default) | A usable anchor fix exists (`FIX_MAX_AGE` = 60 s, `FIX_MAX_ACCURACY` = 50 m; constants owned by 02 §4.2.1). | The computed answer as a read-only result + the explanation visual. One primary button: **[Send answer: NO]**. Veto/Randomize below. No way to pick another answer. If the computation is **borderline** (the accuracy circle straddles the boundary, e.g. 990–1010 m on a 1 km radar), a hider-only hint "Close to the boundary — [Refresh location] for a better fix" is shown; the answer computed from the sent fix is binding (01 §4.7, Q-RULE-30). | The answer (seekers never see `borderline`). In a Trickster window: the answer with the uniform "Trickster active — may be false" marker. |
| `asserted` (location) | No usable anchor fix (stale beyond `FIX_MAX_AGE`, worse than `FIX_MAX_ACCURACY`, or missing) at Send, and the server has none either (01 §4.7). | `Banner` (warning): "We can't check your answer: your location is 6 min old". Options: [Wait for a fresh location] (the sheet keeps trying and turns into `computed` when it can), or **answer yourself**: the normal answer choices (Yes/No, Closer/Further, …, place picker) plus the required checkbox "I'm answering truthfully from where I am". | The answer with a flag: "Answered by the hider — location couldn't be checked". Audited. Can be corrected later if location data arrives (§5.13). |
| `trickster` | Curse of the Trickster cast by this hider and a lie is still unused (one of the next three questions). | The computed answer as usual, plus a private, clearly hider-coloured toggle: "Use your Trickster lie on this question" (counter "lie unused · question 2 of 3"). Turning it on reveals the answer choices; the computed answer is shown struck through for reference. For photo questions the toggle reads "Send a false photo". | The same uniform marker as every other answer in the window: "Trickster active — may be false" (never a distinct flag on the lie). The lie is revealed in the run summary. |

Answer content by category:

| Category | Computed result (read-only) | Explanation visual (hider only) | Asserted / Trickster choices |
|---|---|---|---|
| Matching | Yes / No / "None on the map" | Your nearest ___ vs the seekers' nearest (both highlighted), or both admin divisions outlined, or the transit line's stops with your station. | Yes / No / None on the map |
| Measuring | Closer / Further / "None on the map" | Both distances to the nearest feature drawn as lines: "You: 2.1 km to Lake Zurich shore · Seekers: 3.4 km". Sea level: both elevations from the map's DEM. | Closer / Further / None |
| Radar | Yes / No | Circle around the ask point and your position (location at the time of answering, per the rules, not the zone). | Yes / No |
| Thermometer | Hotter / Colder | Start pin, end pin, your position, both distances. | Hotter / Colder |
| Tentacles | The nearest feature's name ("Kunsthaus Zürich") or "Not within reach" | All candidate features within the radius of the seekers, your nearest highlighted. | Place picker over the candidates + "Not within reach" |
| Photo | — (**manual**, never computed) | Requirements checklist + camera (`PhotoCapture`). | [Take photo] / [Choose existing] / "I cannot answer" |
| Veto / Randomize | Available in every mode while the question is pending, up to the deadline (01 §3.4, E-12); once overdue the hider must answer (no cards). | | |

Photo answers: the requirements checklist from the question (e.g. "Top of
building in top ⅓ of frame", "No zoom", "Phone perpendicular to ground") is
shown as checkboxes the hider ticks before sending. The camera opens in the
default lens and the normal aspect ratio, with zoom locked at 1× for "no zoom"
subjects and ≤3× for "max 3× zoom" subjects. Photos taken earlier are allowed
(the rules permit taking them ahead). EXIF/GPS is stripped on the device
before upload and again on the server. "I cannot answer" requires a short
reason (subject not in zone / can't reach during end game) and still draws a
card. Where a photo requirement refers to the map ("street must appear on the
mapping app", "biggest body of water in your zone"), the sheet shows the
relevant features of **this** map as reference: streets around you, water
bodies touching your zone.

**"The map looks wrong."** Under the computed answer a tertiary link
"Something wrong with the map?" opens a sheet. It explains that the map is the
referee for this game and the answer stands. It then offers [Flag for the map
author] (note + the feature; collected into the map's review queue, 02),
which does **not** change the answer. This keeps arguments about map data
out of the deadline.

Behaviour:

- **Deadline:** 5:00 for all except Photo (S 10:00 / M 10:00 / L 20:00).
  Reminders at **T−2 min and
  T−30 s**, then **at T+0 and every 2 min while overdue** (V2-13, N8/N9). At
  0:00 the strip and sheet turn red: "Overdue — your hiding clock is paused
  until your answer reaches the server, and you won't draw cards for this
  question." The sheet stays answerable.
- **Computation latency:** the computed answer usually arrives with the
  question (the server computes it from the latest anchor fix when the
  question is asked) and is **recomputed at send time** from the anchor fix
  at that moment. Radar and thermometer are about the hider's location *at
  the time of answering*. If the result changes while the sheet is open
  (the hider moved), the answer animates to the new value with a
  "Changed — you moved" note. [Send] always sends "the computed answer at
  receipt". The server re-derives it from the location attached to the intent,
  so a stale screen can never send a wrong computed answer.
- **Offline:** the hider's device has the map bundle and its own fix. It
  computes the same answer locally with the shared geo engine (`@jetlag/geo`,
  02) and labels it "Computed on this phone — the server will confirm". Send
  queues the intent with the location sample attached. See §9.4 for the
  not-yet-delivered state. If the server's result differs on receipt (should
  only happen with a different fix), the server's result is the answer and the
  hider is told why.
- **Multi-person hider team:** the computed answer uses the location of the
  team's `isLocationAnchor` member (01 E-17). It starts as whoever confirmed
  the station and can be switched from Game tab → Players (the switch is
  logged and shown in the hider-team channel). Any member may send: the first
  member to open the sheet sets a soft lock ("Sam is answering…") visible to
  teammates, and others can take over after confirmation. The server accepts
  the first answer intent; later ones get "Already answered by Sam"
  (`error.question.alreadyAnswered`).
- **Soothsayer active:** after any question is asked, the hider gets a private
  optional prompt "Predict the next question" (category + question picker).
  On the next ask, the server compares; result shows privately in the draw
  step ("Prediction correct — triple reward" / "wrong — no reward").
- **Automatic outcomes** replace the controls with an explanation card:
  Gilded Inquiry match ("Auto-vetoed — you draw and keep 3"), Void roll 1–4
  (auto-veto), Chasm roll 1–4 (auto-randomize; the seekers rolled).
- After sending: delivery state on the button ("Sending…" → "Delivered
  12:07:31 · on time") → the draw & keep picker (G9) opens automatically if the
  answer earns cards.

**Veto flow:** [Veto] → confirm dialog "Veto this question? Seekers get no
answer, you get no cards, and it counts as asked" → posts "Vetoed" on the
question card.

**Randomize flow:** [Randomize] → confirm → server picks a random *unasked*
question in the same category and size (animated reveal to all players,
"Randomized: 10 km radar → 80 km radar") → the original is marked "not
asked" → the new question replaces it with a fresh deadline (01 Q-RULE-8) and
its own computed answer → the hider reviews and sends as normal. If no unasked
question remains in the category, Randomize is disabled with that reason.

#### 2.9.5 Draw & keep picker (hider, blocking)

```
┌──────────────────────────────────────────┐
│ Draw 3, keep 1          Draw 1 of 2      │  ← repeat-cost rounds are sequential
├──────────────────────────────────────────┤
│  ┌──────┐   ┌──────┐   ┌──────┐          │
│  │ TIME │   │CURSE │   │ VETO │          │
│  │ +6m  │   │Right │   │      │          │
│  │      │   │ Turn │   │      │          │
│  └──────┘   └──────┘   └──────┘          │
│     ○          ●          ○              │  ← select exactly K
├──────────────────────────────────────────┤
│ Keeping: Curse of the Right Turn         │
│ Others go to the discard pile.            │
│ Hand after: 6 / 6                         │
│                                          │
│        [   Keep 1 card   ]               │
│ Peek map ▾                               │
└──────────────────────────────────────────┘
```

- Cards are revealed with a flip animation (reduced-motion: fade). Each card
  is tappable for full detail (G12) without losing the selection.
- `Keep` is enabled only when exactly K cards are selected (or all, under
  Divine Blessing: "Keep all (Divine Blessing)").
- Repeat-cost questions run as sequential rounds ("Draw 1 of 2" then
  "Draw 2 of 2"); never "draw 6 keep 2". Soothsayer triple rewards likewise
  run three rounds. Overflowing Chalice shows "+1 extra draw (Chalice, 2 left)".
- If keeping pushes the hand over the limit, the picker transitions straight
  into **Forced discard** (G10): "Your hand limit is 6. Play or discard 1
  card." The hider can discard any card, or play a powerup/cast a curse that
  is currently playable (the flow returns here afterwards). Time bonuses can
  only be discarded (they cannot be played).
- **Curse of the Empty Mind:** if selected among the kept cards, the picker
  says "Empty Mind is played immediately" and keeping it opens the
  cast flow directly (deck search for any 3 cards) — it never sits in the hand.
- **Empty Mind's cost active:** questions do not produce a draw; the answer
  confirmation says "No draw (Empty Mind)".
- **Overdue answers** produce no draw; the confirmation explains why.
- Deck exhaustion: if the deck has fewer than N cards, the server reshuffles
  the discard pile into the deck (model decision, 01) and the picker notes
  "Deck reshuffled".

#### 2.9.6 Cast-curse flow (hider, stepper)

Entry points: Hand tab → card → [Cast]; status sheet [Cast curse] → curse
picker; Duplicate played as a curse. Eligibility is checked **before** the
stepper opens, and every curse card in the hand shows a badge: `Castable`,
`Blocked`, or `Needs condition`.

```
Step 1 — Check                     Step 2 — Pay the cost
┌──────────────────────────────┐   ┌──────────────────────────────┐
│ Cast · Curse of the Jammed   │   │ Cost: discard two cards      │
│ Door                     1/4 │   │                          2/4 │
├──────────────────────────────┤   ├──────────────────────────────┤
│ ┌────────────────────────┐   │   │ Select 2 cards to discard:   │
│ │ CURSE OF THE JAMMED    │   │   │ [✓ +2m] [  +6m] [✓ Veto]     │
│ │ DOOR                   │   │   │ [  Randomize] [  Discard Me] │
│ │ For the next 1 hour…   │   │   │                              │
│ │ roll 7+ … retry after  │   │   │ or use Discard Me to pay the │
│ │ 10 minutes.            │   │   │ whole cost                   │
│ └────────────────────────┘   │   │                              │
│ ✓ No curse is blocking       │   │ Hand after: 3                │
│   questions or transit       │   │                              │
│ ✓ Not in end game (n/a)      │   │        [ Pay & continue ]    │
│        [ Continue ]          │   └──────────────────────────────┘
└──────────────────────────────┘

Step 3 — Details                   Step 4 — Review & cast
┌──────────────────────────────┐   ┌──────────────────────────────┐
│ No extra details needed.     │   │ Seekers will see:            │
│ (For other curses: pick      │   │ ┌──────────────────────────┐ │
│  passenger princess, place   │   │ │ 🟥 Jammed Door  ⏳ 1:00:00│ │
│  destination pin, write      │   │ │ Roll 2 dice to enter…    │ │
│  secret word, attach photo…) │   │ └──────────────────────────┘ │
│                              │   │ Duration timer starts now.   │
│        [ Continue ]          │   │ This can't be undone.        │
└──────────────────────────────┘   │        [  Cast curse  ]      │
                                   └──────────────────────────────┘
```

**Step 1 — Check.** Shows the card with values resolved for the room size and
units (never all three values), plus the merged rule clarification behind
"Rules ›". Checks (each a row with ✓ / ✗ and explanation):

| Check | Source |
|---|---|
| No active curse currently prevents seekers from asking questions or taking transit | Core curse rule. If one is active, **no** curse can be cast: "Wait until Curse of the Cairn is cleared. Seekers will tell you when it's done." |
| Not during end game | Egg Partner, Lemon Phylactery, Tiny Home (and Move powerup). |
| Machine-checkable distance conditions | Bridge Troll ≥ S2/M10/L50 km or S1/M5/L30 mi (the unit system's own value set, never converted); Long Shot within; Landline/Freewheeler/Blind Wanderer/Plagued Word ≥ distance. Computed server-side from live tracker data and the hider's location: "Seekers are 12.4 km from you ✓ (needs ≥ 10 km)". |
| Map-checked conditions (V2-1) | Computed server-side against the pinned map, shown as ✓/✗ with the feature and distance, each with [Map rules ›]: Water Weight ("Seekers are 140 m from Lake Zurich ✓ (needs ≤ 300 m)"), Seabird (natural body of water ≤ 1 km), Planespotter (commercial airport ≤ 15 km), Quill (≥ 150 m from any station), Hide-and-Seek-ception (≥ 300 m from a station), Grass-Toucher (hider ≥ 75 m from any named street), Tiny Home (hider within half radius), Post Office / Curious Explorer (feature within 1 km; "open for another hour" stays an assertion checkbox because opening hours are not authoritative map data), U-Turn (next station along the seekers' current line computed from the map's transit data; the rules ask the hider to tell the seekers which station they mean, so it is filled in and shown on the curse card). |
| Assertion conditions (not in the map) | Required checkboxes: "You are at the restaurant" (Distant Cuisine), "You're in line" (Queue), "Seekers are off-transit" (several), the "open for another hour" parts, Shrewd Critic's rating condition (rated places are not map data; honor system, 01 owns the wording), Unguided Tourist "seekers are outside". |
| Stale/missing data | Usable means ≤ `FIX_MAX_AGE` (60 s) and ≤ `FIX_MAX_ACCURACY` (50 m) at server receipt (02 §4.2.1). If a **seeker's** location needed for a condition is not usable: "Can't check — Leo's location is 9 min old." The hider may cast anyway by ticking an assertion for that seeker's part; the curse card then shows "Cast without location check" to both sides (audited; 01 C→A). If the **hider's own** location is needed (e.g. Tiny Home) and not usable, casting is blocked: "Turn on location to cast this curse" (01 `error.hider_location_required`). |
| Card-specific | Passenger Princess: "Needs 2+ seekers". Rewind: "Last question must have been asked during end game" (server-checked). Tiny Home: "You must be within half the radius of your station" (server-checked from hider location). |

**Step 2 — Pay the cost.** Cost UI by cost type:

| Cost type | UI |
|---|---|
| Discard N cards / specific type (curse, powerup, veto, randomize, time bonus, N specific-value time bonuses) | `CardSelectGrid` with constraint text; ineligible cards dimmed. **Discard Me** offered as a one-tap alternative when the cost involves discarding cards. "Nothing" cards are never selectable (cannot pay costs). |
| Discard ≥ X minutes of time bonuses | Grid shows running total "14 / 10 min ✓"; whole cards only ("You can't discard part of a bonus"). Overshoot allowed. Percentage bonuses don't count towards minutes (model decision, 01). |
| Discard your hand | Confirm dialog listing what will be lost. |
| Photo / video evidence (animal, car, building, fruit, price tag, maze, seekers, Street View screenshot, push-ups count video…) | `EvidenceCapture`: camera/library/video, caption, metadata stripped. Some are shown to seekers as the curse's reference (e.g. car photo becomes the target to beat). |
| Timed hider activity (Bird Guide up to S5/M10/L15 min filming; Labyrinth up to S10/M20/L30 min drawing; Strider 30 min; Strongman 15 min; Cairn one attempt) | `ActivityTimer` with start/stop; result field (seconds filmed, rocks high, distance, push-ups). **Ransom Note and Cairn:** cannot *begin* if a curse couldn't be cast right now; once begun, the stepper locks into "Cast immediately when done". |
| Dice cost (Endless Tumble 5–6 = no effect; Gambler's Feet even = no effect; Impenetrable Fog odd = no effect) | `DiceRoller` (in-app) or "Record physical roll". No-effect result → the card is still spent (discarded); seekers are not notified (open question: should seekers see a fizzled curse? default no). |
| Free next question (Impressionable Consumer, Gilded Inquiry) | Informational: "Your reward for the seekers' next question will be zero." |
| "You cannot draw cards for the rest of the round" (Empty Mind) | Informational with confirm. |
| "The tracker is reversed" (Untethered Spirit) | Explicit privacy confirm: "Seekers will see your live location for the rest of this run." |
| Halve zone (Tiny Home) | Map preview of new zone; check you're inside it. |
| Seventh Seal (no cost) | Shows "Current hiding time 2:10:00 → 4:20:00". |
| Provide home address (Post Office) | Private text field sent only to seekers as part of the curse card; warning about sharing personal data; optional to substitute an agreed address. |
| Donate money (Anonymous Benefactor), throw paper airplane (Featherless Flight), land die in cup (Pong Champion), find a stranger (Clone) | Assertion + result fields (distance, attributes checklist for Clone). |

**Step 3 — Details** (only for curses that need them): select the passenger
princess (seeker picker), Mediocre Travel Agent destination (map pin
constrained to radius and "further from you" check), Gilded Inquiry secret
question (question picker; never sent to seekers), Drained Brain three
questions in different categories (not the currently pending one), Hangman
secret word (5 letters, dictionary check optional), Time Trap station
(station picker — official stations only), Distant Cuisine restaurant/country,
Pomologist Wikipedia link, Prophet reorder top 10 (drag list), Empty Mind
pick any 3 cards from the deck (searchable list), U-Turn next station.

**Step 4 — Review & cast.** Preview of exactly what the seekers will see
(`CurseCard` seeker variant). [Cast curse] submits the intent; success →
curse card posted to the feed (Everyone), push to seekers, timers start.

**Drained Brain special case:** castable while a question is pending (between
ask and answer); the pending question can't be among the banned three; paying
"discard your hand" happens before the answer's draw.

#### 2.9.7 Active curse card (seeker view)

Feed card (compact) and detail page (expanded) share the `CurseCard`
component.

```
┌──────────────────────────────────────────┐
│ 🟥 CURSE OF THE LUXURY CAR     BLOCKS ❓  │  ← badges: blocks questions /
│ cast by Hider · 14:02                    │    blocks transit / timed
├──────────────────────────────────────────┤
│ ┌──────────────────────────────────────┐ │
│ │ [hider's photo: 2019 Audi A6]        │ │  ← casting-cost evidence
│ │ Hider says: 2019 Audi A6 (~€55k)     │ │
│ └──────────────────────────────────────┘ │
│ Take a photo of a more expensive car     │
│ before asking another question.          │
│ Rules ›        Map rules › (if the curse  │
│                 references map features) │
├──────────────────────────────────────────┤
│ To clear:                                │
│ ☐ Photo of a more expensive car          │
│   (identify make, model and year)        │
│ [ Submit photo ]                         │
├──────────────────────────────────────────┤
│ Submitted · 14:31 · Leo  [photo]         │
│ "2022 Porsche Taycan" — waiting for      │
│ hider to acknowledge (optional)          │
│ [ Mark curse cleared ]                   │
└──────────────────────────────────────────┘
```

Curse card anatomy (driven by the curse's effect model from 01):

| Element | Shown when | Example |
|---|---|---|
| Badges | Effect type | `Blocks questions`, `Blocks transit`, `Timed`, `Next question`, `Next 3 questions`, `Rest of run`, `Penalty risk` |
| Duration timer | Timed curses | Right Turn S20/M40/L60 min; Jammed Door S0.5/M1/L3 h; Gambler's Feet; Non-Dominant Hand; Shark; Runner; Express Route; Zipped Lip; Passenger Princess; Impenetrable Fog 1 h; Landline 2 h; Plagued Word S1/M1/L2 h; Seabird auto-clear S30/M45/L60 min. Pauses during pause/rest. |
| Cooldown timers | Repeated-attempt curses | Jammed Door per-doorway cooldown (seekers add a named doorway → its own timer; all cooldowns end when the curse expires); Hangman 10 min after a loss; Oracle / Pong Champion / Mind Meld / Shrewd Critic wait between attempts. `CooldownList` component. |
| Counters | Count-based | Hangman losses (x of S1/M2/L3), Oracle streak (x of 3), Freewheeler/Void/Chasm/Overflowing Chalice/Trickster "questions remaining 2 of 3". |
| Clear checklist | Clearable curses | Evidence items with required media type. |
| Penalty button | Curses with hider bonuses | "Report: lemon fell (+45 min to hider)" — seekers must report immediately; hider can also claim. Both create a `Penalty` event with audit. |
| Dice / coin | Curses requiring rolls by seekers | Gambler's Feet, Impenetrable Fog, Jammed Door (2d6), Endless Tumble (5–6), Spotty Memory (category), Oracle (coin), Chasm. In-app roller or record physical result. |
| Interactive | Hangman (v1.x mini-game), Long Shot (station guess picker with 5:00 timer; server answers correct/incorrect; wrong → freeze timer S18/M27/L45 min), Sniper (60 s countdown, [We took the photo] → found flow). | |
| Status | All | `Active` → `Evidence submitted` → `Cleared` (by seekers) / `Expired` (timer) / `Auto-cleared` (Hangman 30 s rule, Seabird timeout) / `Disputed`. |

**Clearing:** seekers tap [Mark curse cleared] (rules: seekers must inform
the hider). Required evidence must be attached first if the clear condition is
evidence-based. Clearing immediately unblocks questions/transit and notifies
the hider. The hider can **dispute** within the run (opens a correction
thread, §5.13); disputes don't re-block automatically — humans decide (D5).

Hider variant of the same card: shows the same content plus "Evidence
received" with [👍 Looks good] / [Dispute], "Remind seekers" (sends a nudge
card), and penalty claim buttons.

#### 2.9.8 Scoreboard (Game tab)

```
┌──────────────────────────────────────────┐
│ Game                                      │
├──────────────────────────────────────────┤
│ Day 2 of 3 · ends 21:00 (3h 12m)    [⏸]  │  ← GameDayTimer + Pause
│ Hard out: Sun 18:00                       │
├──────────────────────────────────────────┤
│ SCOREBOARD — best single run wins         │
│ 1 🟦 Team Blue   3:12:40  (Run 1)    🏆   │
│ 2 🟩 Team Green  2:58:05  (Run 2)         │
│ 3 🟧 Leo         hiding… 1:42:18 + ?      │  ← live; "+ ?" = cards hidden
│                                           │
│ Runs                                      │
│ ▸ Run 1 · Team Blue · 3:12:40         ›   │
│ ▸ Run 2 · Team Green · 2:58:05        ›   │
│ ▸ Run 3 · Leo · in progress               │
│ ▸ Run 4 · Team Blue · upcoming (rot. 2)   │
├──────────────────────────────────────────┤
│ ▸ Players & devices (1 warning)       ›   │
│ ▸ Question history                    ›   │
│ ▸ Room settings                       ›   │
│ ▸ Corrections & audit log             ›   │
│ ▸ Rules quick reference               ›   │
│ [ Pause game ]                            │
└──────────────────────────────────────────┘
```

Score for a finished run expands to the breakdown (§5.12). Ties show the same
rank with "Tie" badge (tie-break rule: open question).

#### 2.9.9 Lobby

```
┌──────────────────────────────────────────┐
│ ‹ Games   Zürich Weekend          ⚙ Edit │
├──────────────────────────────────────────┤
│ 🗺 Zürich S-Bahn v3 · Medium · metric     │
│ 2 rotations · Expansion on   Map rules › │
│ Sat 09:00–21:00, Sun 09:00–18:00          │
│ (Zurich time)                             │
├──────────────────────────────────────────┤
│ Invite friends                            │
│ [ Share link ]  [ QR ]   Code: K7P-2QM   │
├──────────────────────────────────────────┤
│ Offline map · 182 MB                      │
│ ▓▓▓▓▓▓▓░░░ 68% · on Wi-Fi   [Pause]       │
│ Needed for trains and tunnels.            │
├──────────────────────────────────────────┤
│ Teams                       [+ Team] [⇄] │
│ ┌─────────────┐ ┌─────────────┐          │
│ │ 🟦 Blue     │ │ 🟩 Green    │          │
│ │ ● Mia ✓     │ │ ● Leo ⚠     │          │
│ │ ● Sam ✓     │ │ ● Ana ✓     │          │
│ └─────────────┘ └─────────────┘          │
│ Not in a team: ● Kai                      │
├──────────────────────────────────────────┤
│ Ready to start?                           │
│ ✓ Someone owns the game (Mia)             │
│ ✓ Someone owns Expansion Pack 1 (Sam)     │
│ ⚠ Leo: precise location is off         ›  │
│ ⚠ Kai: not in a team                  ›   │
│ ✓ Everyone has notifications on           │
│ ⚠ 2 players: offline map not ready    ›   │
├──────────────────────────────────────────┤
│ [ I'm ready ]          [ Start game ]    │  ← Start: host only; disabled
└──────────────────────────────────────────┘    with reason until checks pass
```

#### 2.9.10 Map editor (web desktop)

```
┌───────────────────────────────────────────────────────────────────────────┐
│ ‹ Maps   Zürich S-Bahn (draft)            Saved 12:03   [Preview] [Publish]│
├──────────────┬────────────────────────────────────────────┬───────────────┤
│ 1 Basics   ✓ │                                            │ Stations      │
│ 2 Borders  ✓ │                MAP CANVAS                  │ 312 included  │
│ 3 Exclusions │  ┌──────── border polygon ────────┐        │  14 excluded  │
│ 4 Transit  ✓ │  │   ● ● ●   ●  ●                 │        │ Recommended:  │
│ 5 Stations ● │  │ ● ●  ▒▒▒ excluded zone  ●      │        │ Medium (100–  │
│ 6 Places     │  │   ●  ●   ●   ●    ●  ●         │        │ 500 stations) │
│ 7 Divisions  │  └────────────────────────────────┘        │───────────────│
│ 8 Review     │ [✎ draw] [◯ circle] [⬚ rect] [⤓ import]    │ ▸ Zürich HB   │
│              │                                            │ ▸ Stadelhofen │
│              │                                            │ ▸ Enge  ✕ excl│
└──────────────┴────────────────────────────────────────────┴───────────────┘
```

Detailed editor behaviour is owned by 02; this section only fixes the step
structure and layout (§4.1).

---

## 3. Onboarding

Goal: a new user is in a lobby within 60 seconds of tapping an invite link,
and an owner of the game is unlocked within 2 minutes of installing. Every
step asks for the minimum, and permission prompts appear only when the
feature that needs them is about to be used.

```mermaid
flowchart TD
  W[Welcome] --> S{Sign-in method}
  S -->|Apple / Google| SOC[OS auth sheet]
  S -->|Email| E[Email] --> EC[Email code<br/>required: verifies email] --> PK[Create passkey]
  SOC --> C{Provider gave a usable email?}
  PK --> N
  C -->|no, rare| AC[Add email] --> EC2[Email code] --> N
  C -->|yes| N[Display name + optional photo]
  N --> INV{Came from invite?}
  INV -->|yes| LOB[Lobby<br/>unlock offered later]
  INV -->|no| OWN{Do you own the game?}
  OWN -->|Yes| CH[Page/line/word challenge] --> OK[Unlocked] --> EXP{Own Expansion Pack 1?}
  EXP -->|Yes| CH2[Expansion challenge] --> HOME[Games]
  EXP -->|No / later| HOME
  OWN -->|No / not with me| SKIP[What's locked explanation] --> HOME
```

### 3.1 Sign-up options

| Method | Flow | Sign-in credential | Contact credential |
|---|---|---|---|
| **Sign in with Apple** | Native `ASAuthorization` on iOS; JS SDK on web/Android. | Apple ID | Email (possibly private relay — acceptable). |
| **Sign in with Google** | Credential Manager on Android; Google Identity Services on web; native SDK on iOS. | Google account | Email. |
| **Email + passkey** | Email → 6-digit one-time code (**required**: the account exists but can't be used until the email is verified, V2-7) → "Create a passkey" (platform passkey APIs). Only if the device can't create a passkey does the account fall back to email-code sign-in until one is added (P2 nags once per week). | Passkey | Email (verified). |
| ~~Phone + SMS~~ | **Not in v1** (V2-7, SMS cost). Reserved for later: the method list, the Account page and the screen IDs A7/A8 leave room for it, and the contact model allows a phone number as an additional contact credential. | — | — |

- Ordering: Apple first on iOS (App Store guideline 4.8 parity), Google first
  on Android, Email below a divider; web shows all three equally.
- Returning users on a known device: passkey autofill (conditional UI) on the
  email field; "Continue as Mia" one-tap where the platform supports it.
- **Recovery:** lost all passkeys → "Use a code instead" → email code → create
  a new passkey. Email codes are never a permanent sign-in method when the
  device supports passkeys.
- Account linking lives in Profile → Account (P2); it is never forced during
  onboarding. Accounts are never linked automatically (PLAN.md decision 10).
- Emails sent (verification code, sign-in code, new passkey added, email
  changed, account deleted) are catalog messages like everything else (§12).

### 3.2 Profile

Single screen: display name (required; prefilled from social; shown to other
players), optional photo (camera, library, or generated initials avatar).
Copy: "This is what other players see. You can change it any time." No date
of birth, no gender, no location, no contacts import.

### 3.3 Guided unlock

**Do you own the game?** — two large choices with product imagery:

- **"Yes, I have it with me"** → challenge.
- **"No, or not with me right now"** → skip explanation.

**Challenge screen (A12):**

```
┌──────────────────────────────────────────┐
│ ‹                                         │
│ Prove you own the game                    │
│                                          │
│ Grab your Hide and Seek **Rulebook**.     │
│                                          │
│   Page  14    Line  6    Word  3          │
│                                          │
│ [illustration: page with lines counted,  │
│  heading highlighted as line 1]          │
│ Count lines from the top of the page,    │
│ including headings. Skip page numbers.   │
│                                          │
│ Word  [ ______________ ]                  │
│                                          │
│ [ Check ]                                │
│ Different page please ›                   │
│ Why do we ask? ›                          │
└──────────────────────────────────────────┘
```

- The server chooses the item (Rulebook / Investigation book / a specific card)
  and the coordinates from the challenge bank **supplied by the product
  owner** (V2-8); the client never has the answer. Each imported challenge
  carries its counting convention as a reference to a catalog message (e.g.
  `unlock.convention.headingsCount`) and an illustration id, so the caption is
  reviewed copy, not free text in the bank.
- Matching is case- and diacritics-insensitive and ignores surrounding
  punctuation (server-side).
- "Different page please" draws a new challenge (limited per day; counts as
  an attempt). After repeated failures the screen shows a server-driven
  cooldown ("Try again in 14:52") and a help link (e.g. "Different
  edition? Contact us").
- Success screen lists what's unlocked: "Create player maps · Create rooms ·
  Start games for your friends · Full card and question reference" and offers
  the expansion challenge if they own Expansion Pack 1.

**Skip explanation (A13b):** a plain list.

| Without unlocking you can | You can't (yet) |
|---|---|
| Join rooms your friends create (invite link, QR, code) | Create player maps |
| Play every role: hide, seek, ask, answer, cast curses | Create rooms |
| Chat, see the map, get notifications | Start a game unless someone in the room has unlocked |
| Read the Quickstart and glossary; read every rule, question and card used by a game you're in | Read the full rulebook and card reference outside a game (§1.1) |
| | Enable Expansion Pack 1 in your own rooms |

"You can unlock any time from Profile → Unlocks, or from any locked screen."

**Expansion unlock later:** Profile → Unlocks → "Expansion Pack 1 —
Unlock" → same challenge UI pointed at expansion materials. Also surfaced
contextually: in Create room, the "Expansion Pack 1" toggle shows a lock with
"Unlock" if the creator doesn't own it **and** no lobby member does (members
can unlock from the lobby's readiness row "Someone must own Expansion Pack 1 ›").

**Locked user creating a room (D10 decision):** a locked user **cannot**
create rooms. Rationale: rooms are pre-game features per the product owner,
and the rule "a game can start only if ≥1 player owns it" is already the
looser check for playing. Workaround offered in the lock state: "Ask a friend
who owns the game to create the room — you can be the host later" (host
transfer in Room settings; the host can transfer to anyone, locked or not).
The same applies to player maps: locked users can view maps shared with them
but cannot create or fork maps. Decided (PLAN.md R2).

### 3.4 Permission priming (just-in-time)

Each permission has a primer (A14) — a sheet with an illustration, one-line
why, what we never do, and [Continue] that triggers the OS prompt. A denied
permission is never re-prompted automatically; the relevant readiness row
shows "Fix" which deep-links to OS settings.

| Permission | When primed | Primer copy (summary) | Platform notes |
|---|---|---|---|
| **Notifications** | On first joining or creating a room (lobby) — not during onboarding. | "Questions have a 5-minute deadline. Notifications tell you when it's your turn, when a question arrives and when a curse hits." | iOS: request `.alert, .sound, .badge, .timeSensitive` (time-sensitive entitlement). Android 13+: `POST_NOTIFICATIONS`. Web: `Notification.requestPermission()` from a user gesture; on **iOS Safari** web push only works for installed PWAs (iOS 16.4+) → show A15 install guide first. |
| **Location — while using** (the only location prompt) | In the lobby when the player taps "I'm ready" (readiness requires it). | "Seekers' locations are shared with the hider — that's the tracker the rules require. When you hide, your location only goes to our server, which uses it to work out the answers to questions; seekers never see it. **It keeps sharing with the screen off during your runs, like live location in a chat app, and stops by itself at pauses, rest periods and the end of the game.** Choose **Allow While Using App** and keep **Precise** on." | iOS: one *When In Use* request through a `CLServiceSession` with a full-accuracy purpose key (05 §8.1). **No *Always* request, no second primer.** Android: `ACCESS_FINE_LOCATION` (explain "Precise" is needed for radar/thermometer). **No `ACCESS_BACKGROUND_LOCATION`.** Web: `geolocation.watchPosition` prompt. |
| **Location — sharing during your run** (native; an explainer, no OS prompt) | The first time a run starts for this player (hiding period or seeking start), as a short `CoachMark` sheet. The app is in the foreground at that moment, which iOS and Android need to start background sharing. | "You're sharing your location for this run. You'll see a blue location indicator (iOS) / a 'Sharing location' notification (Android) and the run on your Lock Screen. You can put your phone away. **Don't close the app from the app switcher**: that stops sharing until you open it again." | iOS: starts the background activity session + run Live Activity. Android: starts the `location` foreground service with its ongoing notification. If sharing stops (force-quit, reboot), N34 "tap to resume" arrives and one tap restarts it. Android: battery-optimization exemption is offered only after gaps are detected on OEMs known to kill services (Samsung, Xiaomi, Huawei; dontkillmyapp-style list). |
| **Location — web limitations** | Readiness row on web clients. | "On the web, your location is only shared while this page is open and your screen is on. For seeking, install the app or keep this tab in front." Offers: keep-awake toggle (Screen Wake Lock API), "Get the app" link. | Web seekers are allowed (readiness shows ⚠ not ✗) — host decides whether to start. |
| **Camera / photos** | First time a photo is needed (answer photo, curse evidence, avatar). | "To take the photo for this question." | OS default prompts; library access via picker (no full library permission needed on iOS/Android 13+). |
| **Motion & fitness** (optional, v1.x) | When enabling better on-transit detection. | "Helps detect when you're on a train (for end game and curse checks)." | iOS `CMMotionActivityManager`; Android Activity Recognition. |

**Web push & PWA install prompt:** on Android/desktop Chromium, show the
install prompt (`beforeinstallprompt`) in the lobby as a secondary row "Install
for faster access". On iOS Safari, the notifications row shows "Add to Home
Screen to get notifications" → A15 guide; after the user opens the installed
PWA, the row turns into the normal notifications primer.

---

## 4. Pre-game flows

### 4.1 Create / edit a player map (summary)

The editor is owned by 02_maps; the layout here fixes the steps so the UX is
consistent. Desktop web is the primary authoring surface; native/mobile web
offer preview and light edits.

| Step | User does | Guidance shown |
|---|---|---|
| 1 Basics | Name, description, home region (search a place), default time zone (from the region), suggested units (from the author's locale; rooms choose their own, V2-2). | "Pick the area your group will play in." |
| 2 Borders | Draw polygon / circle / rectangle, or pick an administrative boundary (country/state/city), or import GeoJSON/KML (e.g. from Google My Maps). | Rule: "All players must use exactly the same borders." Area display in both units (as text, not as rule values). |
| 3 Exclusions | Draw zones nobody should enter (safety, private land, water). | Rule: "Only include areas where all players feel safe." |
| 4 Transit | Choose systems/modes (from GTFS feeds / OSM networks found in the area): trains, trams, metro, bus, ferry. Optional "cars/on foot (street terminus)" mode if supported (D3). | Live station count vs size recommendation (S 30–100, M 100–500, L 500+) and the rulebook tip about layering buses on small metros. |
| 5 Stations | Review list + map; include/exclude; merge duplicates; set the display name. | "The names here are the official names in games on this map — 'Station name's length' counts these characters." Warnings: stations outside borders, inside exclusions, duplicate names. |
| 6 Places | Per POI category used by questions and curses (airports, parks, museums, water bodies, …): the category **definition** players will see (02 provides the default definition and data rules; the author can add a note), a **review queue** of ambiguous POIs (accept/reject, one tap each, with keyboard shortcuts), add/remove individual POIs, mark categories "not present on this map" (questions then return null). | "This map is the referee (V2-1). Whatever is listed here is what counts — players will see these definitions in Map rules." Progress: "Museums: 41 included · 3 to review". |
| 7 Divisions | Map admin levels 1–4 to local names (e.g. canton/district/municipality/—); preview. | Rule examples (US states/counties…). |
| 8 Review | Validation summary (including "unreviewed POIs block publishing"), recommended size, deck notes (e.g. "No bridges found → consider removing Bridge Troll"; "Limited Street View coverage → consider removing Unguided Tourist"), a preview of the **Map rules** page exactly as players will see it, publish. | Publishing creates an immutable version; only published versions can be used by rooms. |

States: Draft / Published / Archived. A room pins one published version;
editing produces a new version and never changes a pinned one. The room host
can move the room to the newest version until the game starts (Room settings;
resets readiness and offline packs). Detailed editor UX and the review-queue
design are owned by 02.

### 4.2 Create room (stepper, L1)

Entry: Games → [Create room], or Map detail → [Create room with this map].
Desktop web: single page with sections; mobile: 5-step stepper with a sticky
summary.

**Step 1 — Map.** Pick from My maps / Shared with me / Templates. Shows the
map's recommended size, the version that will be pinned ("v3, published
12 Dec") and the offline pack size per game size.

**Step 2 — Size & units.**

```
┌──────────────────────────────────────────┐
│ Game size                                │
│ ( ) Small   town / part of a big city    │
│             4–8 hours · 30-min hiding    │
│             period · 500 m zones         │
│ (●) Medium  major city / metro area      │
│             ~1 day · 60-min hiding       │
│             period · 500 m zones         │
│ ( ) Large   region / country             │
│             2–4 days · 180-min hiding    │
│             period · 1 km zones          │
│ ⓘ Your map has 312 stations — the rules  │
│   suggest Medium (100–500).              │
│ What changes with size? ›                │
├──────────────────────────────────────────┤
│ Units   (●) Metric   ( ) Imperial         │
│ ⓘ The rules use different distances per   │
│   unit system (e.g. radar 500 m vs ¼ mi). │
│   Everyone in this game sees these units  │
│   everywhere — there's no personal        │
│   override.                               │
└──────────────────────────────────────────┘
```

Units default to the creator's locale (imperial for en-US, metric otherwise).
After the room is created, units are a **room setting only** (V2-2). Every
screen, notification, email and rule snippet in this room's context renders
the room's value set. No screen in a game offers a unit toggle.

"What changes with size?" opens a comparison sheet: hiding period, zone
radius, photo deadline (10/10/20 min), question availability (no tentacles in
S; thermometer/photo lists), time bonus and curse values, Move duration
(10/20/60 min). Zone radius and every other value shown in the chosen units'
value set (D8).

**Step 3 — Rules & deck.**

| Setting | Control | Default | Notes |
|---|---|---|---|
| Rotations (hiding runs per team) | Stepper 1–5 | 1 | Copy: "The rules recommend hiding once each. Only your best run counts." |
| Expansion Pack 1 | Toggle | Off; On if creator unlocked it | Locked if nobody in room unlocked (re-checked at start). |
| Deck customization | Page: list of every card type with count steppers and include/exclude toggles; grouped Time bonuses / Powerups / Curses; live ratio bar vs recommended 50% / 25% / 25%. Quick filters: "Costs money" (Egg Partner, Impressionable Consumer, Anonymous Benefactor, Post Office…), "Needs Street View" (Unguided Tourist), "Needs bridges" (Bridge Troll), "Not for younger players". Map-driven suggestions from step 8 of the map. Custom cards (blank cards): **v2**. | Standard deck | |
| Announce end game to seekers (`announceEndGameToSeekers`) | Toggle | **Off** | Rules don't require it and it leaks "a seeker is in the zone" (01 Q-RULE-5). When on: system card + N23. |
| In-app dice | Toggle | On | Physical results can always be recorded. |
| Require offline map pack | Toggle | Off (⚠ warning only) | When on, "offline map ready" becomes a blocking readiness check for native players (§4.5). |
| Late joining | Toggle | Off | v2. |

Removed in revision 2: "Agreed maps app" (V2-1: the map is the referee),
"Hiding clock starts" (V2-3: fixed, hiding time starts when seeking starts),
and "App hints for the hider" (V2-1: answers are computed, not hinted).

Settings screens only list things the host can change. Fixed rules are not
shown here as read-only rows. They appear where players need them instead:

- **No Google Street View for research:** in the lobby's "Before you start"
  rules summary, in the Rules tab, and as one line on the seekers' ask-question
  sheet.
- **The map decides answers (V2-1):** the map name and version on the room
  summary in step 1, the lobby, and the Map rules screen (G37).

**Step 4 — Schedule.**

```
┌──────────────────────────────────────────┐
│ Schedule                    Europe/Zurich│
│ Game days                                │
│ ▸ Sat 14 Jun   09:00 → 21:00        ✎ ✕  │
│ ▸ Sun 15 Jun   09:00 → 18:00        ✎ ✕  │
│ [+ Add game day]                          │
│ Rest: Sat 21:00 → Sun 09:00 (12 h) ✓      │
│ ⓘ The rules recommend at least 10 hours   │
│   of rest.                                │
├──────────────────────────────────────────┤
│ Hard out (optional)                       │
│ [✓] Game ends Sun 15 Jun 18:00 at latest  │
│ "The game ends when all runs are done or  │
│  this time is reached, whichever first."  │
└──────────────────────────────────────────┘
```

- Single-day games may skip game days ("Play now, no schedule"); the game
  then has one open-ended game day until the hard out (if set).
- Rest periods are derived as gaps between game days; < 10 h shows a warning,
  not an error. Rest length is the exact duration between the two zoned
  times, so a DST change inside a rest period shows correctly ("11 h — clocks
  go back tonight").
- **Room time zone** (`Select`, searchable IANA zones) defaults to the map's
  default zone. Every game-day start/end and the hard out are entered and
  stored as `Temporal.ZonedDateTime` in that zone (V2-4; e.g.
  `2026-06-14T09:00:00+02:00[Europe/Zurich]`). Display rules: §8.6.
- Entering a wall time that doesn't exist or is ambiguous on a DST day
  (02:30 on the spring-forward night) shows an inline error / a choice
  ("02:30 happens twice — first or second?"), never a silent shift.

**Step 5 — Review & create.** Summary cards with edit links → [Create room]
→ Lobby with the Invite sheet open.

### 4.3 Invite

- **Link:** `https://<app-domain>/join/<token>`, anonymous, revocable ("Reset
  link" invalidates the old one). Share via OS share sheet (native), Web Share
  API (mobile web), or copy (desktop). Share text is generic: "Join my Jet Lag
  Hide and Seek game: <link>" (no map name or date to keep the link
  anonymous; the host can add their own message in the share sheet).
- **QR code:** full-screen display mode for in-person gathering (brightness
  boost on native, "Tap to close"). Scanning with the system camera opens the
  universal link; scanning in-app via H2.
- **Join by code:** 6-character code without ambiguous characters (no 0/O,
  1/I/L), displayed as `K7P-2QM`; entered on H2.
- Invites are valid until the game starts (late join v2); max players per room
  configurable server-side (default 12).

### 4.4 Lobby (L2)

Teams form, settings are visible, readiness is checked; the host starts.

**Teams board.** Players appear as `PlayerRow`s (compact); unassigned players are in a
tray. Interactions: drag-and-drop on all platforms (long-press to lift on
touch), plus a non-drag alternative for accessibility ("Move to team ▸"). Host
can [Shuffle into teams] (choose team count/size) and rename/recolor teams.
A team of one is a solo player. The board shows the rulebook guidance when
>4 players are solo.

**Before you start.** A short rules card for everyone (not settings): the
map and version that decides answers (links to Map rules, G37), no Google
Street View for research, size and units, and the hiding order (random at
start). Each line links to the matching Rules article.

**Readiness checks** (each row → L6 detail with "Fix"):

| Check | Level | Blocks start? |
|---|---|---|
| ≥ 2 teams with ≥ 1 player each, no unassigned players | Room | Yes |
| ≥ 1 member with base-game unlock | Room | Yes |
| If expansion enabled: ≥ 1 member with expansion unlock | Room | Yes (or disable expansion) |
| Map published and valid; schedule valid (first game day not in the past, hard out after start) | Room | Yes |
| Each player tapped "I'm ready" | Player | Yes (host may "Start without Kai" which removes or benches the player — confirm dialog) |
| Notifications allowed | Player | No (⚠) |
| Location: native "While using" + Precise | Player | No (⚠ "Approximate location: answers can't be computed for you" when Precise is off) |
| Location: web client | Player | No (⚠ explained) |
| Location: denied | Player | Yes for that player (a seeker must run a tracker; rules) — host can override with confirm "Use an external tracker instead (e.g. Find My)", which records the override |
| App version supported | Player | Yes (prompts update) |
| Offline map pack downloaded and verified for the pinned map version (§4.5) | Player | No (⚠) by default; Yes for native players if the room requires it. Web players: ⚠ with "limited offline support on the web" |
| Map version pinned is the one everyone has cached (bundle) | Player | Yes (auto-fixes: downloads the ≤ 6 MB bundle) |
| Everyone at the starting location (optional: app shows cluster radius) | Room | No (info) |

**Start.** Host taps [Start game] → confirm sheet ("Hiding order will be
randomized. The first hiding period starts immediately / at the first game
day start 09:00.") → L7 start sequence for everyone: hiding order reveal
(server RNG, auditable seed shown in Corrections & audit log) → role
transitions ("You're hiding first — your 60-minute hiding period starts now" /
"Team Blue hides first — stay at the start, turn on your tracker").

If the start time is in the future (scheduled first game day), the lobby
switches to a "Starts Sat 09:00 (Zurich time) · in 13:42:10" countdown; the
first game day then starts by the game-day start rule (§8.3: host, or one
confirmation per team). The hiding order is revealed at start, not before
(prevents pre-planning; open question).

### 4.5 Offline map pack (lobby)

Offline map packs for the whole player map are in v1 (V2-5). The lobby is
where players get them, because that is usually the last time they have good
Wi-Fi. The data side (what a pack contains, zoom levels, storage backends) is
owned by 02 §7.4. This is the UX.

`OfflinePackManager` card in the lobby (L2), also in Game tab and P9:

| State | Card shows | Actions |
|---|---|---|
| Not downloaded | "Offline map · 182 MB · Zürich S-Bahn v3 (Medium)". "Needed when you lose signal on trains, in tunnels and in the countryside." Free space on device ("You have 3.1 GB free"). | [Download] (on cellular: "You're on mobile data — download anyway?" default suggestion: "Wait for Wi-Fi" which auto-starts on Wi-Fi) |
| Downloading | Progress bar, MB of MB, speed, "on Wi-Fi"/"on mobile data". Survives app backgrounding (native background download; web: while the tab is open, resumes on return). | [Pause] [Cancel] |
| Paused / waiting for Wi-Fi | "Paused at 68% — continues on Wi-Fi". | [Resume now] |
| Verifying | "Checking the download…" (integrity + version match against the pinned map version). | — |
| Ready | "✓ Offline map ready · checked 2 min ago". Optional [Test offline] runs a self-check that renders the map and the station layer from local files only and reports "Map works without a connection ✓". | [Delete] (in P9) |
| Out of date | The host changed the pinned version: "The room now uses v4 — update your offline map (+12 MB)". Delta download where 02 supports it. | [Update] |
| Not enough space | "Needs 182 MB, you have 90 MB free." | [Manage storage] → P9 |
| Web | Downloads into browser storage after requesting persistent storage. If the browser refuses persistence (or on iOS Safari without the installed PWA): ⚠ "Your browser may delete offline maps. Install the app for reliable offline use." | [Get the app] |

- Readiness (§4.4) shows a per-player row; the host sees who is not ready
  and can [Nudge].
- The game shell shows a one-time `Banner` at game start for anyone without a
  pack: "No offline map — the map needs a connection. Download now (on
  Wi-Fi)?"
- Packs are kept until the game ends, then the Past-game page offers
  [Delete offline map (182 MB)]; P9 lists all packs.
- The map bundle (≤ 6 MB: stations, POIs, divisions, Map rules) is always
  cached on joining. That alone keeps Map rules, the "This question uses"
  block, seeker elimination and the hider's local answer computation working
  offline, even without the full pack. The exceptions are questions that need
  street, coastline or division geometry; those layers are in the full pack
  (02 §7.4).

---

## 5. In-game flows

All flows below are intents validated by the server (D4). Every button that
submits an intent shows its delivery state (§9.2): online it shows "Sending…"
and stays disabled until the server confirms or rejects. Offline it follows
the offline matrix: the item either appears optimistically, or as queued with
a `DeliveryStatus` badge, or the button is disabled with the reason.
Rejections show the catalog message for the server's error code in-line
(e.g. `error.question.pending` → "A question is already pending").

### 5.1 Run lifecycle overview

```mermaid
stateDiagram-v2
  [*] --> Planning: game start (run 1: no planning wait) / previous run found
  Planning --> HidingPeriod: 10 min elapsed or new hider taps "Start hiding period"
  HidingPeriod --> Seeking: hiding period ends (S30/M60/L180 min)
  Seeking --> MoveWindow: hider plays Move
  MoveWindow --> Seeking: move timer ends (S10/M20/L60 min)
  Seeking --> EndGame: server detects seekers in zone & off transit (or hider declares)
  EndGame --> Found: found confirmed (or 2 min without dispute)
  Seeking --> Found: found before end game started (edge)
  Found --> RunSummary
  RunSummary --> Planning: more runs remain
  RunSummary --> GameOver: last run or hard out reached
  note right of Seeking: Pause / rest period can interrupt any timed state
  note left of HidingPeriod: hider clock NOT running (V2-3)
```

**Hiding time (V2-3).** The hider clock (`RunClock`) starts at the exact
moment the hiding period ends and seeking starts. It never includes the
hiding period, and no setting changes that. Everywhere the run clock appears
during the hiding period (status sheet, scoreboard, `ReturnToGameBar`, Android
ongoing notification), it shows "0:00 · starts when seeking starts (in
42:18)" instead of a running time.

### 5.2 Round start and hiding period

**Hider team (Map tab in "hiding period" mode):**

- Full-width countdown in the status sheet: "Hiding period · 42:18 left ·
  Get to any station on the map". Below it: "Your hiding time starts when
  this ends."
- Map shows valid stations (from the player map), borders, exclusions, and
  the seekers' live positions (they are at the start). Zone radius preview
  around a tapped station ("Your zone would be 500 m around Enge") with
  [Declare this station] — changeable until the hiding period ends; the last
  declared station is locked at expiry (01 §3.3).
- Hand tab shows "Your hand is empty — you'll draw cards when the seekers
  ask questions." Cards can't be played yet (no cards).
- Tips card (dismissible): bathroom in zone, food, battery (from General tips).
- At 10 / 5 / 1 min left: notifications "Hiding period ends in 5 min — be at
  a station".

**Seeker side:**

- Status sheet: "Team Blue is hiding · 42:18 until you can start seeking".
  Checklist: "Your tracker is on ● (app sharing)", "Stay at the start",
  "Questions open when the hiding period ends".
- [+ Ask question] disabled with reason "Hiding period".
- Map shows own side, borders, stations; no hider info.
- Feed and Seekers channel available for planning.

**Hiding period ends → confirm station (hider, blocking sheet G21):**

```
┌──────────────────────────────────────────┐
│ Hiding period over — where are you?      │
├──────────────────────────────────────────┤
│ Based on your location at 10:00:00:      │
│ (●) Enge                  80 m            │
│ ( ) Rietberg              410 m           │
│ ( ) Tunnelstrasse         460 m           │
│ ( ) Search all stations…                  │
├──────────────────────────────────────────┤
│ [map: zone 500 m around Enge, you ●]     │
│ Your zone: 500 m around Enge.             │
│ You must stay inside it for the run.      │
│        [ Confirm Enge ]                   │
└──────────────────────────────────────────┘
```

- If the hider declared a station during the hiding period, it is locked at
  expiry; the sheet just shows it ("Your zone: 500 m around Enge") and warns
  privately if the hider's GPS is > 150 m away (01 §3.3).
- **Offline at hiding-period end** (e.g. on a train): the sheet works from
  the cached station list and the device's own GPS. The confirm intent is
  queued with the location sample attached and is very visibly "Not delivered"
  (§9.4). Seekers meanwhile see "Hider is confirming their station".
- If none was declared, the server snapshots the hider's location at the exact
  hiding-period end and ranks stations by distance; the hider declares one
  (rules: the zone is centered on *your* chosen station even if others are
  inside it). No auto-lock.
- Seeking starts for the seekers at hiding-period end regardless; while the
  station is undeclared seekers can't ask yet ("Hider is confirming their
  station — questions open in ≤ 5:00"); after 5 minutes they may ask anyway
  and the hider answers from their current position (01 E-1). The hider gets
  a 2-minute nudge ("Seekers have started — confirm your station").
- The member who confirms becomes the team's `isLocationAnchor` (01 E-17).
- If the hider is far from any station (e.g. still on a train), the sheet
  says "You're not at a station" and lists the nearest ones; the rules aren't
  explicit about this case (open question), so the app records the hider's
  choice and position, with an audit entry.
- Seekers get: notification + full-screen-lite banner "Seeking has started —
  ask your first question".

### 5.3 Asking a question (seekers)

1. [+ Ask question] (status sheet / FAB / `A`) → G5 step 1 categories →
   step 2 questions → step 3 confirm (wireframes §2.9.3).
2. Server validates: no pending question, not frozen/paused/resting, question
   available in size, not banned (Drained Brain), category not disabled
   (Spotty Memory), no blocking curse active, location-checkable curse
   constraints satisfied (Plagued Word, Blind Wanderer, Rewind), required
   assertions/evidence present.
3. Question is asked → `QuestionCard` posted to Everyone with countdown,
   the ask point and "This question uses" (public seekers' side only);
   active strip updated for all; hider gets a time-sensitive push. The
   server computes the answer immediately from the hider's latest fix and
   keeps it ready for the hider's review (§2.9.4); seekers never receive it
   before the hider sends.
3a. **Offline asker:** the question is queued with its ask point and the
   time of tapping (§9.2). The card shows "Not asked yet — waiting for
   connection" to the asker and their device's teammates only (others can't
   see it until it arrives). The hider's deadline starts at server receipt.
   On arrival the server validates against the then-current state. If another
   question got there first, or a curse now blocks asking, the queued
   question is rejected with the reason and nothing is spent.
4. Soft lock among seekers: when one seeker opens step 3, others see
   "Mia is asking a question…" in the status sheet (prevents double-asks;
   the server rejects the second anyway).
5. **Spotty Memory:** after each question is asked, the seeker who asked
   sees "Roll for the disabled category" (in-app d6 or record physical; small
   games re-roll a 6). The roll mapping to categories is set once when the
   curse is first resolved ("Assign die numbers to categories" step with a
   default mapping).
6. **Void / Chasm:** when a question is asked while one is active, a die
   roll card appears (Void: the hider rolls; Chasm: the seekers roll); 1–4
   triggers auto-veto / auto-randomize. Counter on the curse card decrements.

### 5.4 Thermometer (two-phase)

1. Seeker picks Thermometer → distance (S: 1 km/5 km or ½ mi/3 mi; M adds
   15 km/10 mi; L adds 75 km/50 mi) → [Start thermometer]. The app captures
   the start pin (GPS) and posts "Thermometer started (5 km) 📍" to Everyone
   so the hider is informed, as the rules require.
2. Active strip shows `ThermometerTracker`: "3.2 / 5 km as the crow flies".
3. When the distance is reached: notification to the asking seeker "You've
   traveled 5 km — finish the thermometer". [Finish & ask] captures the end
   pin and asks the question; the 5-minute deadline starts now.
4. [Finish & ask] before the distance is reached → warning "You've only
   traveled 3.2 km" and disabled (override allowed only if GPS accuracy is
   poor, with an audit note).
5. [Cancel thermometer] available until finished; no cost.
6. Whether other questions can be asked while a thermometer is in progress is
   not specified by the rules — **default: yes, a thermometer in progress is
   not a pending question** (open question). Only one thermometer in
   progress at a time.

### 5.5 Questions tab (seekers)

- Top: `SegmentedControl` [Ask] [History].
- **Ask:** the same catalog as the ask sheet, browsable without starting a
  flow, with per-question status: available / asked ×n (next cost ×n+1) /
  banned / not in size / "none on this map" (category empty on the pinned map
  → the answer would be null). Each question has an info button opening a
  `RulesSnippet` sheet with the clarification text from the rulebook (e.g. golf
  course: "Miniature golf does not count") **and** the category's Map rules
  entry for this map (e.g. "Golf courses on this map: 9 · outdoor courses
  only; mini-golf and driving ranges excluded").
- **History:** see §6.5.

### 5.6 Answering (hider)

Covered by §2.9.4. Sequence (computed categories; photo questions skip the
compute step):

```mermaid
sequenceDiagram
  participant S as Seeker
  participant Srv as Server
  participant H as Hider
  S->>Srv: ask(question, params, askPoint)
  Srv->>Srv: compute answer from pinned map + hider anchor fix
  Srv-->>H: push (time-sensitive) + feed card + computed answer & explanation (hider only)
  Srv-->>S: feed card "awaiting answer" (deadline T)
  H->>H: review (map visual), recompute locally as the fix updates
  H->>Srv: send(mode=computed | asserted | trickster, locationSample, clientTime)
  Srv->>Srv: re-derive computed answer from locationSample, receipt time = answer time
  alt received before deadline
    Srv-->>S: answer card + push (asserted-for-location answers flagged)
    Srv-->>H: delivered receipt + draw N (server RNG) → picker
    H->>Srv: keep(cards)
  else received after deadline (incl. queued offline)
    Note over Srv: hider clock paused from T until receipt
    Srv-->>S: answer card + push
    Srv-->>H: delivered receipt + "no cards for this question"
  end
```

**Photo answer capture** (`PhotoCapture`, native camera where available):
default lens, zoom locked per requirement, aspect ratio locked to the
device's normal ratio, overlay guides where the requirement is geometric
("top ⅓" guide line, "both sides of the building"). The requirements
checklist must be ticked before [Send].

**Photo answers and slow uploads.** A photo answer is two parts: the small
answer intent, which carries the photo's content hash and dimensions, and the
photo upload, which is resumable. The answer counts as **received when the
intent arrives**, as long as the photo with that hash then finishes uploading
(the hash stops anyone from swapping the photo later). Seekers immediately see
"Photo answer received — image arriving (40%)". If the upload never completes
before the run ends, the answer is treated as "photo lost" and a correction
can resolve it (§5.13). 01 (SendAnswer) and 05 §3.4 agree on this. The
point is that a weak signal costs the hider bytes, not their deadline, while
R9 (server receipt time) still holds for the decision itself.

### 5.7 Draw & keep and hand management

- Draw & keep: §2.9.5.
- **Hand tab (G11):**

```
┌──────────────────────────────────────────┐
│ Hand                     5 / 6   Deck 61 │
├──────────────────────────────────────────┤
│ Time bonuses        +6m  +3m  +12m       │
│   = +21 min if the run ended now         │
│ Powerups            [Veto] [Move]        │
│ Curses              [Right Turn ✓]       │
│                       ✓ castable         │
├──────────────────────────────────────────┤
│ Effects: Overflowing Chalice (2 left)    │
│          Hand limit 6 (+0)               │
├──────────────────────────────────────────┤
│ Hider log ›  (draws, discards, plays)    │
└──────────────────────────────────────────┘
```

- Tapping a card → G12 card detail with actions: [Play] (powerups), [Cast]
  (curses), [Discard] (any, confirm), disabled with reason where applicable
  ("Time bonuses can't be played — keep them to score").
- Hand limit meter shows the base 6 + expansions; "No limit (Open Mind /
  Sniper)" when applicable.
- **Forced discard** (G10) appears whenever the server reports hand > limit,
  from any cause (draw, Discard N draw M, Empty Mind, Sniper reward…). It
  lists the hand, requires reducing to the limit by discarding or by playing
  playable cards; it cannot be dismissed.
- Multi-person hider teams share one hand; card actions use the same soft-lock
  pattern ("Sam is casting a curse…").

### 5.8 Playing powerups

| Powerup | Flow | Seekers informed? |
|---|---|---|
| Veto | From the answer sheet only (response window). | Yes — question card shows "Vetoed". |
| Randomize | From the answer sheet only. | Yes — animated replacement on the question card. |
| Discard 1 draw 2 / Discard 2 draw 3 / Discard 3 draw 4 (exp.) | Card → [Play] → select N *other* cards to discard (disabled if not enough other cards) → draw M, keep all (picker in "keep all" mode, just reveals) → forced discard if over limit. | No. |
| Draw 1 expand 1 / Draw 2 expand 2 (exp.) | [Play] → reveal drawn card(s) → limit meter animates +1/+2 for the rest of the run. | No. |
| Duplicate | [Play] → pick a card in hand to copy → continues as that card's flow (powerup or curse; original stays in hand). At run end: if still in hand, the score screen asks "Use Duplicate as a copy of: [+12m ▾]" (default: highest bonus). | Only if it copies a curse (then it's a curse cast) or a public powerup. |
| Move | [Play] → disabled during end game → confirm dialog: "Discard your entire hand (5 cards)? Seekers will be told your current station (Enge). You'll have 20 minutes to reach a new station; your clock is paused." → [Play Move] → Move window (G32). | Yes — "Hider played Move · original station: Enge" card + push; seekers' map shows the revealed station; seekers frozen. |
| Time Trap (exp.) | [Play] → station picker (official stations only) → confirm → card leaves the hand; trap appears on everyone's map with its growing value (S+4/M+6/L+10 min every S15/M30/L60 min). When seekers visit/pass through: hider gets a prompt (app-detected from tracker, or manual) "Trigger Time Trap at Oerlikon (+18 min)?" → posts to feed. | Yes (station is public). |
| Discard Me (exp.) | Not played directly; offered inside the cast-curse cost step. | — |
| Nothing (exp.) | No actions except discard; "This card does nothing." | — |

**Move window (G32):**

- Hider: countdown "Move · 17:42 to reach a new station", stations map,
  clock shows "Paused". At the end (or earlier via [I'm at my new station]) →
  confirm-station sheet (same as G21) → new zone; seeking resumes.
- Seekers: frozen banner "Hider is moving — stay where you are and don't ask
  questions · 17:42"; Ask disabled; **curse timers keep running** (game
  clock; 01 §3.2: only the hider clock and time-trap growth pause, seekers
  freeze).
- Pending question when Move is played: allowed (01 E-3). The question's
  deadline is **frozen for the Move window** (01 Q-RULE-9); its `Countdown`
  shows "Paused · Move" and resumes afterwards; the hider may still answer
  during the window. An already overdue question stays overdue (no cards,
  01 E-36).

### 5.9 Casting curses

Covered by §2.9.6. Additional rules the UI enforces:

- **One blocking curse at a time:** while any active curse prevents asking
  questions or taking transit, *all* curse cards show "Blocked — waiting for
  the seekers to clear Curse of the Cairn" and the cast flow can't be entered.
  Several non-blocking curses can be cast back-to-back, and one blocking curse
  can be cast alongside non-blocking ones.
- **Cost-first curses (Ransom Note, Cairn):** [Start paying cost] is only
  enabled when a curse could be cast right now; once started, the card shows
  "Casting in progress" and the cast is submitted as soon as the cost is
  marked done.
- **Timed curses** start their timer at cast confirmation; timers pause
  during pauses/rest.
- **Hidden parameters** (Gilded Inquiry question, Hangman word, Soothsayer
  predictions) live only in the hider's view of the curse; at run end they are
  revealed in the summary.
- **Seventh Seal** posts a public card "Hider's time so far is doubled
  (2:10 → 4:20)". (Public because the hider's elapsed time is public.)

### 5.10 Seekers handling curses

- Push + feed card + active strip on cast; the Map status sheet lists what's
  blocking and the next step.
- Curse detail (§2.9.7): evidence submission (`EvidenceCapture`: photo,
  video, multiple photos e.g. Quill letters, Mediocre Travel Agent's three
  photos), checklists, timers, cooldowns, dice/coin, counters, penalty
  reporting, [Mark curse cleared].
- Timed curses expire automatically ("Right Turn has ended" push, low
  urgency).
- Curses affecting a specific seeker (Passenger Princess) highlight that
  seeker: "You are the passenger princess for 45:00 — no research, no maps."
- Curses affecting the app itself are shown as reminders only (Non-Dominant
  Hand, Landline): the app does not try to enforce them.
- Curses that require reporting to the hider (Data Leak: route on every
  boarding) add a quick action to the seekers' status sheet: [Report route]
  → line + destination form → posts to Everyone.
- Long Shot: station guess picker with 5:00 countdown; server compares and
  posts "Correct!" (and the hider must confirm) or starts the freeze timer.
- Sniper: 60-second full-width countdown for seekers with [We got the photo]
  → found flow with photo; on expiry the hider draws & keeps 5 and the
  hand limit is removed.
- Hide-and-Seek-ception, Mind Meld, Oracle, Pong Champion etc.: checklist +
  timers; the seekers mark them cleared.

### 5.11 End game and found

**End game start (server-detected, 01 §2.4):**

1. The server starts the end game automatically when any seeker with a
   usable fix is inside the hider's zone **and** classified off transit for
   ≥ 30 s (02 §5.4). No hider confirmation is needed. The hider gets a
   time-sensitive push (N22) and the status sheet switches to "End game has
   started — seekers are in your zone."
2. If seeker locations are missing or stale (so detection can't run), or the
   hider wants to start early, the hider starts it manually from the status
   sheet or Game tab ([Start end game], flagged as hider-declared).
3. Either way the hiding spot locks to the hider anchor's latest usable fix
   (server snapshot) → spot confirm sheet: "Your hiding spot is here (pin). It
   must be publicly accessible and within 3 m (10 ft) of a road or path **on
   this map**." The distance to the nearest mapped path is computed from the
   map ("2 m from Seeweg ✓", with the path highlighted); "publicly accessible"
   stays an honor-system checkbox. If it isn't valid, the hider goes to the
   nearest spot that is and updates it. [Confirm] / [Update spot]. The
   correction rule (one update vs nudge radius) is still open (V2-13).
4. Move, Egg Partner, Lemon Phylactery and Tiny Home become unavailable
   (disabled reason "End game").
5. If the room setting `announceEndGameToSeekers` is on (default off), seekers
   see a system card "The end game has begun" (no location info).

**Found (G23):**

- Either side can initiate: seekers [We found them!] (optional photo), or the
  hider [I've been found]. Copy reminds of the rule: "Within 1.5 m (5 ft) and
  you've spotted them."
- The other side gets a blocking confirm sheet: [Confirm] / [Not yet] (with
  reason). The hider's clock stops at the **initiation** timestamp once
  confirmed; a rejection resumes as if nothing happened (time between is not
  lost, the clock never stopped server-side until confirmation).
- **Offline:** "found" is often declared somewhere with no signal (a
  basement, a tunnel exit). Both the initiation and the confirmation are
  queued. The official initiation time is the server receipt of the first
  found intent from either side (R9). Each intent also carries its client time,
  and when the two differ by more than 1 minute the run summary offers a
  prefilled correction ("Found at 15:42:10 by Mia's phone — use this time?")
  that the other side approves (§5.13).
- Sniper success also lands here.
- Both confirm → run ends → everyone sees the Run summary.

### 5.12 Run summary (G24)

```
┌──────────────────────────────────────────┐
│ Run 2 · Team Green · FOUND                │
│ 3:28:47 total                             │
├──────────────────────────────────────────┤
│ Hiding period (not counted)   60:00       │
│ Hiding time               2:41:05         │
│  from seeking start 11:00 to found 14:25  │
│  (excl. 22 min paused, 20 min Move,       │
│   6 min overdue answers)                  │
│ Seventh Seal doubling     +0              │
│ Time bonuses in hand      +27:00          │
│   +12m  +9m  +6m                          │
│ Duplicate (copy of +12m)  +12:00          │
│ Tiny Home (+50% bonuses)  +0              │
│ 10% bonus (of 2:41:05)    +16:06          │
│ Penalty: egg cracked      +45:00          │
│ Time Trap Oerlikon        +18:00          │
├──────────────────────────────────────────┤
│ Reveal: [map: station Enge, zone, spot,   │
│  hider path (if shared)]                  │
│ Timeline: questions, curses, powerups     │
│ [ Continue to next run ]                  │
└──────────────────────────────────────────┘
```

The breakdown order and formulas are owned by 01 (D7); the screen renders
the server's breakdown line items as-is (`ScoreBreakdown` component), so the
wireframe's example numbers are illustrative. The hiding period is listed
for context with "(not counted)" so nobody wonders where the hour went
(V2-3). Hidden parameters (Gilded Inquiry question, Hangman word, Trickster
lie usage, Soothsayer) are revealed in the timeline. The timeline also shows,
for each answer, its provenance (computed / asserted-for-location /
Trickster lie) and the hider's explanation visual. Seekers can now see *why*
each answer was what it was.

### 5.13 Corrections and disputes (D5)

- Any player can open [Propose correction] from a question card, curse card,
  penalty, end-game/found time, or the Game tab.
- Types: change an answer (only for *asserted* answers, or a computed answer
  where location data is shown to have been wrong, e.g. a GPS jump. "The map
  is wrong" is not a reason, because the map is the referee; V2-1), revert a
  curse clear, add/revoke penalty, adjust a timestamp (end game, found, pause;
  prefilled from client times when an offline delivery delayed it), manual
  time adjustment.
- Approval: the other side must approve (any one member) — or host override
  with a visible "Host override" badge. Every correction posts a system card
  and an audit entry; nothing is silently edited.
- Card draws are never undone (server RNG); a mistaken discard can be
  restored via correction only if both sides approve.

### 5.14 Between runs: planning and handoff (G25 "Next run" tab)

```
┌──────────────────────────────────────────┐
│ Next run · 3 of 6                         │
│ 🟧 Leo hides next                          │
│ Planning time  07:12   [Start now]        │  ← new hider (or host) can start early
├──────────────────────────────────────────┤
│ ✓ Deck reshuffled (automatic)             │
│ ✓ Leo's location now private              │
│ ⚠ Ana: tracker sharing paused  [Fix]      │
│ ☐ Everyone at Team Green's hiding spot    │
│    (📍 revealed on map)                   │
├──────────────────────────────────────────┤
│ Hiding order                              │
│ 1 Blue ✓ 3:12:40  2 Green ✓ 3:28:47       │
│ 3 Leo ← next   4 Blue  5 Green  6 Leo     │
└──────────────────────────────────────────┘
```

- Up to 10 minutes; at 0:00 the hiding period starts automatically. The new
  hider (or host) may start early with a confirm.
- The app handles what the rules make players do manually: reshuffling the
  deck, handing it over, turning the new hider's tracker off (server stops
  broadcasting their location) and the new seekers' on.
- The next run starts from the previous hider's hiding spot (revealed on
  everyone's map).
- If a game day ends during planning, planning resumes at the next game day
  with the remaining minutes.

### 5.15 Game end and winner (G26)

- Triggered by the last run's summary, or when the hard out is reached. Hard
  out mid-run: the run ends at the hard-out time and is scored as if found at
  that moment (open question).
- Full-screen celebration: winner's avatar/team, best single run, confetti
  (reduced-motion: static). Then the Past game page: final scoreboard, all run
  summaries, feed archive, [Share result] (generated image without locations
  other than the map name).
- Ties: shared first place, explicit "Tie" (no tie-break unless 01 defines one).

### 5.16 Map rules (G37)

Because the pinned player map is the referee (V2-1), players need to see
**what counts** on this map without opening another app. Map rules is one
page per map version, generated from the published version's data and the
category definitions (02 owns the definitions and data rules). It renders
entirely from the cached map bundle, so it works offline.

**Entry points:** ask flow header and the "This question uses" block (§2.9.3),
the answer sheet (§2.9.4), every `QuestionCard` and question detail, curse
cards and the cast-curse check step when the curse refers to map features
(Water Weight, Seabird, Planespotter, Curious Explorer, Post Office, Quill,
Grass-Toucher, Bridge Troll, U-Turn, Time Trap), Questions tab info sheets,
Game tab row, Lobby header, Map detail (M2), rule articles that mention "your
mapping app" (R2).

```
┌──────────────────────────────────────────┐
│ ‹  Map rules                              │
│ Zürich S-Bahn · v3 · published 12 Dec     │
│ This map is the referee for this game.    │
│ Answers are computed from exactly this    │
│ data.                                     │
├──────────────────────────────────────────┤
│ 🔍 Search categories                       │
├──────────────────────────────────────────┤
│ TRANSIT                                   │
│ ▸ Stations (312)                          │
│ ▸ Commercial airports (1)                 │
│ ▸ Rail stations (188)                     │
│ ▸ High-speed lines (2)                    │
│ ▸ Transit lines (54)                      │
│ PLACES                                    │
│ ▾ Museums (41)                            │
│   Counts: places tagged as museums on    │
│   this map, reviewed by the map author.  │
│   Measured to: the place's map point.    │
│   Not included: galleries that sell art, │
│   closed museums.                        │
│   Author's note: "Landesmuseum counted   │
│   once, not per wing."                   │
│   [ Show all 41 on the map ]             │
│ ▸ Golf courses (9)                        │
│ ▸ Parks (220) · Zoos (1) · Aquariums (0 — │
│   questions return "none on the map")    │
│ NATURAL & BORDERS                         │
│ ▸ Coastline (none on this map)            │
│ ▸ Bodies of water (named, no pools) (37)  │
│ ▸ Admin divisions: 1 Kanton · 2 Bezirk ·  │
│   3 Gemeinde · 4 Kreis                    │
│ ▸ Streets & paths (named, from the map)   │
│ ▸ Elevation (sea level) source            │
└──────────────────────────────────────────┘
```

- Each category row expands to a `CategoryDefinitionCard` (`variant=row`): definition (the category
  definition text is reviewed catalog/content copy, §12), counts, the
  measuring rule ("measured to the map point" = the rulebook's "map icon"),
  inclusions and exclusions, the author's note, and [Show on map]. That
  button opens the Map tab with only that category highlighted
  (`LayerToggle` preset).
- Category rows whose questions are not used in this game size are greyed
  ("Not used in Small games").
- Opened from a question or curse, the page opens as a sheet scrolled to and
  expanded at that category, with a "Back to question" affordance.
- Hider privacy: Map rules is the same for everyone; it contains only public
  map data, never anything about the hider.
- "Something wrong?" at the bottom → [Flag for the map author] (does not
  change any answer in this game).

---

## 6. Feed and chat

### 6.1 Channels

One game has up to three channels for each player. All channels share the
same message types and composer.

| Channel | Members | Lifetime | Contains |
|---|---|---|---|
| **Everyone** | All players | Whole game | Chat + all public rich cards (questions, answers, curses, public powerups, penalties, system events). This is "the feed". |
| **Seekers** | Current seeker side | One run (archived read-only after) | Chat only + seeker-only tools (thermometer start notes, draft question proposals "Should we ask radar 5 km?" with 👍 voting — v1.x). Never visible to the hider. |
| **My team** | Your team, if it has >1 member | Whole game | Chat. When your team hides, this is the hider-team channel (private hider coordination). |

Channel switcher: `SegmentedControl` at the top of the Feed tab on mobile
(hidden when only Everyone exists); a dropdown in the web feed column.
Unread counts per channel; the Feed tab badge sums them.

### 6.2 Message types

| Type | Content | Interactions |
|---|---|---|
| Text | Markdown subset: **bold**, *italic*, ~~strike~~, `code`, links, lists, line breaks; @mentions of players. | Reactions, reply (quote), copy, edit (5 min, "edited"), delete (shows "Message deleted"). Offline: optimistic with `DeliveryStatus` (§9.2). |
| Image / video | Up to 10 per message, captions; videos ≤ 60 s (v1, server-side transcode), uploads stripped of EXIF/GPS. Resumable uploads with per-item progress (§9.6). | Full-screen viewer, reactions. |
| Voice message | Recorded in the composer: press and hold the mic button, slide up to lock for hands-free recording, slide left to cancel. Max 5 min. Shows duration and a waveform. Uploaded like other media (metadata stripped, resumable, §9.6). Recorded offline → queued in the outbox. No transcription in v1. | Inline playback with scrubbing and 1× / 1.5× / 2× speed, keeps playing while scrolling the feed; "played" marker per listener (sender sees who listened); reactions, reply. |
| Location pin | Point + optional label; from own location or map long-press. Hider sending a pin gets a confirm "This shows a location to the seekers". | Open in the in-app Map tab. A secondary "Directions" action hands the point to the OS's default navigation app. That is for walking directions only and is never a source for answers (V2-1). |
| Reactions | Any emoji; quick bar of 6 (👍 😂 😱 🔥 👀 ❌). | Long-press / hover. |
| Rich cards | See 6.3. | Tap → detail page. |

Composer: text field, attach (camera, library, location), mic (voice
message; replaced by send while text is entered), send. Drafts kept per
channel (local storage). Typing indicators within a channel (v1.x).

Voice messages and the hider: background sound can give a location away
(station announcements, a ferry horn). The first time a hider records into a
channel seekers can read, the composer shows a one-off hint saying so. The
app doesn't filter audio, because that's part of the game.

Microphone permission is asked the first time someone records (§3.4 primer
pattern), never at onboarding.

### 6.3 Rich cards in Everyone

| Card | Created when | States rendered | Visible to |
|---|---|---|---|
| `QuestionCard` | Question asked | Awaiting (countdown) → Overdue (red, "hider's clock paused") → Answered (answer chip / photo / place name) / Vetoed / Randomized (→ links to the new question) / Cannot answer (reason) / Null ("none on the map"). Shows "This question uses" (seekers' side features), ask-point accuracy, [Map rules ›]. Answered cards carry "Computed from the map" or the flag "Hider answered without a location check". Photo answers can show "image arriving (40%)". | All |
| Thermometer started | Thermometer start | Start pin, distance target; turns into the question card on finish. | All |
| `CurseCard` (compact) | Curse cast | Active (timers) → Evidence submitted → Cleared / Expired / Auto-cleared / Disputed. | All (secret params hidden from seekers) |
| Curse evidence | Seekers submit evidence | Media + checklist item; hider 👍/Dispute. | All |
| Powerup played | Veto, Randomize (on question card), Move, Time Trap placed/triggered, Duplicate-as-curse | | All |
| Penalty awarded | Lemon/egg/water/souvenir/tumble/time trap | "+45 min to hider (Egg Partner: egg cracked)". | All |
| Die roll / coin flip | When a roll is relevant to both sides (Spotty Memory category, Void, Chasm, seeker-side curse rolls). Casting-cost rolls stay private to the hider | Result, in-app vs physical. | All |
| System | Run start, hiding period end/seeking start, end game begun (if announced), found, run summary link, planning started, pause/resume (who, reason), game day end/start, hard-out warnings, player joined/left, correction proposed/approved. | | All |

Private hider events (draws, discards, hand changes, cost discards, computed-answer explanations,
fizzled dice costs) never appear in the feed; they go to the Hider log in the
Hand tab.

### 6.4 Active strip

Pinned under the top bar on all in-game tabs (§1.5). Items, in priority
order: pause/rest state → frozen (Move/Long Shot) → pending question (with
deadline) → thermometer in progress → blocking curse → other timed curses →
count-based curses ("Freewheeler: 2 questions left"). Each item: icon,
short title, countdown or counter, tap → detail. Collapsed ">2" shows the
first two plus "+N". Countdowns are rendered from server timestamps (§6.4, §9.5) and
announce to screen readers only at milestones (§10).

**Which clock each timer shows** (01 §3.1–3.2; `Countdown`/`TimerChip`
`basis` in 04 §5.9.1):

| Timer UI | Clock | Frozen by |
|---|---|---|
| Hiding period, planning countdown, Move window | game | pause, rest |
| Question deadline (strip, `QuestionCard`, answer sheet) | game | pause, rest, **Move window** |
| Curse durations, cooldowns, Long Shot window/freeze, curse-cost timers, Sniper 60 s, Hangman 30 s | game | pause, rest (not Move, not overdue) |
| `RunClock` (hiding time) | hider — **starts when seeking starts**, never during the hiding period (V2-3) | pause, rest, Move window, overdue question |
| Time Trap value | hider | same as hider clock |
| `GameDayTimer`, hard-out chip, schedule times | wall (room time zone, §8.6) | never |

All timers render from server instants (`Temporal.Instant`) and durations
(`Temporal.Duration`) received over the wire as ISO 8601 / RFC 9557 strings
(V2-4), plus the client's measured offset to server time. While the client has
had no server contact for > 60 s, countdowns show "≈" (§9.5).

### 6.5 Question history (G31, and Questions tab → History)

- List of all questions this run (default) or any run (filter), newest first.
- Filters (chips): category, outcome (yes/no/closer/further/hotter/colder/
  photo/vetoed/randomized/cannot/null), asked by, run.
- Each row: category icon, question text, answer, time asked, time to answer,
  cost ("drew 3 kept 1 ×2" visible only to hider).
- Row → Question detail with [Show on map] (centers the map on that
  question's visualization; owned by 02).
- Hider and seekers see the same public history; the hider additionally sees
  their private draw results.
- Export (CSV/JSON) of the game's question history: v2.

---

## 7. Notifications

### 7.1 Principles

1. **Never leak hider-sensitive data in push text.** No station names, zone,
   hider location, hand contents, draw results, or computed answers before they are sent, in any push sent to
   anyone — including the hider (lock screens can be seen by seekers during
   the end game). Public information (curse names, answers, Move's revealed
   original station, Time Trap stations) may appear in seeker pushes; the
   Move reveal appears only in-app (push says "Hider played Move — open to
   see the revealed station") to keep lock screens clean.
2. Payloads contain route + ids; content is fetched on open (§1.4). Where
   rich text is shown (iOS Notification Service Extension / Android), it's
   fetched by the extension with the user's credentials, applying the same
   visibility rules.
3. Urgency maps to platform levels: iOS `interruptionLevel` (passive /
   active / time-sensitive; never critical), Android channels with importance,
   web push `urgency` header + `requireInteraction` only for time-sensitive.
4. Group by game (`threadIdentifier` / Android group / web `tag`) and
   collapse updates (e.g. deadline warnings replace each other via
   `apns-collapse-id` / tag).
5. Not sent to the device that performed the action, and suppressed when the
   relevant screen is open in the foreground (in-app banner instead).
6. **Local notifications cover offline gaps.** A device without signal gets
   no pushes, so the client schedules local notifications from the last known
   state for things it can know alone: its own deadline reminders (N8/N9
   from the cached deadline), "answer not delivered" (N9a), thermometer
   distance reached (N11), tracker stale (N34). These are replaced or
   cancelled by server pushes when the connection returns, sharing the same
   collapse ids so nobody gets duplicates.
7. **All text comes from the catalog** (V2-6, §12). Push text uses the room's
   units and room time zone. No string is assembled by concatenation.

### 7.2 Catalog

Every notification's visible text is rendered **by the server from the
message catalog** (V2-6), in the recipient's language, using the room's
units and the room's time zone (with the recipient's local time added when
the device zone differs, §8.6). The "Message key" column is the key prefix.
Each key has `.title` and `.body` (and `.action.<name>` for action buttons).
The "Example content" column shows the reviewed English source text with MF2
placeholders filled in. Push payloads still carry only route + ids
(§1.4/§7.1). The text is generated server-side for display and never embedded
in client code.

| # | Notification | Message key | Recipient | Trigger | Example content | Level (iOS / Android channel) | Actions |
|---|---|---|---|---|---|---|---|
| N1 | Game starting | `notif.gameStarting` | All | Start pressed / scheduled start in 10 min | "Zürich Weekend starts in 10 minutes" | active / `game_events` high | Open |
| N2 | Your turn to hide | `notif.yourTurnToHide` | New hider team | Run's planning ends / role reveal | "You're hiding! Your 60-min hiding period has started. Your hiding time starts when it ends." | time-sensitive / `turn` high | Open map |
| N3 | Run started (seekers) | `notif.runStartedSeekers` | Seeker side | Hiding period starts | "Leo is hiding. Seeking starts at 11:00." | active / `game_events` | Open |
| N4 | Hiding period ending | `notif.hidingPeriodEnding` | Hider team | 10, 5, 1 min left | "Hiding period ends in 5 min — be at a station." | time-sensitive / `deadlines` high | Open |
| N5 | Confirm your station | `notif.confirmStation` | Hider team | Hiding period ended; unconfirmed after 2 min | "Confirm your station." | time-sensitive / `deadlines` | Confirm |
| N6 | Seeking started | `notif.seekingStarted` | Seeker side | Hiding period end | "Seeking has started — ask your first question." | time-sensitive / `turn` | Ask |
| N7 | Question asked | `notif.questionAsked` | Hider team | Question asked (server receipt) | "New question: Radar 1 km — 5:00 to answer" | time-sensitive / `questions` max | Review (opens the answer sheet; no inline Send: the hider must see the computed answer's explanation first. See open question 9.) |
| N8 | Answer deadline warning | `notif.answerDeadlineWarning` | Hider team | **T−2 min and T−30 s** (all categories incl. photo; V2-13) | "2 minutes left to answer Radar 1 km" / "30 seconds left…" | time-sensitive / `deadlines` | Review |
| N9 | Answer overdue | `notif.answerOverdue` | Hider team; seeker side **once at T+0** ("Answer overdue — hider clock paused", 01 §3.4) | Hider team: **T+0, then every 2 min** until the answer is received (V2-13); each replaces the previous (same collapse id) | "Overdue — your clock is paused until your answer arrives." / "Still overdue (6 min) — answer Radar 1 km." | time-sensitive / `deadlines` | Review |
| N9a | Answer not delivered | `notif.answerNotDelivered` | The sending device only (**local notification**, works offline) | An answer is queued on this device and the deadline is ≤ 2 min away or passed | "Your answer hasn't reached the server yet — find signal. The deadline counts when it arrives." | time-sensitive / `deadlines` | Open Outbox |
| N9b | Answer delivered | `notif.answerDelivered` | The sending device only (local) | A queued answer was delivered after the app was backgrounded | "Answer delivered at 12:07:31 — on time." / "…— 1 min late (no cards)." | active / `questions` | Open |
| N10 | Answer received | `notif.answerReceived` | Seeker side | Answer submitted | "Radar 1 km: No" / "Photo answer received" / "Vetoed" / "Randomized → 80 km radar" | active / `questions` high | Open |
| N11 | Thermometer distance reached | `notif.thermometerReached` | Asking seeker (local notification; works offline) | Distance reached | "You've traveled 5 km — finish the thermometer." | active / `questions` | Finish |
| N12 | Draw waiting | `notif.drawWaiting` | Hider team | Draw generated but not kept within 2 min | "Pick the card to keep." | active / `questions` | Open |
| N13 | Curse cast | `notif.curseCast` | Seeker side | Curse cast | "Curse of the Luxury Car! Photo a more expensive car before your next question." | time-sensitive / `curses` high | Open |
| N14 | Curse timer ending | `notif.curseTimerEnded` | Seeker side | Timed curse ends; cooldown ends (only when the seekers asked to be reminded) | "Right Turn has ended." | passive / `curses` default | Open |
| N15 | Curse evidence / cleared | `notif.curseEvidence` / `notif.curseCleared` | Hider team | Seekers submit evidence / mark cleared | "Seekers cleared Curse of the Cairn." | active / `curses` | Open |
| N16 | Curse auto-cleared / disputed | `notif.curseAutoCleared` / `notif.curseDisputed` | Both | Hangman 30 s rule, Seabird timeout, dispute | "Hangman auto-cleared: no response in 30 s." | active / `curses` | Open |
| N17 | Hangman guess | `notif.hangmanGuess` | Hider team | Seekers guess (30 s to respond) | "Hangman guess: E — respond within 30 s" | time-sensitive / `curses` max | Open |
| N18 | Move played | `notif.movePlayed` | Seeker side | Move | "Hider played Move — stay where you are. Open to see the revealed station." | time-sensitive / `turn` | Open |
| N19 | Move ending | `notif.moveEnding` | Hider team | 5, 1 min left | "Move: 5 min to reach a new station." | time-sensitive / `deadlines` | Open |
| N20 | Time Trap triggered/placed | `notif.timeTrapPlaced` / `notif.timeTrapTriggered` | Both | Placement / trigger | "Time Trap placed at a station — open the map." | active / `game_events` | Open |
| N21 | Penalty awarded | `notif.penaltyAwarded` | Both | Penalty event | "+45 min to the hider (egg cracked)." | active / `game_events` | Open |
| N22 | End game started | `notif.endGameStarted` | Hider team | Server detected end game (01 §2.4) | "End game has started — confirm your hiding spot." (lock-screen preview shows only "Check your game") | time-sensitive / `turn` | Open |
| N23 | End game begun | `notif.endGameBegun` | Seeker side (only if `announceEndGameToSeekers` is on) | End game started (detected or declared) | "The end game has begun." | active / `game_events` | Open |
| N24 | Found — confirm | `notif.foundConfirm` | Other side | Found initiated | "The seekers say they found you — confirm?" | time-sensitive / `turn` max | Confirm / Not yet |
| N25 | Run ended | `notif.runEnded` | All | Found confirmed / hard out | "Run over: Leo hid for 3:28:47." | active / `game_events` | Summary |
| N26 | Planning ends soon | `notif.planningEnding` | All | 2 min before next hiding period | "Next hiding period starts in 2 min." | active / `turn` | Open |
| N27 | Game paused / resumed | `notif.gamePaused` / `notif.gameResumed` / `notif.gameForceResumed` | All | Pause / resume / host force-resume | "Ana paused the game (safety)." / "Game resumes in 10 s — be in position." / "Mia (host) resumed the game without waiting for confirmations." | time-sensitive (pause, force-resume) / active (resume) / `game_events` high | Open |
| N28 | Resume requested | `notif.resumeRequested` | The pauser and every member of each side (any one member per side is enough, §8.4) | Resume requested | "Confirm you're back in position to resume (1 per team needed)." | time-sensitive / `game_events` high | I'm in position |
| N29 | Game day ending | `notif.gameDayEnding` | All | 30 and 10 min before end | "Game day ends at 21:00 (10 min)." | active / `game_events` | Open |
| N30 | Game day ended | `notif.gameDayEnded` | All | End | "Day 1 is over. Next game day: Sun 09:00 (Zurich time). Your position was saved." | active / `game_events` | Open |
| N31 | Game day starting | `notif.gameDayStarting` | All | 60 and 15 min before; at scheduled start ("waiting for one confirmation per team or the host") | "Day 2 starts at 09:00 (Zurich time; 08:00 your time) — head back to your saved position." | active → time-sensitive at start / `game_events` | Show position / I'm in position |
| N32 | Hard out approaching | `notif.hardOutApproaching` | All | 60, 15 min before | "Game ends at 18:00 (hard out) — 15 min." | active / `game_events` | Open |
| N33 | Game over | `notif.gameOver` | All | Game end | "Team Green wins with 3:28:47!" | active / `game_events` | Results |
| N34 | Tracker stale | `notif.trackerStale` | The player whose location is stale (server push after gap detection, 05 §8.1; local notification when the device itself has no fixes); host for seekers. For the hider anchor: hider team only. | No fix for 5 min while the player should be sharing (native), e.g. after a force-quit or reboot; repeats at most every 15 min | "Location sharing stopped. Tap to resume." (seeker variant adds "the hider can't see you") | time-sensitive / `tracker` high | Resume (opens the app, which restarts sharing) |
| N35 | Chat message / mention / reaction | `notif.chatMessage` / `notif.chatMention` / `notif.chatReaction` | Channel members | Message (collapsed per channel), mention (always), reaction (off by default) | "Mia (Seekers): left at the next intersection?" | active (mention) / passive (others) / `chat` default | Reply (inline text reply on iOS/Android/web where supported; queued if offline), Open |
| N36 | Player joined room | `notif.playerJoined` | Host | Join | "Kai joined Zürich Weekend." | passive / `lobby` low | Open |
| N37 | Maintenance | `notif.maintenance` | All in live games | Scheduled maintenance announced | "Short maintenance at 03:00 (≈5 min). Game timers are safe." | passive / `system` | — |
| N38 | Offline map not ready | `notif.offlineMapNotReady` | Players without a ready pack | 12 h and 1 h before the first game day | "Download the offline map for Zürich Weekend before you leave Wi-Fi (182 MB)." | passive / `lobby` | Download |
| N39 | Queued actions rejected | `notif.queuedRejected` | The sending device (local) | After reconnecting, one or more queued intents were rejected | "1 queued action couldn't be applied — tap to see why." | active / `system` | Open Outbox |

Removed: the old N8 timing (T−1 min, photo T−3/T−1) is replaced by the
settled V2-13 schedule above.

### 7.3 Live status on lock screen

| Platform | Feature | Content | Version |
|---|---|---|---|
| Android | **Ongoing notification** (required anyway for the location foreground service) | Role, run clock (`Chronometer`; "starts when seeking starts" during the hiding period), pending question countdown, top active curse, outbox state ("⇡ Answer not delivered" in red when relevant); actions [Open] [Pause game]. Hider variant shows no station. | **v1** |
| iOS | **Run Live Activity** (minimal) | Role, run clock, pending question deadline, "Sharing location" / "Sharing stopped — open to resume". Started and ended with the location sharing session (05 §8.1), updated via ActivityKit push. It's part of how background location works, so it's in v1. | **v1** |
| iOS | Richer Live Activity / Dynamic Island layouts (curse timers, per-role variants, outbox state) | | v2 |
| iOS | Time-sensitive notifications + app badge | | v1 |
| Web | Tab title countdown ("⏳ 03:41 · Radar 1 km") and favicon badge; App Badging API for installed PWAs | | v1 |
| watchOS / Wear OS | Mirror of notifications only (default OS behaviour) | | v1 (no custom app) |

### 7.4 User control

Per-category toggles in Profile → Notifications and per-game mute for chat.
Game-critical categories (questions, deadlines, turn, curses, pause) can't be
turned off from inside the app while you're in a live game — the toggle shows
"Required during games" with an explanation. OS-level denial is respected
and shown as a readiness warning.

---

## 8. Multi-day play, rest periods and pauses

### 8.1 Game day timer

- Shown in the Game tab header and as a compact chip in the active strip in
  the last 30 minutes: "Day 1 · ends 21:00 (0:28)".
- At end of a game day: everything pauses (hider clock, question deadlines,
  curse timers, Move window, planning countdown). The server snapshots every
  player's last known position. Locations stop being broadcast.
- Pending question at day end: its remaining time is kept (deadline frozen
  on the game clock) and resumes with the next game day. Answering is
  disabled during rest, like during a pause (01 §3.7–3.8: game intents are
  rejected while the game clock is stopped).

### 8.2 Rest period overlay (G29)

```
┌──────────────────────────────────────────┐
│            Day 1 is over 🌙               │
│  Next game day: Sun 09:00 Zurich time    │
│  (08:00 your time) · in 11:32:10         │
│                                          │
│  Your saved position:                    │
│  [map thumbnail ● Langstrasse]           │
│  You must be back here when the game     │
│  resumes. You may leave to rest.         │
│                                          │
│  Run 2 · hider clock paused at 2:41:05   │
│  Pending: Photo (Tree) — 6:12 left       │
│                                          │
│  [ Open chat ]        [ Close ]          │
└──────────────────────────────────────────┘
```

Chat remains available. Hider's saved position is visible only to the hider
team; seekers' saved positions are visible to the seeker side and the hider
(same as live tracking rules).

### 8.3 Starting a game day (V2-13)

Settled rule: **the host can always start a game day; otherwise it starts
with one confirmation per team.**

1. 60 and 15 minutes before the scheduled start: N31 with "Show my
   position". The map shows your saved position, your current position and
   the distance ("You're 3.4 km away").
2. The resume check sheet (G30) is open to everyone during the rest period
   (surfaced prominently from 15 minutes before the scheduled start): [I'm in
   position]. On native the button is pre-checked
   when within ~50 m (configurable tolerance) of the saved position; outside
   tolerance it asks "You're 220 m away — confirm anyway?" (GPS can be
   imprecise indoors). The rest overlay shows a per-team checklist: "Team
   Blue ✓ (Sam) · Team Green — waiting · Leo — waiting".
3. **Automatic start:** as soon as **at least one member of every team** has
   confirmed, the game day starts, **even before the scheduled time** if
   every team confirms early (01 §2.8). Clients show a short start takeover;
   the server's `GameDayStarted` instant is the start. A team's single confirmation stands for the team. Teammates who
   haven't confirmed still see their own position check as guidance ("Sam
   confirmed for Team Blue — please be at your saved position").
4. **Host start:** the host has [Start game day] at any time during the rest
   period and after it. It opens an explicit confirmation listing what is
   being skipped: "Team Green hasn't confirmed" and/or "This is 25 min
   earlier than scheduled — rest ends now for everyone". The confirmation is a
   `HoldToConfirm`. Audit entry + system card "Mia (host) started day 2".
5. If neither happens, the game stays in rest with "Waiting for Team Green"
   and [Nudge] (sends N31 again to that team).
6. Rest time is never counted in any clock regardless of how late the start
   actually happens.

### 8.4 Pause and resume (any player; V2-13)

- **Pause:** Game tab [Pause game], Android ongoing notification action, web
  shortcut. Sheet: reason (Safety / Health / Transit disruption / Phone
  battery / Other) + optional note → [Pause now]. No confirmation from others
  is needed; the rules put safety first.
- Effect: same as game day end (all clocks pause, positions snapshot,
  location broadcasting stops). Full-screen paused overlay (G28) for
  everyone: "Paused by Ana · Safety · 04:12 ago" with chat access.
- **Resume (settled rule):** any player taps [Request resume] → N28 → the
  resume check (as in §8.3 step 2, against the pause snapshot). The game
  resumes (10-second countdown) when **the player who paused plus at least one
  member of each side** (the hider team and the seeker side) have confirmed
  "I'm in position". If the pauser is the only member of their side, their
  confirmation counts for that side. The overlay shows exactly what's
  missing:

  ```
  Resume needs:
  ✓ Ana (paused the game)
  ✓ Hider team — Leo
  ☐ Seekers — anyone of Mia, Sam, Kai     [Nudge]
  ```

- **Host force-resume:** the host has [Resume now] immediately. It opens an
  explicit confirmation ("Resume without waiting? Seekers haven't confirmed
  they're in position. Everyone's clocks start in 10 s.") with
  `HoldToConfirm`. Audit entry, system card and N27 (`notif.gameForceResumed`).
- The pauser can withdraw a resume request ("Keep paused").
- **Offline pause:** a pause is queued and retried aggressively, but the game
  keeps running until the server receives it (receipt time is the pause
  time). The pause button then shows a red "Pause not delivered — the game is
  still running. Tell the others directly (call or message)." This is the one
  place the app tells players to use another channel, because safety matters
  more than the app.
- Abuse mitigation: pauses are logged (who, why, duration) and visible in the
  Game tab; no hard limits in v1.

### 8.5 Hard out

- Countdown chip appears 2 hours before; notifications at 60 and 15 minutes.
- At the hard-out time the game ends (§5.15).

### 8.6 Times and time zones (V2-4)

All time values are Temporal values (V2-4). Scheduled times (game-day starts
and ends, hard out) are `Temporal.ZonedDateTime` in the **room time zone**.
Events are `Temporal.Instant`. Timers are `Temporal.Duration`. How they are
shown:

| What | Shown as | Example |
|---|---|---|
| Scheduled times (schedule, lobby header, rest overlay, N29–N32) | Room time, with the zone named when it could be ambiguous; **plus local time as a secondary line when the viewer's device zone differs from the room zone at that instant** | "Sun 09:00 (Zurich time) · 08:00 your time (London)" |
| Event times (feed timestamps, "asked at", audit log, run summary) | Room time in game contexts, so everyone in the game sees the same clock times when talking about them | "Asked 12:04" |
| Countdowns and elapsed (deadlines, run clock, curse timers) | Durations; zone-independent | "03:41", "1:42:18" |
| Outside games (Games list, Past games) | Room time + local secondary, as above | |
| Day boundaries ("Day 2", "Today") | Computed in room time | |

- When the device zone differs from the room zone, the Game tab shows a
  one-line `Banner`: "Times in this game are Zurich time (UTC+1). Your phone is
  on London time." Tap to dismiss for this game.
- DST: the schedule shows "Clocks go forward at 02:00 tonight" on the rest
  overlay when a transition falls inside the rest period or a game day. Game
  days keep their wall-clock times ("09:00" stays 09:00), and durations shown
  for rest periods are exact.
- 12/24 h follows the viewer's locale and P6 preference. Units do **not**
  (V2-2).
- Formatting goes through the design system's formatters with Temporal
  inputs (04 `Formatters`). Screens never format dates themselves (§12).

---

## 9. Offline, low connectivity, errors and maintenance (V2-5)

Players spend a lot of the game on trains, in tunnels, underground stations
and mountains. The app is designed for **intermittent connectivity as the
normal case**, not an error. The mechanics (local cache, outbox with
idempotency keys, optimistic layer, stream resume) are owned by 05. This
section defines what the user sees.

### 9.1 Principles

1. **Nothing is silently lost.** Every user action is optimistic, queued or
   blocked (with the reason), and its state is visible until it resolves.
2. **The server's receipt time decides** (R9). Anything with a deadline shows,
   loudly, that it has not been received yet. A "sent" checkmark is shown only
   for server-confirmed delivery, with the receipt time.
3. **Keep playing locally.** Map, Map rules, elimination, the "This question
   uses" block, the hider's local answer computation, timers, hand, feed
   history, rules and drafts all work from the local cache.
4. **Don't cry wolf.** Short blips (< 10 s) show nothing. Banners escalate
   with duration.
5. **Deterministic reconciliation.** On reconnect, queued intents are sent in
   order. The server state then wins, optimistic items that the server rejected
   are rolled back visibly, and the user is told why and what to do next.

### 9.2 Offline matrix (per action)

Modes: **O** = optimistic (applied locally at once, marked pending) ·
**Q** = queued (shown as "not delivered", effects appear only after server
confirmation) · **B** = blocked (disabled with a reason). Every queued or
optimistic intent carries an idempotency key and the client time and, where
relevant, the location sample of the moment it was made (05).

| Action | Mode | Offline UX | Time that counts / on rejection |
|---|---|---|---|
| Chat text, reactions, edit/delete own message | O | Appears in the feed immediately with a clock icon; turns into a normal message on delivery. | Delivered in order. Rejected (e.g. Zipped Lip soft-block, edit window passed) → "Not sent — tap for details" with retry/delete. |
| Media message, curse evidence | O (local preview) + resumable upload | Thumbnail with upload ring and "Waiting for connection"; uploads resume where they stopped (§9.6). | Message timestamp = server receipt of the message intent. |
| **Answer a question (computed)** | Q | Answer computed locally (§2.9.4), Send queues it. **Not-yet-delivered state** (§9.4) everywhere: sheet, strip, status sheet, top bar, Android ongoing notification, local notification N9a. | **Server receipt time** judges the deadline (R9). If received late: overdue rules apply (clock paused from deadline to receipt, no cards). Server re-derives the computed answer from the attached location sample. |
| Answer a question (asserted / Trickster / photo) | Q | Same as above. Photo: answer intent (with photo hash) + resumable upload (§5.6). | Receipt time of the intent; the photo must then finish uploading. |
| Veto / Randomize | Q | "Veto not delivered" state like answers. | Receipt time must be before the deadline (R9: only before the deadline), else rejected → the hider must answer; the card is not spent. |
| Keep cards (draw picker already open) | Q | The picker closes and the kept cards show in the hand as "not delivered" (01 §8.2 ResolveDrawOffer is R: no state change until acknowledged). | Rejection is unlikely; on rejection the picker reopens. |
| Draw-generating actions (Discard N draw M, Draw & Expand, any action needing a server draw) | B | "Needs a connection — cards are drawn by the server." | — |
| Forced discard / discard a card | Q | Card stays in the hand marked "discard not delivered" (01 §8.2 Discard is R). | Receipt time; reason shown if rejected. |
| Cast curse | B (01 §8.6: online only) | The cost stepper can be prepared offline (Start curse cost and evidence capture are queued, uploads resumable), but [Cast] is disabled: "Needs a connection — the curse's conditions are checked against everyone's current position." | Cast time = receipt. The server checks the conditions (curse lock, distances, map conditions) against fresh positions. If it is rejected, nothing is spent, and the hider sees why (e.g. "Seekers are now only 8 km away"). |
| Play Move / Duplicate | B (01 §8.6: online only) | "Needs a connection." | — |
| Place Time Trap | Q | "Time Trap not placed yet — waiting for connection". | Effective at receipt. |
| Confirm / declare station | Q | Works from cached stations + own GPS (§5.2). | Location sample attached; locked as of receipt within the 01 E-1 window. |
| Ask a question / start or finish thermometer | Q | "Not asked yet — the hider's deadline starts when it arrives" (§5.3, 3a). Start/end pins captured at tap time. | Validated at receipt (another question may have been asked, a curse may block). Rejected → nothing spent, reason shown. |
| Clear a curse / submit penalty / dispute | Q | "Cleared — not delivered yet". Questions stay blocked locally until delivered (the server decides). | Receipt time. |
| Start end game / update hiding spot | Q | Location sample attached. | Receipt time; spot = attached sample. |
| Found (initiate/confirm) | Q | §5.11. | First receipt from either side; correction prefilled from client times if they differ by > 1 min. |
| Pause | Q (aggressive retry) | Red "Pause not delivered — the game is still running" (§8.4). | Receipt time; no retroactive pause (a correction can adjust). |
| Resume / game-day "I'm in position" | Q | Shows "Your confirmation is waiting to send". | Receipt. |
| Corrections (propose / approve) | Q | Pending. | Receipt. |
| In-app dice/coin when the roll is shared (Void, Chasm, Spotty Memory) | Q | Rolled on the device, marked "rolled offline", result queued. | Accepted as an honor-system roll (D1), audited. |
| Location updates | — (buffered) | `LocationSharingPill` "Buffering offline". | Uploaded with original timestamps on reconnect. Late samples go into trails, not the live dot (02). |
| Lobby: join room, change team, ready, room settings | B | "Needs a connection." (Readiness changes are cheap to retry.) | — |
| Create/edit room, map authoring publish | B | The map editor keeps a local draft (02); publishing needs a connection. | — |
| Sign-in, unlock, account changes | B | "Needs a connection." | — |
| Download offline map pack | B (pauses) | Pauses and resumes automatically (§4.5). | — |

### 9.3 Delivery states and the Outbox (G38)

`DeliveryStatus` (new component, §11) renders one intent's state wherever
that intent is shown (message, card, button, hand item):

| State | Look | Copy (example) |
|---|---|---|
| `queued` | Outlined clock icon, neutral | "Waiting for connection" |
| `sending` | Animated arrow | "Sending…" |
| `delivered` | Check + receipt time on tap | "Delivered 12:07:31" |
| `late` (delivered after a deadline) | Amber check | "Delivered 12:09:02 — after the deadline" |
| `atRisk` (queued, under a deadline) | **Red, filled, pulsing border** (reduced motion: no pulse) | "NOT DELIVERED · deadline in 1:12" |
| `rejected` | Red cross | "Not applied — Seekers already asked a question. Tap for details." |

**Outbox (G38):** opened from the top-bar indicator or Game tab. Lists this
device's undelivered intents, oldest first, with state, age, deadline impact
("deadline in 1:12"), payload size for uploads, and [Retry now] / [Cancel]
(cancel is allowed only while the intent is still queued and isn't a
pause). It ends with "Last contact with server: 4 min ago". Intents survive
app restarts and device reboots (native: persisted; web: IndexedDB, with a
warning if the browser may evict).

### 9.4 Not-yet-delivered answers (the critical case)

An answer that is sent but not delivered is the riskiest state in the app,
because the deadline is judged by server receipt time. The UI makes it
impossible to miss:

```
┌──────────────────────────────────────────┐
│ ⇡ ANSWER NOT DELIVERED                    │  ← DeliveryStatus atRisk, full width,
│ Radar 1 km · NO                           │    pinned at the top of the strip
│ Deadline in 01:12 — it counts when the    │
│ server receives your answer, not when     │
│ you pressed Send.                         │
│ No connection for 2 min · retrying…       │
│ Tip: move towards a window or wait for    │
│ the next station.        [ Retry now ]    │
└──────────────────────────────────────────┘
```

- Shown in: the answer sheet (replaces the Send button area), the active
  strip (first item, red), the status sheet (priority 2, §2.9.1), the top-bar
  outbox indicator, the Android ongoing notification, and a local notification
  (N9a) when ≤ 2 min remain or the app is backgrounded.
- The deadline countdown keeps running locally (marked "≈" after 60 s without
  contact).
- After the deadline passes undelivered: "Deadline passed before your answer
  arrived. Your hiding clock is paused from 12:09 until it arrives, and this
  question won't earn cards." It keeps retrying.
- On delivery: green confirmation "Delivered 12:07:31 · on time" (or "· 1 min
  late") with a success haptic, and the draw picker opens if cards were
  earned. If the app was in the background: local notification N9b.
- Seekers see their usual "Waiting for hider" card. They can't see whether the
  hider's answer is stuck (that would leak information about the hider's
  signal, and with it their location, e.g. a tunnel).

### 9.5 Connection banner and sync indicators

| State | Banner (`ConnectionStatusBanner`) | Behaviour |
|---|---|---|
| Online | none | |
| Reconnecting (< 10 s) | none (avoid flicker) | Timers keep ticking locally from server instants + offset. |
| Reconnecting (≥ 10 s) | Amber "Reconnecting…" | Writes follow the matrix (§9.2). |
| Offline (OS reports no network, or no server contact for ≥ 30 s) | Grey "Offline — playing from saved data · last update 12:03". Tap → what works offline. | Countdowns show "≈" after 60 s. |
| Catching up | Thin progress line under the top bar, "Catching up…" (only if it takes > 1 s) | See §9.9. |
| Server maintenance / deploy (planned or detected 503 with retry) | Blue "Server update — back in a moment. Your actions are saved and timers are safe." | Retry with server-provided `Retry-After`; ETA shown if announced. |
| Server unavailable (unplanned) | Amber "Can't reach the server — retrying" (attempt count only in the details sheet) | Exponential backoff with jitter, max 30 s; immediate retry on foreground/network change. |
| Client too old | Full-screen "Update required" with store link (web: reload). Only when the protocol is incompatible, and **deferred while a deadline or blocking sheet is active** (§9.10). | |

Additional sync indicators: the top-bar outbox indicator (§1.5); "Updated
4 min ago" labels on data that is only server-sourced (scoreboard, the
other side's states) while offline; `LocationSharingPill` "Buffering offline".

### 9.6 Media uploads

- **Resumable** (chunked; protocol owned by 05): progress survives network
  loss, app backgrounding and app restarts (native background transfer; web
  continues while the page is open and resumes on return).
- Each upload shows a progress ring on its thumbnail, bytes done/total, and a
  state: uploading / paused — waiting for connection / processing (server
  EXIF strip, transcode) / done / failed — [Retry].
- Photos are compressed on the device to the size 05 defines before upload.
  Photo answers and curse evidence keep enough resolution for the rules
  ("identifiable car", "three distinct elements"). Videos are captured at a
  moderate bitrate.
- **Data saver** (P6): received media loads as a thumbnail until tapped.
  Question and curse media always load (they are game-critical).
- EXIF/GPS is stripped on the device before the first byte is uploaded (D6).

### 9.7 Stale locations

- **Own location:** `LocationSharingPill` amber after 2 min without a fix,
  red after 5 min or when permission is lost, grey "Buffering offline" when
  fixes exist but can't be uploaded. Tap → P5 diagnostics.
- **Seekers on the hider's map:** marker fades with age and shows "4 min
  ago". After 10 min: dashed outline, "Last seen 12:03", and a short trail of
  the last known samples. When buffered samples arrive late, the trail
  back-fills and the marker jumps to the newest point with a brief "updated"
  pulse.
- **When the hider is offline:** the whole seekers layer shows "Seekers'
  positions as of 12:03 — you're offline" (`Banner` over `MapView`).
- **Teammates on the seekers' map:** same fading rules.
- **Computed things that rely on locations** say which fix they used ("Based on
  Leo's location from 9 min ago"). Stale beyond the threshold turns them into
  assertions (answers §2.9.4, curse checks §2.9.6, ask requirements §2.9.3).

### 9.8 On a train or in a tunnel: what keeps working

| Works offline | Needs a connection |
|---|---|
| Map with offline pack (or bundle + cached tiles), stations, Map rules, seekers' elimination, question geometry | Receiving anything new from others |
| Hider: review the computed answer (computed on the phone), queue the answer, hand, card details, cast-curse stepper (preparation and cost evidence only) | Card draws, casting a curse, Move, Duplicate (01 §8.6) |
| Seekers: compose and queue a question, see "This question uses", thermometer distance tracking (local GPS) | Validation of queued intents |
| Feed history, drafts, queued chat | Pushes from others (local notifications cover own deadlines, §7.1) |
| Timers (local, "≈" after 60 s), rules, glossary | Offline pack download |

### 9.9 Reconnect, catch-up and reconciliation

1. The connection returns → the client resumes its realtime stream from the
   last sequence number (05). If the gap is too large, it fetches a snapshot
   instead. Either way the screen doesn't blank: cached content stays and
   updates in place.
2. The outbox flushes in order (§9.3). Each item turns `delivered`, `late` or
   `rejected`.
3. **Rejections** roll back optimistic state with a visible explanation (toast
   + the item's `DeliveryStatus` shows it). If several things were rejected,
   one summary appears (N39 when backgrounded).
4. **Catch-up card:** if anything happened while you were offline for more
   than 2 minutes, the feed shows a pinned summary at the point where you
   lost the connection: "While you were offline (12:03–12:19): 1 question
   answered, Curse of the Right Turn cast, 7 messages". Tap to jump. Late
   pushes that arrive afterwards are de-duplicated (collapse ids).
5. Sheets that were open are re-validated: if the pending question was
   already answered by a teammate, the answer sheet closes with "Sam
   answered this while you were offline".

### 9.10 Maintenance, deploys and app updates

- **Deploy blips** (single server; brief downtime during deploys is accepted,
  V2-9): nothing shows for < 10 s. Then the blue "Server update" banner,
  automatic reconnect, outbox flush. An unplanned outage does **not** pause
  the game clock (R9). On recovery the server extends player-obligation
  deadlines that fell inside the downtime (answer deadlines, Sniper, Long
  Shot guess; list owned by 01) by the downtime, and cards show "Deadline
  extended by 4 min (server outage)".
- **Planned maintenance** is announced in advance in the Lobby and Game tab
  ("Planned maintenance Sun 03:00 Zurich time, ~5 min") and via N37. Hosts are
  advised to schedule around it.
- **App/content updates** (web bundle, live updates where 05 allows them,
  new copy catalogs): downloaded in the background and **applied only at a
  safe moment**: never while a deadline is running for this player, a sheet
  with unsent input is open, or the outbox holds items. Safe moments are
  between runs, during rest or pause, and on the next cold start.
  "Update ready — applies at the next break" in P7. A protocol-incompatible
  server forces an update only at a safe moment. The server must keep
  accepting the previous protocol version for the duration of a live game
  (05).

### 9.11 Empty and error states per tab

| Screen | Empty | Error / offline |
|---|---|---|
| Games | "No games yet" + Create/Join | Cached list + "Updated 3 min ago"; retry |
| Maps | "Create your first map" (or lock) | Retry |
| Feed | "No messages yet — say hi!" / Seekers channel: "Plan your search here; the hider can't see this." | Cached history; queued items persist with `DeliveryStatus` |
| Questions history | "No questions yet this run" | Cached |
| Hand | "No cards yet — you draw when seekers ask questions" | Cached; pending items marked |
| Map | — | Tiles unavailable and no pack: "Map background unavailable offline — stations and game layers still work" (vector game layers from the bundle on a plain background) + [Download offline map] when back online |
| Map rules | — | Always available (bundle) |

Every error message is a catalog entry for an error code (§12.5), never raw
server text.

## 10. Accessibility, simplicity and guidance

### 10.1 Simplicity principles

1. **One obvious next action.** The status sheet always shows the single most
   important thing for your role (§2.9.1/2 priorities). No hunting through
   tabs during a game.
2. **Explain every disabled control.** Disabled buttons always carry a reason
   line and a link to the rule ("Can't ask: Curse of the Cairn is active").
3. **Resolve, don't list.** Show only the value for this game's size and
   the room's unit system; never "S2/M3/L5".
4. **The map decides what the map can decide; humans decide the rest.**
   Computed answers and map-checked conditions are shown with their
   explanation and a link to Map rules (V2-1); physical conditions are
   honest checkboxes; disputes go through visible corrections.
4a. **Always show delivery.** Anything sent shows whether the server has it
   (§9.3); nothing looks "done" until it is.
5. **Hider and seeker look different** (role tint, labels) to avoid acting in
   the wrong role.
6. **Consistent placement:** primary action bottom-right/bottom-full-width;
   destructive actions never adjacent to primary ones.
7. **Big targets, one hand, on the move:** min 44×44 pt (iOS) / 48×48 dp
   (Android/web touch); primary flows reachable with the thumb (bottom
   sheets); no precision gestures required (drag always has an alternative).

### 10.2 Accessibility requirements

- Dynamic Type / font scaling up to 200% without truncating critical info;
  layouts reflow (status sheet becomes scrollable).
- Screen readers: all icons labelled; cards read as "Curse of the Right Turn,
  active, 27 minutes left, blocks nothing"; countdowns are **not** announced
  every second — `aria-live="polite"` announcements at 5 min, 1 min, 30 s,
  overdue; on-demand reading on focus.
- Color is never the only signal: answer chips use icon + text (🔥 Hotter,
  ❄ Colder); eliminated map areas use pattern + color; timer urgency uses
  text ("Overdue") + color.
- Contrast: WCAG 2.2 AA minimum, with an **outdoor high-contrast** theme
  option (sunlight readability) and dark mode.
- Reduced motion: card flips → fades, confetti off, map animations shortened.
- Haptics optional; sounds optional (deadline chime).
- Keyboard: full keyboard operation on web, visible focus, shortcuts (§1.2),
  drag-and-drop alternatives.
- Captions/alt text for media: optional alt text field on images; videos
  play muted with captions where provided.
- Time display respects 12/24 h setting; durations formatted "1 h 42 min" for
  screen readers; scheduled times read with their zone ("9 AM Zurich time").
- Every visible and every accessibility string (labels, hints, live-region
  announcements) is a catalog message (§12). Accessibility labels are
  reviewed like visible copy.
- `DeliveryStatus` `atRisk` is announced once assertively ("Answer not
  delivered, deadline in 1 minute") and again on delivery.

### 10.3 Guidance and help

- **Contextual rule references:** every question, category, card, and curse
  has a "Rules ›" link opening `RulesSnippet` sheet with the relevant
  rulebook text, merged curse clarifications (base and expansion), the
  size-resolved values, and diagrams from `rules/images` (radar, thermometer,
  matching, measuring, tentacle, coastline) where relevant. Example: the
  Coastline measuring question shows the coastline diagram; Jammed Door shows
  "Doorways within the same building don't need a dice check".
- **Map rules links** (V2-1): every question, the ask flow, the answer sheet
  and map-related curses link to the Map rules entry for the categories
  they use (§5.16). Help text never says to check another maps app. Where the
  printed rulebook says "your mapping app", the app explains once that this
  game's player map plays that role.
- **First-run coach marks** (once per role): first time hiding ("This is your
  zone", "Answer here", "Your hand"), first time seeking ("Ask here", "Shaded
  areas are ruled out").
- **"How to play" tour** in Rules: 6 short cards mirroring the quickstart
  overview.
- **Glossary popovers** on underlined terms (end game, off-transit, publicly
  accessible).
- **Empty states teach:** e.g. empty hand explains draws.
- **Help center & contact** in Profile.

---

## 11. UI components required

All screens are built only from gallery components (D11). This list is what
this section needs. Names are the **canonical names from
`04_design_system.md`** (PLAN.md R6; the mapping from the names first
proposed here is in 04 §5.10), so some canonical components appear on several
rows with different variants. Grouped by area; one line each.

**Navigation & structure**

| Component | Purpose |
|---|---|
| `AppShell` | Top-level container choosing TabBar / NavigationBar / NavigationRail by platform & width. |
| `TabBar` | iOS-style bottom tab bar with badges. |
| `NavigationBar` | Material 3 bottom navigation bar. |
| `NavigationRail` | Side rail for web desktop/tablet. |
| `TopBar` | Platform title bar (large/inline title on iOS, TopAppBar on Android, page header on web) with role tint. |
| `AppShell` (game) | In-game container with role-aware tabs, ActiveStrip, LocationSharingPill. |
| `AppShell` (multi-pane) | Web desktop multi-pane layout (map / feed / side panel). |
| `Sheet` | Bottom sheet / side panel with detents; blocking variant with "Peek". |
| `Dialog` | Confirmation / destructive alert. |
| `FullScreenTakeover` | Role transitions, pause, rest, start sequence, game over. |
| `FlowStepper` | Multi-step flow header with progress and back. |
| `Breadcrumbs` | Web hierarchical location (editor, settings). |
| `SegmentedControl` | Small mutually exclusive options (channels, Ask/History, units). |
| `ListItem` | Standard row with icon, title, subtitle, accessory, disabled reason. |
| `ListSection` (header) | Group header in lists. |
| `ReturnToGameBar` | Sticky bar to re-enter a live game from app context. |

**Feedback & status**

| Component | Purpose |
|---|---|
| `ConnectionStatusBanner` | Offline/reconnecting/maintenance/catching-up banner (§9.5). |
| `DeliveryStatus` | **Added to 04.** Per-intent delivery state `queued` / `sending` / `delivered` (receipt time) / `late` / `atRisk` / `rejected`; `variant` inline (message, card, hand item), button (replaces a primary button's label area), banner (full-width "Answer not delivered", §9.4), summary (top-bar outbox indicator with count). Assertive announcement for `atRisk`. |
| `OfflinePackManager` | Offline map pack card/list: size, free space, Wi-Fi state, progress, pause/resume, verify, test offline, update, delete (§4.5, P9). |
| `ActiveStrip` | Pinned strip of pending question, curses, freezes with countdowns. |
| `Sheet` (persistent) | Role-aware persistent bottom sheet on the Map tab. |
| `Countdown` | Server-time-anchored timer text (mm:ss / h:mm:ss, "≈" when unsynced); states which clock it runs on (`basis` game/wall/hider, §6.4). |
| `Countdown` (answer, game clock) | Countdown with normal/warning/overdue states for question deadlines; frozen during pause, rest and Move window. |
| `GameDayTimer` | Game day remaining + schedule chip (wall clock, room time). |
| `RunClock` | Hider clock (elapsed hiding time) with paused state, hidden-bonus suffix, and a `notStarted` state for the hiding period ("0:00 · starts when seeking starts", V2-3). |
| `ZonedTime` | **Added to 04.** Renders a `Temporal.ZonedDateTime` in room time with an optional secondary line in the viewer's local zone when it differs ("Sun 09:00 Zurich time · 08:00 your time"); DST notes; accessible reading with zone. Used in schedule, lobby, rest overlay, Games list (§8.6). |
| `ProgressBar` | Linear meter (thermometer distance, uploads, hand limit). |
| `ThermometerTracker` | Distance traveled vs target with start/end pins. |
| `Badge` | Counts and small status labels (unread, "Blocks questions"). |
| `Chip` | Filter/selection chips and status chips. |
| `LocationSharingPill` | Own location sharing state. |
| `Toast` | Transient confirmation ("Copied", "Message sent"). |
| `Banner` (inline) | Info/warning/error box inside content (e.g. curse requirement, rule tips). |
| `Skeleton` | Loading placeholders. |
| `EmptyState` | Illustration + message + action. |
| `ErrorState` | Error with retry. |
| `EmptyState` (locked) | Locked feature explanation + unlock CTA. |
| `Spinner` | In-button sending indicator. |
| `CoachMark` | First-run tooltips. |

**Inputs**

| Component | Purpose |
|---|---|
| `Button` | Primary/secondary/tertiary/destructive, loading & disabled-with-reason. |
| `IconButton` | Icon-only actions with label. |
| `FAB` (extended) | Android primary floating action (Ask / Answer / Create). |
| `TextField` | Single-line input with validation. |
| `TextArea` | Multi-line input (notes, reasons). |
| `CodeInput` | 6-digit email code with one-time-code autofill. |
| `CodeInput` | Room join code entry. |
| `HoldToConfirm` | Host force-resume, host start of a game day (§8.3–8.4). |
| ~~`PhoneInput`~~ | Not used in v1 (SMS sign-in removed, V2-7); keep in 04 only if it is cheap, for the future phone method. |
| `Checkbox` / `ChecklistItem` | Assertions and requirement checklists (with optional evidence slot). |
| `RadioGroup` | Single choice (size, station confirm). |
| `Switch` | Boolean settings. |
| `Stepper` | Rotations, card counts. |
| `DateTimePicker` | Game days and hard out. |
| `Select` (time zones) | Room time zone. |
| `Select` | Dropdowns (pause reasons, transit line picker). |
| `SearchField` | Filter lists (stations, cards, questions). |
| `MediaPicker` (with `Avatar`) | Profile photo / initials. |
| `AnswerControls` | Answer area of the answer sheet. **Variant change (in 04):** `mode=computed` (read-only computed result + explanation slot + single "Send answer: X" button; replaces the old hint slot), `mode=asserted` (warning banner, wait-for-fix, manual choices + truthfulness checkbox), `mode=trickster` (computed result + private "use your lie" toggle revealing choices). Choice sets: Yes/No, Closer/Further, Hotter/Colder, + "None on the map". |
| `AnswerControls` (place) | Tentacles: computed place name; in asserted/Trickster mode a picker over the map's candidate features + "Not within reach" (no free text; the map is the referee). |
| `StationPicker` | Searchable station list with distance (confirm station, Time Trap, Long Shot). |
| `QuestionCatalog` (pick mode) | Category → question list with availability/cost/disabled reasons (ask, Gilded Inquiry, Drained Brain, Soothsayer). |
| `Slider` (radar "Choose") | "Choose" radar distance with unit. |

**Game objects**

| Component | Purpose |
|---|---|
| `QuestionCategoryTile` | Question category with icon, cost, availability count. |
| `QuestionCard` (catalog, compact) | Question with repeat count, banned/disabled state. |
| `QuestionComposer` (cost preview) | "Draw N keep K × m" with modifiers. |
| `QuestionComposer` (uses) | **Variant change (in 04):** "This question uses" block listing the seekers'-side map features (nearest feature, division, line, candidate list) with `MiniMap` highlight, accuracy/"too close to call" note and Map rules link (§2.9.3). |
| `QuestionCard` | Feed/detail card for a question in all states. |
| `AnswerSummary` | Compact rendering of an answer. |
| `HiderCard` | Hider deck card face (time bonus, powerup, curse) with size-resolved values; sizes S/M/L for grid/picker/detail. |
| `CardSelectGrid` | Multi-select cards with constraints (discard costs, forced discard). |
| `DrawKeepPicker` | Draw N keep K with flip reveal and round indicator. |
| `HandTray` | Hand grouped by type with limit meter. |
| `CurseCard` | Active curse in compact/expanded, seeker/hider variants with badges, timers, checklist. |
| `CooldownList` | Named per-item cooldown timers (Jammed Door doorways, retry waits). |
| `Badge` (count) | "x of n" counters (questions remaining, losses, streaks). |
| `EvidenceCapture` | Photo/video/text evidence capture with checklist and metadata stripping. |
| `PhotoCapture` | Camera with zoom lock, aspect lock, framing guides, requirement checklist. |
| `ActivityTimer` | Start/stop timer with result entry (Bird Guide, Labyrinth, Strider, Strongman). |
| `DiceRoller` | In-app d6 (1–2 dice) or record physical result. |
| `CoinFlip` | Coin flip with prediction (Oracle). |
| `HangmanBoard` | Hangman mini-game (v1.x). |
| `ScoreBreakdown` | Line-item run score. |
| `ScoreBoard` (row) | Team rank, best run, live indicator. |
| `RunTimeline` (item) | Run timeline entries (question/curse/powerup/system). |
| `HidingOrderList` | Run order with status. |
| `LobbyTeamBoard` (team column) | Lobby team container accepting drag/drop. |
| `PlayerRow` (compact) | Avatar + name + readiness/health state. |
| `Avatar` | User/team avatar with presence. |
| `ChecklistItem` (readiness) | Readiness check with fix action. |
| `RulesSnippet` (in a sheet) | Rule text sheet with size-resolved values and diagrams; optional Map rules entry for the category. |
| `CategoryDefinitionCard` (`variant=row`; was `MapRuleEntry`) | **Added to 04 (§5.10).** One category in Map rules (§5.16): title + count, definition text, measuring rule, inclusions/exclusions, author's note, "not used in this size" state, "none on this map" state, [Show on map]. Collapsible (built on `Accordion`). |
| `UnlockChallenge` | Page/line/word challenge with convention illustration and caption (A12). |
| `SizePill` | S/M/L size indicator. |
| `DynamicUnit` | Renders a paired imperial/metric value from the **room's** set in game contexts (no user override, V2-2); from the locale default outside games. |
| `RoleBanner` | "You're hiding/seeking" transition content. |

**Feed**

| Component | Purpose |
|---|---|
| `FeedList` | Virtualized message list with date separators and unread marker. |
| `MessageBubble` | Text message with formatting, reply quote, edited state. |
| `MediaMessage` | Image/video grid in a message. |
| `VoiceMessage` | Voice message bubble with playback, waveform, speed and played state. |
| `VoiceRecorder` | Hold-to-record mic control in the composer (lock, cancel, timer). |
| `LocationPinMessage` | Pin card; opens in the Map tab, secondary "Directions" hand-off. |
| `SystemEventMessage` | System event line. **Variant to add in 04:** `catchUp` ("While you were offline…" summary, §9.9). |
| `ReactionBar` | Emoji reactions display & picker. |
| `Composer` | Text input with attachments and send, queued state. |
| `SegmentedControl` (channels) | Everyone / Seekers / My team with unread counts. |
| `MediaViewer` | Full-screen zoom/playback. |

**Maps** (map rendering itself owned by 02)

| Component | Purpose |
|---|---|
| `MapView` | Base map with layers, gestures, recenter. |
| `MiniMap` | Small non-interactive map for the answer explanation, ask preview, "This question uses" and rest overlay. |
| `Banner` (over `MapView`) | Offline / stale seekers' positions / tiles unavailable. |
| `LayerToggle` | Layer selector. |
| `PlayerMarker` | Live position with staleness fade. |
| `StationMarker` | Station with selection/excluded state. |
| `ZoneCircle` | Hiding zone (hider-only) and previews. |
| `EliminationMask` | Shaded eliminated areas. |
| `QuestionGeometryOverlay` | Radar/thermometer/tentacle/matching/measuring visualizations. |
| `PinMarker` | Generic pins (start pin, saved position, Time Trap, destination). |
| `BorderEditor` (tools) | Draw/circle/rect/import tools. |
| `MapCard` | Map list item with thumbnail. |

**Sharing & misc**

| Component | Purpose |
|---|---|
| `ShareLink` | Native share sheet / Web Share / copy fallback. |
| `InviteQR` | QR display with full-screen mode. |
| `QrScanner` | In-app QR scanning. |
| `PermissionPrimer` (pwaInstall) | PWA install guidance (iOS steps, Chromium prompt). |
| `PermissionPrimer` | Illustration + rationale + continue/not now. |
| `ChecklistItem` (diagnostics) | Permission/health row with live status and fix link. |
| `RoomCard` (live) | Games-tab card for a live game. |
| `RoomCard` | Upcoming room card. |
| `ShareResultImage` | Generated result image for sharing. |

**New or changed in revision 2 (for 04 to add):** `DeliveryStatus` (new),
`ZonedTime` (new), `CategoryDefinitionCard` `row` (was `MapRuleEntry`); variant changes to `AnswerControls`
(`mode` computed/asserted/trickster), `QuestionComposer` ("uses" block),
`RunClock` (`notStarted`), `SystemEventMessage` (`catchUp`). `PhoneInput`
leaves the v1 screen list.

---

## 12. Content and copy (V2-6)

No user-visible string is written in code: not in the client, the native
shells, or server-generated push, email and error text. All copy lives in
message catalogs keyed by stable IDs, and is reviewed by a human before
release. The i18n tooling (format, libraries, lint/CI enforcement, how
catalogs ship, OTA copy updates) is owned by 05. This section defines the
product side: what counts as copy, who writes and approves it, and how keys
are named.

### 12.1 What is copy

| Kind | Examples | Lives in |
|---|---|---|
| UI copy | Titles, labels, buttons, empty states, disabled reasons, tooltips, coach marks, accessibility labels and live announcements | UI message catalog |
| Errors | Every server error code + client-side validation | UI catalog, `error.*` (§12.5) |
| Notifications | N1–N39 titles, bodies, action labels | Server-rendered from the same catalog, `notif.*` (§7.2) |
| Emails | Verification code, sign-in code, new passkey, email changed, account deleted | `email.*` (subject, preheader, body blocks) |
| Onboarding & help | Welcome, primers, unlock instructions and counting conventions, help center articles, "How to play" tour | `onboarding.*`, `primer.*`, `unlock.*`, `help.*` |
| Share texts | Invite share text, result share card | `share.*` |
| **Game content** (not UI copy) | Card texts, question texts, rule chapters, curse clarifications, Map rules category definitions | Separate content files (owned by 01 for cards/questions/rules and by 02 for category definitions), with the same review status tracking |

Not copy: user-generated text (chat, team names, map names and notes),
proper names from map data (station and POI names).

### 12.2 Copy is written with the flow spec

- Every flow spec (each subsection in §2–§9 when it becomes a ticket) has a
  **copy table** next to its wireframes: key, source text in Unicode
  MessageFormat 2 (placeholders, `.match` plurals and selects, markup), a context note for reviewers
  and future translators ("Button, max ~20 chars, imperative"), the screen ID
  and the state where it appears.
- Wireframe text in this document is **illustrative draft copy**. The copy
  table is the source of truth.
- Components never contain copy. They take message keys or resolved strings
  as props. Gallery stories use the real catalog keys, so reviewers see copy
  in context.
- Rules for writing copy: no concatenation (whole sentences with
  placeholders), plurals via MF2 `.match`, units and times only through the
  MF2 functions and formatters (`:jl:distance`, `:jl:datetime`, `:jl:duration`;
  `DynamicUnit`, `ZonedTime`), never a hard-coded "km".
  Use D12 glossary terms consistently ("hiding zone", not "zone circle").
  Never include hider-sensitive data in templates that can reach seekers or
  lock screens (§7.1).
- **No AI-sounding copy.** Draft copy may come from anywhere, including the
  illustrative text in this plan and AI-assisted drafts, but every message is
  rewritten by a human before approval so it doesn't read like LLM output.
  Reviewers reject:
  - filler and hype words ("seamless", "effortless", "unlock the power of",
    "dive in", "get ready to…", "Oops!");
  - exclamation-heavy or chirpy tone, and emoji used as decoration;
  - "not X, but Y" framing, rhythm-of-three lists, em-dash asides;
  - over-explaining, and restating the title in the body.

  Copy should sound like the game: short, dry, a bit cheeky where it fits (the
  rulebook's own voice), and plain and exact for deadlines, errors and rules.
  A short voice guide with do/don't examples lives next to the catalog
  (`messages/VOICE.md`) and is part of the review checklist.

### 12.3 Review workflow

```mermaid
stateDiagram-v2
  [*] --> Draft: key added with flow spec
  Draft --> InReview: PR / copy review request
  InReview --> Draft: changes requested
  InReview --> Approved: human reviewer signs off
  Approved --> Draft: source text edited (re-review required)
  Approved --> Released: shipped in a build / catalog release
  Released --> Deprecated: key no longer used
  Deprecated --> [*]: removed after one release
```

- **Owners:** the author of the flow spec (designer or engineer) writes the
  draft. The **copy reviewer** (the product owner or someone they name)
  approves it. Game-content files are reviewed against the printed materials
  by the 01 content owner.
- **Status per message** is tracked in the catalog (draft / in review /
  approved / released / deprecated) with reviewer and date. Release builds
  fail if any referenced key is not `approved` (enforcement: 05). Dev and
  preview builds render unapproved strings with a subtle marker in the
  gallery and internal builds only.
- Editing an approved source text sends it back to `Draft`. **Keys are never
  reused** for a different meaning; change the meaning, change the key.
- **Pseudo-locale** (accented, +40% length) and **missing-key** checks run
  in the gallery and in screen tests, so layouts survive translation later.
- v1 ships with English only (source locale). Translations come later, and
  the context notes are written with translators in mind.

### 12.4 Message key naming

Format: `<area>.<screen>.<element>[.<variant-or-state>]`, lowerCamelCase
segments, semantic not visual (`sendButton`, not `blueButton`), and **no
screen numbers** in keys (IDs like G8 may be renumbered; keys must be stable).

| Area | Covers | Example keys |
|---|---|---|
| `common` | Shared words and actions | `common.action.cancel`, `common.action.retry`, `common.time.roomZoneSuffix` |
| `onboarding` | A1–A13 | `onboarding.welcome.title`, `onboarding.emailCode.resend`, `onboarding.passkey.unsupported` |
| `unlock` | A12–A13, unlock conventions | `unlock.challenge.instruction`, `unlock.convention.headingsCount`, `unlock.cooldown.body` |
| `primer` | A14/A15 | `primer.locationRun.title`, `primer.notifications.body` |
| `games` | H1–H4 | `games.home.emptyTitle`, `games.join.invalidCode` |
| `maps` | M1–M5, editor | `maps.editor.places.reviewQueueTitle` |
| `rules` | R1–R5, locked states | `rules.locked.fullRulebook` |
| `profile` | P1–P9 | `profile.preferences.authoringUnits`, `profile.offlineMaps.freeSpace` |
| `lobby` | L1–L7, §4.5 | `lobby.readiness.offlineMapNotReady`, `lobby.offlinePack.waitingForWifi` |
| `game` | G1–G38 (in-game screens) | `game.answerSheet.sendButton` (`"Send answer: {$answer}"`), `game.answerSheet.asserted.staleLocation`, `game.askSheet.uses.nearestFeature`, `game.mapRules.measuredTo.point`, `game.pause.resumeNeeds.side` |
| `feed` | Feed, channels, composer | `feed.composer.placeholder`, `feed.catchUp.summary` |
| `sync` | Delivery states, outbox, banners (§9) | `sync.delivery.atRisk`, `sync.banner.serverUpdate`, `sync.outbox.lastContact` |
| `notif` | N1–N39 | `notif.answerOverdue.title`, `notif.answerOverdue.body` |
| `email` | Emails | `email.verifyCode.subject`, `email.verifyCode.body.intro` |
| `error` | Error codes (§12.5) | `error.question.pending`, `error.auth.codeExpired` |
| `a11y` | Screen-reader-only strings not tied to a visible label | `a11y.countdown.milestone`, `a11y.map.seekerMarker` |
| `share` | Share texts | `share.invite.text`, `share.result.caption` |
| `help` | Help center, coach marks, tour | `help.coach.hider.zone`, `help.tour.step3.body` |

### 12.5 Errors reference codes

- The server returns errors as a stable **code + parameters** (05: RFC 9457
  problem details with a `code` from a central enum). The client renders
  `error.<code>` from the catalog, filling the parameters ("Seekers are only
  {$distance :jl:distance} away; this curse needs {$required :jl:distance}",
  MF2 with the game's units).
- Error UI (`ErrorState`, inline reasons, `DeliveryStatus` `rejected`) shows
  the human message, and in small secondary text the code and a short request
  reference ("Code: curse.lockActive · Ref 7F3K"), so support can find the
  trace.
- Every error code in the enum must have a catalog entry, and CI checks this
  (05). Unknown codes fall back to `error.generic` with the code shown, never
  to raw server text.
- Disabled-reason lines (§2.9.3, §2.9.6) use the same codes as the matching
  server rejections, so the reason shown before you try is the same as the
  one shown after a rejected attempt.

---

## Open questions

Resolved in revision 2 and removed: hiding clock start (V2-3, fixed), licensing
of card/rule text (V2-12, ignored; locked-user visibility proposed in §1.1),
unlock bank (V2-8), resume after pause and game-day start (V2-13), deadline
reminder timing (V2-13), agreed maps app (V2-1), SMS (V2-7), offline maps in
v1 (V2-5), units per user (V2-2). Earlier resolved items (locked users
creating rooms, announce end game, thermometer in progress, Randomize
deadline, hider not at a station, pending question during rest, curse timers
during Move, offline answer timestamps, unplanned outages, multi-person hider
location) remain as decided in PLAN.md and are not repeated.

1. **Locked users and the Rules tab (proposal, §1.1):** Quickstart, glossary
   and tour public; full rulebook and catalogs need an unlock outside a game;
   everything a game uses is readable inside it. Confirm.
2. ~~**Thresholds for "computed" vs "asserted" answers**~~ *(resolved)*:
   `FIX_MAX_AGE = PT60S`, `FIX_MAX_ACCURACY = 50 m` (02 §4.2.1). Borderline
   fixes stay computed and binding (hider-only hint to refresh, 01 §4.7);
   only a missing/unusable fix leads to an asserted answer.
3. ~~**Should seekers see the "answered without location check" flag?**~~
   *(resolved by V2-1 / 01 §4.7)*: yes, asserted answers are flagged to
   everyone.
4. ~~**Photo answers over slow links**~~ *(resolved; 01 and 05 §3.4 agree)*: answer counts at receipt of the intent
   carrying the photo hash, provided the upload completes (§5.6). Was: needs 01/05
   agreement; the alternative (receipt of the complete photo) penalises bad
   signal heavily.
5. ~~**Queued asks and curse casts offline**~~ *(resolved by 01 §8.2/§8.6,
   canonical)*: asks, answers, vetoes, discards and confirmations queue
   (judged at receipt); curse casts, Move, Duplicate and draws are
   online-only because they need fresh positions or server RNG.
6. **Offline map pack required?** Default: recommended (⚠), with a room
   setting to require it for native players.
7. ~~**Host early start of a game day**~~ *(resolved by 01 §2.8)*: the host
   can start any time during rest, including early, with an explicit
   confirmation.
8. **Event timestamps in room time** for everyone in a game (§8.6) rather
   than each viewer's local zone. Confirm.
9. **Answering from a notification:** with computed answers, an inline
   "Send: NO" action on the push would be safe and fast. Still not offered,
   because the hider should see the explanation (GPS sanity). Revisit after
   field tests.
10. **Hard out mid-run scoring:** default — run ends at hard out and is scored
    as if found (01 `hardOutRunPolicy = score_as_found`).
11. **Deck size visibility to seekers.** Default hidden.
12. **Fizzled curses (dice cost failed):** do seekers see that a curse was
    attempted? Default no.
13. **Hiding order reveal time** for scheduled games: at start (default) or in
    lobby?
14. **Ties:** no tie-break defined in rules; show shared first place.
15. **Hiding spot correction / station-distance thresholds** (still open per
    V2-13): one update to the nearest valid spot (§5.11) vs a nudge radius
    (02).
16. **Rated-place conditions** (Shrewd Critic's "4.3 stars on Google Maps"):
    the map has no ratings, so this stays an honor-system assertion. Should
    the card text be adapted in the content files? (01)
17. **iOS Live Activities:** a minimal run Live Activity is now v1 because it
    pairs with the *When In Use* sharing session (05 §8.1); richer variants
    stay v2. Confirm the minimal content.
18. **Web seekers:** allowed with warning, or should host be forced to accept
    "external tracker" override?
19. **Hangman in-app mini-game** v1 or v1.x.
20. **Passkey-incapable devices:** email-code sign-in as a fallback until a
    passkey is added (§3.1). Acceptable under V2-7, or block sign-up on such
    devices?

## Dependencies on other sections

- **01_game_model:** run/game state machine (§5.1) incl. V2-3 hider clock
  start; the curse effect model (badges, casting-cost types, eligibility),
  now split into computed / map-checked / asserted conditions (§2.9.6);
  question catalog per size & unit set; answer provenance
  (computed / asserted-location / Trickster) as event data with visibility
  rules (§2.8); deadline and reminder schedule (V2-13); pause-resume
  approvals (pauser + one per side, host force-resume) and game-day start
  (host or one per team) (§8.3–8.4); receipt-time semantics for queued
  intents incl. found, pause, veto and photo-hash answers (§9.2, §5.6);
  Trickster lie accounting; corrections limited for computed answers;
  score breakdown items incl. "hiding period (not counted)"; card/question
  texts as content files (V2-6).
- **02_maps:** answer computation for radar/thermometer/matching/measuring/
  tentacles and map-checked curse conditions (V2-1), with explanation
  geometry for the hider's visual and the seekers' "This question uses"
  block; the category definitions and data that drive Map rules (§5.16) and
  the author review queue; elevation source for sea level; transit-line
  stopping patterns; offline pack contents, sizes, verification and delta
  updates (§4.5); local (on-device) computation with the shared geo engine
  so offline hider answers match the server; stale-location and trail
  rendering; end-game detection; station ranking for confirm-station;
  "flag for map author" intake.
- **04_design_system:** every component in §11; new `DeliveryStatus`,
  `ZonedTime`, `CategoryDefinitionCard` `row`; variant changes to `AnswerControls`,
  `QuestionComposer`, `RunClock`, `SystemEventMessage`; `Formatters` taking
  Temporal values; role tint tokens; platform variants for navigation and
  sheets (behaviour per §1.2 regardless of framework); outdoor theme; motion
  and haptics for delivery states; accessibility rules in §10.2; gallery
  stories using real catalog keys and pseudo-locale (§12).
- **05_tech_stack:** framework decision (React Native + Expo vs Svelte +
  Capacitor 9) and whether navigation chrome is native; §1.2 is the
  behavioural acceptance test. Also: outbox, idempotency, optimistic layer and
  stream resume (§9); resumable uploads and background transfer (§9.6);
  offline storage and persistence on web/native (§4.5, §9.3); local
  notifications for offline deadlines (§7.1); live/OTA updates applied only
  at safe moments and protocol compatibility during live games (§9.10);
  i18n tooling, catalog format, review-status storage and CI enforcement,
  server-side rendering of push/email text (§12); error code enum (§12.5);
  Temporal on all platforms and the wire formats (§6.4, §8.6); auth (email
  OTP + passkeys, Apple, Google; SMS later) and unlock import/verification
  (V2-8); deep links; push delivery (APNs, FCM, Web Push incl. iOS PWA);
  Android foreground service + ongoing notification; location pipeline and
  offline buffering; maintenance/deploy signalling on Railway (V2-9).
