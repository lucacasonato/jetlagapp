# Lobby: LobbyTeamBoard, InviteQR, ShareLink, UnlockChallenge, UnlockBadge

04 §5.4. Status: `beta`. Message keys: `lobby.board.*`, `lobby.invite.*`,
`lobby.share.*`, `unlock.challenge.*`, `unlock.badge.*` (all `draft`).

## LobbyTeamBoard

`teams` (`BoardTeam[]`), `unassigned`, `editable`, `hidingOrder`, `shuffling`,
`onMove`, `onReorder`, `onShuffle`. A view: it reports every change and draws
the lists it is given next.

- Two ways to move a player: dragging a row onto a team (pointer), and the "Move
  {name}" menu on every row ("Move to {team}", "Remove from team"). The menu is
  the mandatory non-drag way. A move is announced.
- The hiding order has earlier/later buttons per team and a "Shuffle order"
  button. The caller draws the order (the board never calls a random function).
  Teams reorder with a short flip animation, off with reduced motion.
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

## What remains for `stable`

All: 310% font scale, screen reader passes, greyscale and CVD review, device
checks, design sign-off, `reviewed` copy. Specific:

- LobbyTeamBoard: touch drag is not built (the menu covers touch); drag onto an
  empty team on iOS/Android WebViews is untested; real-device check of the menu.
- InviteQR: scan test with a phone camera in sunlight and on iOS and Android
  devices; brightness boost needs the shell (`onDisplay`); the boarding-pass
  artwork against the physical game.
- UnlockChallenge: the "grab your rulebook" illustration and the line-counting
  illustration (03); the expansion question (`unlock.expansion.question`) is the
  screen's, not this component's.
