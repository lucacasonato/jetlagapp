# Session: ReturnToGameBar, LocationSharingPill

04 §5.3. Status: `beta`. Views: props in, callbacks out.

## ReturnToGameBar

`game` (the game's name), `state` (`live`, `paused`, `resting`), `clock` (the
formatted run clock), `pendingQuestion`, `pendingDelivery`, `onPress`.

- The whole bar is one button. Its name is its content in reading order: "Return
  to game", the game, the state, the clock, "Question waiting" and "Not
  delivered", so a screen reader hears the full summary.
- The state is a word as well as a dot (filled for live, an outline for paused
  and resting).
- It sits sticky above the tab bar. The shell sets `--wp-return-bar-offset` to
  the tab bar's inset. On iOS and Android it floats as a rounded card.
- Undelivered intents show a dot badge with its own name. The DeliveryStatus
  badge (DS-06) replaces it.

## LocationSharingPill

`state` (`sharing`, `stale`, `notSharing`, `private`, `paused`,
`bufferedOffline`), `age` (`Temporal.Duration`, for `stale`), `onPress`.

- Always a text label ("Sharing", "Stale 4m", "Not sharing", "Private",
  "Paused", "Buffering offline"). The icon and the tone back it up.
- With `onPress` it is a button (opens the diagnostics), else a plain label. The
  visible pill is 32 px; the hit area is 48 px.

## Message keys

`game.returnBar.*`, `common.sharing.*`. All are `draft`.

## Remaining for `stable`

Common list as in `flow.spec.md`, and:

- ReturnToGameBar: follow the TabBar inset per look once DS-05 lands
  (`TODO(DS-05)`); use RunClock and DeliveryStatus from DS-06; the bar over the
  native iOS tab bar (S5 spike).
- LocationSharingPill: the stale threshold and `age` come from the server (05
  §8.1), so the text needs a check against real gaps; the live update of `age`
  belongs to the controller.
