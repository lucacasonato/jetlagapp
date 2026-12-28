# Dice: DiceRoller, CoinFlip

04 §5.9.9, D1; RULES-08, RULES-10b. Status: `beta`. Message keys: `game.dice.*`,
`game.coin.*` in `messages/en/game-curses.json` (all `draft`).

Neither component makes a random number. The result of a roll that matters is
the server's (D4), or a roll of a physical die or coin that a player typed in.
They render a `result` and say where it came from.

## DiceRoller

`label`, `result` (`null` before there is one), `source` (`server`, `physical`),
`rolling`, `noEffectOn`, `outcomes`, `onRoll`, `onEnter`, `disabled`,
`disabledReason`.

- Idle: a 3D die resting turned between two faces on a felt tray, "Roll for me"
  (when `onRoll` is given) and "Enter a physical roll" (when `onEnter` is
  given). The entry is six face buttons drawn as pips and "Use this result".
- Rolling: the die is thrown and tumbles (`motion.ts`, `DieMotion`), and the
  text says "Rolling". On a result it slows onto that face over its last bounces
  and rocks still; only then do the number and the announcement appear. It never
  comes to rest on, writes or announces a number that is not the result. With
  reduced motion it does not move and the result fades in.
- Result: the pips of the face, the number, who rolled, "No effect" for a face
  in `noEffectOn` (Endless Tumble, Jammed Door), or the outcome text of the
  face.
- The die is an image named "Door roll: rolled 4". The result is a status
  region.

## CoinFlip

`label`, `result` (`heads`, `tails`), `source`, `flipping`, `called`, `onFlip`,
`onEnter`. The same states. With `called` and a result it says whether the call
was right (Curse of the Oracle). Heads and tails differ by word and by a struck
emblem (sun, moon). The brass coin is tossed towards the viewer, spins end over
end with its reeded edge showing, falls onto the result, bounces once and
wobbles flat (`CoinMotion`). With reduced motion the side fades in.

Both play a selection tick through the haptics service when the result lands,
with the motion or without it.

## What remains for `stable`

All: 310% font scale, screen reader passes, greyscale and CVD review, device
checks, design sign-off, `reviewed` copy. Specific:

- Dice with more than six sides (the rules need none yet).
- The Jammed Door and Gambler's Feet re-rolls (repeated rolls with a history)
  are a screen concern on top of this component.
