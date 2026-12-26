# Time: ClockProvider, Countdown, TimerChip, RunClock, ZonedTime

04 §5.5, §5.9.1, §5.9.2. Status: `beta`. Message keys: `game.countdown.*`,
`game.runClock.*`, `game.zonedTime.*` (all `draft`).

## The clock

`ClockProvider` (`clock`, `offset`, `online`, `ticking`) gives the time
components server time: the local `Clock` plus the server offset, a
`Temporal.Duration` (CLI-02a estimates it, this package only applies it).
Components read `clock.now()` from the context; they never read a host clock.
The provider re-reads it at each whole second of server time
(`untilNextSecond`), stops while the page is hidden and re-reads when it shows.
Tests and the gallery give it a `FakeClock` with `ticking="manual"`, and move it
with `refresh()` (`ClockStage` and `ClockScrubber` are the story harness).
`online` only adds an "Offline" mark: the deadlines do not move (R9).

## Countdown

`kind`, `label`, `deadline`, `startedAt`, `basis`, `remainingAtPause`,
`pausedAt`, `pausedReason`, `doneAt`, `size` (`xl`, `l`, `m`, `s`, `chip`),
`showRing`, `thresholds`, `overdueBehaviour`, `announceAt`, `deliveryPending`,
`extendedBy`, `now`, `compact`, `calm`.

- It renders from the deadline state the server sends, not from a local count.
  `countdownView` (pure, unit tested) maps `now`, `deadline` and the pause
  fields to a state and the number to show. Paused shows `remainingAtPause`
  exactly, whatever the clock says. An extension (outage grace, 01 §3.2) is a
  later `deadline`: nothing is added locally. `extendedBy` only says by how
  much, and announces it.
- "Starts in" (scheduled) is read before the time; other state words follow it.
- States: `scheduled`, `normal`, `attention`, `urgent`, `critical`, `overdue`,
  `paused`, `done`. Thresholds per kind are in `defaultThresholds` (answer 2 min
  / 1 min / 15 s, photo 5 min / 2 min / 30 s, hiding period 10 / 5 / 1 min, game
  day 30 / 10 / 1 min). Each state adds an icon, a word and a heavier frame.
- Digits (`formatCountdown`): `m:ss` under an hour, `h:mm:ss` under a day,
  `2d 03:05` beyond. Built from the duration's fields with the locale's numerals
  and the colon of the spec, not from `Intl.DurationFormat`. Remaining time
  rounds up, time over rounds down.
- `basis` (`game`, `wall`, `hider`) defaults per kind (`DEFAULT_BASIS`) and is
  written under the numerals ("Game time"). The server sends it with each
  deadline.
- Look: brand-consistent. `critical` uses the pending-urgent token pair (the
  checked white-on-red).
- A11y: `role="timer"`, name "{label}, {duration} remaining" (also overdue,
  paused, scheduled, done). Thresholds, going overdue, a pause and an extension
  are announced once each through the Announcer; the first render announces
  nothing. Ticking digits are never in a live region.
- Motion: urgent pulses, critical flashes its frame, at 1 Hz. Both stop with
  reduced motion (the duration tokens are zero).
- Haptics: none yet (no haptics service exists in this package).

Countdown also takes `showLabel`, which draws the label above the digits (it
wraps). With `showRing` the ring is a circle round the digits, measured from
their width, so it never cuts them. Warning states keep the numerals at 6:1 or
better on their container; the hatch of overdue and paused is faint.

## TimerChip

The Countdown at `size="chip"`: icon, digits, frame. Same props for the deadline
and the pause. Used for the resend cooldown, with `calm`: a wait nobody is
racing stays in the normal state to the end (no warning colours, no
announcements).

## RunClock

`state` (`notStarted`, `running`, `paused`, `stopped`), `elapsed`,
`runningSince`, `pauseReason`, `variant` (`hero`, `compact`, `seekerView`),
`bonuses`, `showProjected`, `doubled`, `viewer`, `now`.

- Shows the hider clock the rules derive (01 §3.1) and adds the time since
  `runningSince` while running; it never runs backwards. `notStarted` shows 0
  and "Starts when seeking starts".
- Privacy: `visibleBonuses` returns the bonuses only for the hider in `hero` and
  `compact`. A seeker, a spectator and `seekerView` never get them, whatever was
  passed in (unit tested). `viewer` defaults to the game context's, then to a
  seeker.
- A11y: "Hiding time 1 hour 12 minutes. Plus 18 minutes of time bonuses in
  hand."

## ZonedTime

`value`, `viewerTimeZone`, `format` (`time`, `date`, `datetime`, `relative`),
`showSecondary`, `now`. Inside a game the value is shown in the game zone. A
second line gives the viewer's time when the wall clocks differ at that instant.
Days with a clock change get a note, and a wall time that happens twice is
flagged. One sentence names both times. The zone is named by its city
(`Europe/Zurich` is "Zurich"), not localised yet.

## What remains for `stable`

All five: 310% font scale check, VoiceOver and TalkBack passes (timer behaviour
especially), greyscale and CVD review, on-device checks, the render budget on a
Pixel 6a class phone, design sign-off, and `reviewed` copy. Specific:

- Countdown and TimerChip: haptics (`haptic.warning` at urgent) need the haptics
  service; the chip's `h mm` form at Dynamic Type 200% and above; the Android
  wavy ring; check that only digits re-render on a device.
- RunClock: privacy review of every caller (SCR-07a) against `visibleBonuses`;
  the "×2" banner placement for the Seventh Seal.
- ZonedTime: localised zone names.
