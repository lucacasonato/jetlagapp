# Curses: CurseCard, CurseCastFlow, PowerupPlayFlow, EvidenceCapture

04 §5.6, §5.9.8, §5.9.9. Status: `beta`. Message keys: `game.curse.*`,
`game.cast.*`, `game.evidence.*`, `game.powerup.*` in
`messages/en/game-curses.json` (all `draft`). The text of a curse, its cost and
its clear requirement are the content catalog's (`card.<id>.text`,
`card.<id>.cost`, `clear.<id>.requirement`, `condition.<id>.label`), bound to
the size and units of the game before they get here. Views only (V2-17): the
screens build the props from RULES-09 to RULES-11 and send the intents.

## CurseCard

`name`, `text`, `clarification`, `state`, `variant` (`full`, `feed`, `compact`),
`viewer`, `blocks`, `castBy`, `castAt`, `cost`, `conditions`, `clearEvidence`,
`timers`, `counters`, `penalty`, `actions`, `onPress`.

- States: `casting`, `castQueued`, `active`, `activeBlocking`,
  `awaitingVerification`, `cleared`, `expired`, `autoCleared`, `penaltyAwarded`,
  `cancelled`. Each is a word and a glyph. An ended curse has no timers and no
  actions.
- A blocking curse says what it blocks (questions, transit or both).
- Seekers get the card with a danger frame. The hider gets the same card with
  "You cast this".
- Timers are `Countdown`s that render the server's deadline state, so a pause
  shows a frozen value. Counters ("1 of 3") are text and pips.
- Computed conditions are `ChecklistItem`s with the map version.
- The compact variant is one line for the active strip: a button named with the
  state, and the first timer beside it.

## CurseCastFlow

A large sheet with a step header: choose, pay the cost, parameters (a slot, only
when the curse has any), review. `options`, `chosen`, `cost`, `discarded`,
`step`, `parameters`, `parametersValid`, `preview`, `casting`, `offline`,
`onCast`, `onCancel`.

- A curse that cannot be cast shows why and cannot be chosen.
- The cost step has one body per kind of cost: `discard` (CardSelectGrid),
  `dice` (DiceRoller), `coin`, `physical` (EvidenceCapture), `condition` (a
  checklist line, with the hider asserting only when locations are stale),
  `number`, `none`. `costVerdict` says whether the step can move on.
- Next stays off until the step is complete and says why. Back keeps the
  choices. Review shows the card as the seekers will see it. Cast is a hold, and
  is off while offline (01 §8.6).
- Nothing is sent until `onCast`. Closing the sheet calls `onCancel`.

## PowerupPlayFlow

A sheet for each powerup: `veto`, `randomize`, `draw`, `discardDraw`,
`duplicate`, `move`, `timeTrap`. `card`, `effect`, `hand`, `target`, `choice`,
`chosen`, `moveWindow`, `moving`, `placement`, `onPlay`. Veto and Randomize name
the pending question. Discard-and-draw and Duplicate ask for cards first (the
choice is `CardSelectGrid`). Time Trap asks for a station in the `placement`
slot. Move is confirmed by hold, says what it discards, tells the hider that the
seekers learn the current station, and once accepted shows the window as a
timer, with the seekers frozen and the hider's clock stopped.

## EvidenceCapture

`requirements`, `items`, `sources`, `multiple`, `caption`, `offline`, `onPick`,
`onRemove`, `onRetry`, `onSubmit`. The pickers are the shell's (`MediaPicker`,
NAT-07a): `onPick` gets the files and the source. Each item shows capturing,
uploading (with progress), waiting for a connection, sent or not sent (with
Retry). Metadata is stripped before upload (D6). Sending is off while anything
is capturing or failed.

## What remains for `stable`

All: 310% font scale, screen reader passes, greyscale and CVD review, device
checks, design sign-off, `reviewed` copy. Specific:

- `CooldownList` (Jammed Door doorways) and `ActivityTimer` (Bird Guide,
  Strider) are not built. Curses with them show a plain `Countdown` for now.
- Per-curse parameter pickers (Drained Brain's three questions, Gilded Inquiry,
  Travel Agent, Passenger Princess) are the screen's, in the `parameters` slot.
- `EvidenceCapture` takes the resumable-upload states as props (SRV media,
  NAT-07b). The camera with guides and zoom lock is `PhotoCapture`, a later
  component.
- `TricksterOverride` and the `TimeTrapMarkerCard` are not built.
- The "Undo cast" audit and the dispute flow are actions the screen passes.
- The curse slam into the feed (motion) is not built. The app plays a success
  haptic when a cast is delivered.
