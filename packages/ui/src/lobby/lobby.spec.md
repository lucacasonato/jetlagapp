# Lobby: LobbyTeamBoard, InviteQR, ShareLink, UnlockChallenge, UnlockBadge, RoomSettingsSummary, HidingOrderList, RoomCard

04 §5.4. Status: `beta`. Message keys: `lobby.board.*`, `lobby.invite.*`,
`lobby.share.*`, `lobby.room.*`, `lobby.roomCard.*`, `lobby.hidingOrder.*`,
`unlock.challenge.*`, `unlock.badge.*` (all `draft`).

## LobbyTeamBoard

`teams` (`BoardTeam[]`), `unassigned`, `editable`, `hidingOrder`, `shuffling`,
`onMove`, `onReorder`, `onShuffle`, `onRemoveTeam`. A view: it reports every
change and draws the lists it is given next.

- Two ways to move a player: dragging a row onto a team (Pointer Events: mouse,
  finger, pen), and the "Move {name}" menu on every row ("Move to {team}",
  "Remove from team"). The menu is the mandatory non-drag way, and the way for a
  keyboard and a screen reader. A move is announced.
- Drag rules (`drag.ts`): a mouse lifts the row after 4 px. A finger lifts it
  after 4 px on the handle (the only part with `touch-action: none`), or after a
  250 ms hold anywhere on the row; a finger that moves more than 8 px before the
  hold is a scroll and nothing lifts. The lifted row follows the pointer with a
  raised shadow, the team under it is highlighted, the page scrolls within 72 px
  of the edge, and a light haptic plays on pickup and on drop. Escape puts the
  row back. The handle shows on every editable row.
- The hiding order has earlier/later buttons per team and a "Shuffle order"
  button. The caller draws the order (the board never calls a random function).
  Teams reorder with a short flip animation, off with reduced motion.
- With `onRemoveTeam`, each team has a "…" menu with "Remove team"
  (destructive). The board only reports it; the caller asks first when it
  should. One "…" menu on every platform: its items can go to the native menu on
  iOS and Android, so there is no swipe action.
- Read only (`editable` off): no menus, buttons or drag.

## InviteQR

`url`, `roomName`, `code`, `expiresAt`, `state` (`valid`, `expired`,
`regenerating`), `size`, `onRegenerate`, `onDisplay`. Encodes the `url` it is
given (the server issues it, SRV-06). QR via `uqr` (error correction M), drawn
as one SVG path, dark on light in every theme. The link, the join code and the
expiry are written beside it. Expired is crossed out. `onDisplay(true/false)` is
for the shell to raise the brightness while a valid code is on screen.

## ShareLink

`url`, `onCopy`, `onShare`, `confirmFor`, `showUrl`. The host does the copy and
the share sheet. "Link copied" shows for 2 s and is announced.

## UnlockChallenge, UnlockBadge

`product` (`base`, `exp1`), `challenge` (`component`, `page`, `line`, `word`,
`lineRule`: AUTH-04's prompt), `attemptsLeft`, `skipsRemaining`, `state`
(`idle`, `verifying`, `wrong`, `lockedOut`, `success`), `blockedUntil`,
`onSubmit`, `onNewQuestion`. Shows what AUTH-04 issues, takes the word, reports
it. The server decides. The component and the line rule are named by
`unlock.component.<id>` and `unlock.lineRule.<id>`, so a new id needs only a
catalog entry. Lockout shows a cooldown Countdown (needs a `ClockProvider`).
Wrong shakes (not with reduced motion) and shows the message. The copy is
AUTH-04's (`unlock.intro.*`, `unlock.answer.*`, `unlock.skip.*`,
`unlock.success.*`); only the attempts, lockout and cooldown lines are new.
`UnlockBadge` (`products`) is the check tags.

## RoomSettingsSummary

`room` (`RoomSettingsView`), `viewerTimeZone`. Read only: size (a `SizePill`),
units, time zone, the pinned map with its version, rotations, the expansion flag
when given, the game days and the hard out. A description list. Game days and
the hard out are `ZonedTime`s in the room's zone with the viewer's time as a
second line, so it needs a `ClockProvider`. When `map.latestVersion` is newer
than the pinned `map.version`, a tag says so; the pin does not move. No game
days reads "No game days. One session."

The views in `room.ts` follow `Room` and `RoomSettings` of the game model (01
§1.2). A controller maps the server's room (SRV-06) and the map version
(MAP-06a) to them; neither was merged when this was written, so the field names
are the model's and not yet checked against the API's.

## HidingOrderList

`runs` (`HidingRunView[]`: `team`, `status`, `score`), `compact`. One row per
run, in play order, so a team repeats with more than one rotation. Status is
`done`, `current`, `next` or `upcoming`, always a word and an icon.
`runStatus(index, current)` gives the status of a run; before the game starts
`current` is -1. A row is read as one sentence ("Run 3 of 6, Foxes, next", with
the hiding time when the run is done). `compact` drops the team mark. No runs
shows "The order is drawn when the game starts."

## RoomCard

`variant` (`live`, `upcoming`, `past`), `room` (`RoomCardView`), `role`,
`paused`, `runClock`, `badges`, `winner`, `viewerTimeZone`, `onPress`. The whole
card is one button; its name is its own content in reading order (a label of our
own would fail "label in name", because the visible words must be in the name).
Live shows the run clock for the role (the hider's own time, a seeker's elapsed
time, nothing for a spectator; the hider's bonuses never reach another role) and
a Paused tag with `paused`. Upcoming shows the start, past the end and the
winner. `badges` are a waiting question and the curses the viewer may see; the
controller decides what that is. Needs a `ClockProvider`.

## What remains for `stable`

All: 310% font scale, screen reader passes, greyscale and CVD review, device
checks, design sign-off, `reviewed` copy. Specific:

- LobbyTeamBoard: touch drag is tested with touch pointer events (Chromium,
  WebKit) and real touch on Chromium only; a check on real iOS and Android
  WebViews (scroll against hold, edge scroll) and of the menu is still open.
- InviteQR: scan test with a phone camera in sunlight and on iOS and Android
  devices; brightness boost needs the shell (`onDisplay`); the boarding-pass
  artwork against the physical game.
- UnlockChallenge: the "grab your rulebook" illustration and the line-counting
  illustration (03); the expansion question (`unlock.expansion.question`) is the
  screen's, not this component's.
- RoomSettingsSummary: field names against SRV-06's room API and MAP-06a's
  version info; the rule switches (curse lock, dice mode and so on) are not
  shown; the copy for units and rotations.
- HidingOrderList: the lobby reveal's animation is the screen's (SCR-06); the
  hiding time of a done run against DS-12's scores.
- RoomCard: the card's look in a long Games list on a device; what a spectator
  may see of curses and questions (privacy review).
