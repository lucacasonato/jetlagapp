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

- Idle: a blank die, "Roll for me" (when `onRoll` is given) and "Enter a
  physical roll" (when `onEnter` is given). The entry is six face buttons and
  "Use this result".
- Rolling: the die turns and says so. It never shows a number that is not the
  result.
- Result: the pips of the face, the number, who rolled, "No effect" for a face
  in `noEffectOn` (Endless Tumble, Jammed Door), or the outcome text of the
  face.
- The die is an image named "Door roll: rolled 4". The result is a status
  region.

## CoinFlip

`label`, `result` (`heads`, `tails`), `source`, `flipping`, `called`, `onFlip`,
`onEnter`. The same states. With `called` and a result it says whether the call
was right (Curse of the Oracle). Heads and tails differ by word and by glyph.

## What remains for `stable`

All: 310% font scale, screen reader passes, greyscale and CVD review, device
checks, design sign-off, `reviewed` copy. Specific:

- Dice with more than six sides (the rules need none yet).
- The tumble is a rotation. A tumble with the real face landing (motion) and the
  roll haptic are not built.
- The Jammed Door and Gambler's Feet re-rolls (repeated rolls with a history)
  are a screen concern on top of this component.
