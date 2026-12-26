# Game atoms: SizePill, SizeValue, DynamicUnit, TeamBadge, PlayerAvatarStack, PlayerRow, RoleBanner

04 §5.4. Status: `beta`. Message keys: `game.size.*`, `game.sizeValue.*`,
`game.dynamicUnit.*`, `game.team.*`, `game.avatarStack.*`, `game.player.*`,
`game.roleBanner.*` (all `draft`).

## SizePill

`size` (`small`, `medium`, `large`), `display` (`letter`, `short`, `long`),
`tone` (`solid`, `outline`), `selected`, `disabled`, `disabledReason`,
`onPress`.

- Static, it is an image named "Small game" with the letter hidden. With
  `onPress` it is a toggle button; `selected` fills the pill with the accent and
  adds a check (not on the letter display), without changing its size,
  `disabled` with a reason stays focusable and dashed.
- A button's name is its text ("Small"). With the letter display the long form
  is added as hidden text.

## SizeValue

`values` (per size), `format` (a value to text), `current`, `showAll`. Shows the
current size's value, or all three with the current one emphasised. The spoken
form is one sentence for all three. `current` defaults to the game context's
size.

## DynamicUnit

`imperial`, `metric` (the rules' paired lengths), `showAlternate`. No unit prop.
Inside a game it reads the game's unit system, outside the locale picks. Values
are never converted. `showAlternate` adds the other system and only works
outside a game. Visible short ("¼ mi"), spoken long ("a quarter mile").

## TeamBadge, PlayerAvatarStack, PlayerRow

- `TeamBadge`: `name`, `slot`, `memberCount`, `role` (`hiding`, `seeking`,
  `spectating`), `size`. There are no team colour tokens yet: the six slots have
  six mark shapes, and the side is a dashed frame (hiding) or a solid one
  (seeking) plus the word. One sentence names it.
- `PlayerAvatarStack`: `players`, `max`, `size`, `team`. Overflow is "+N". One
  image named "Team Blue: Ana, Ben and 2 more" (locale list format).
- `PlayerRow` (a `List` row): `player`, `host`, `you`, `owner`, `ready`,
  `offline`, `locationSharing`, `onPress`, `actions`. Every state has an icon
  and a word, in three places: a chip at the end for the state that matters most
  (offline, else ready or not ready), a small line under the name for the rest
  (you, host, has the game, location, in that order) that wraps from the start
  edge, and the presence on the avatar. The name starts next to the avatar in
  either direction.

## RoleBanner

`role`, `phase` (`hidingPeriod`, `seeking`, `endGame`, `paused`), `runIndex`,
`runCount`, `announceEndGame`, `compact`. The first line is the icon and the
role. The second is the phase as a pill (paused has a pause icon), the run and
the hider's private mark, aligned under the role and wrapping from the start. A
seeker's end game phase shows as "Seeking" unless `announceEndGame` is on.
Region named "You are hiding. Seeking. Run 3 of 6."

## What remains for `stable`

All: 310% font scale, screen reader passes, greyscale and CVD review, device
checks, design sign-off, `reviewed` copy. Specific:

- Team colour tokens (04 §2.2) to replace the mark-only identity in `TeamBadge`
  and the avatar ring.
- `SizePill`: artwork check against the printed pill (TC O3).
- `RoleBanner`: wiring of phase changes to announcements in SCR-07a, and a
  privacy review of what a spectator sees.
- Live-region announcement of a changed role or phase.
