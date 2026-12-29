# Pause and rest: PauseOverlay, RestPeriodScreen, GameDayTimer

04 §5.6; 03 §8; V2-4, V2-13. Status: `beta`. Message keys: `game.pause.*`,
`game.rest.*`, `game.day.*` in `messages/en/game-pause.json` (all `draft`).
Views only: the props come from the game lifecycle state (RULES-04, RULES-05).

## PauseOverlay

A full-screen takeover (`FullScreenTakeover`, kind `pause`). `reason`, `note`,
`pausedBy`, `pausedAt`, `clocks`, `requirements`, `resumeRequested`,
`resumesAt`, `host`, `onRequestResume`, `onWithdraw`, `onForceResume`,
`onOpenChat`.

- Says who paused, why and when, then what the resume needs: the pauser and one
  member of each side, each "In position" or "Waiting", with Nudge for the ones
  missing.
- The clocks that stopped are paused `Countdown`s at full contrast.
- Request resume, and "Keep paused" to take it back. The host has "Resume now":
  it asks first, says how many are not in position, and is a hold.
- With `resumesAt` it counts down and the buttons go away.
- It says that locations are not shared while it shows (D6).

## RestPeriodScreen

A full-screen takeover (kind `rest`), dismissible. `day`, `startedAt`,
`nextStart`, `viewerTimeZone`, `clocks`, `position` (a slot for the map
thumbnail), `positionLabel`, `checkOpen`, `lines`, `positionCheck`,
`inPosition`, `host`, `skipped`, `onInPosition`, `onStartDay`, `onOpenChat`,
`onClose`.

- The next start is a `ZonedTime` in the game's zone, with the viewer's time
  when it differs and a note when the clocks change, and a `Countdown` to it.
- The day-start check lists each team with who confirmed. "I'm in position"
  confirms for the viewer's team. Away from the saved position it says how far
  in words and asks to confirm anyway.
- The host starts the day at any time: it lists what it skips, always in view,
  above a hold.

## GameDayTimer

`day`, `endsAt` (a zoned time), `kind` (`dayEnd`, `hardOut`), `variant`
(`header`, `chip`), `now`. "Day 1 · ends 21:00" and the time left, on the wall
clock. The screen shows the chip in the last 30 minutes of a day and in the last
two hours before the hard out.

## PauseControl, PauseSheet, DayStartTakeover (SCR-14)

`PauseControl` is the Game tab's "Pause game". `status` is `idle`, `sending`,
`refused`, or `notDelivered`: the server has not received the pause, so the game
is still running, and a red notice says to tell the others by call or message
(03 §8.4) with "Try again now". `PauseSheet` asks for a reason (Safety is chosen
when it opens) and an optional note of up to 200 characters, and "Pause now"
needs no second confirmation. On a wide window `Sheet` is the side panel.
`DayStartTakeover` is the short "Day 2 has started" (`FullScreenTakeover` kind
`start`). `PauseOverlay` and `RestPeriodScreen` take a `notice` for the reason
the last host action did not happen. `RestPeriodScreen`'s `nextStart` is
optional: after the last scheduled day nothing is next and the host starts it.

## What remains for `stable`

All: 310% font scale, screen reader passes, greyscale and CVD review, device
checks, design sign-off, `reviewed` copy. Specific:

- The resume check against the pause snapshot (distance, native pre-check) is
  passed in as `positionCheck`; the sheet that asks for it is not built.
- The seeker's and the hider's saved positions are the screen's: who may see
  which is a RULES-12 projection, and a privacy review is open.
- The 10-second resume countdown follows the server's `resumesAt`. The rules
  resume the game at once when the approvals are in, so the screen never sets
  it. Nudge, and "Keep paused" to withdraw, have no intent or route yet.
