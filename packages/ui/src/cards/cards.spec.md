# Cards: HiderCard, DrawKeepPicker, HandTray, DeckCounter, DiscardPile, CardSelectGrid

04 §5.6, §5.9.5 to §5.9.7. Status: `beta`. Message keys: `game.card.*`,
`game.hand.*`, `game.draw.*`, `game.deck.*`, `game.discard.*`,
`game.cardSelect.*` in `messages/en/game-cards.json` (all `draft`). Card text,
names and casting costs are the content catalog's: `card.<id>.name`,
`card.<id>.text`, `card.<id>.cost`, with the catalog values as arguments
(`content/en/cards.json`). Nothing here holds a number the rules own.

All of them are views (V2-17): they render what they are given and report
intents through callbacks.

## Privacy

The hider's cards are hider-only (01 §9). The prop shapes enforce it:

- `HandTray` is a union on `viewer`. `viewer="hider"` takes `cards`.
  `viewer="seeker"` takes `count` and, if the room shows it, `limit`. There is
  no field for a card, an id or a value.
- `DiscardPile` is the same: `viewer="seeker"` takes `count`.
- `DeckCounter` takes `remaining` and `total`. The order of the deck is never a
  prop.
- `CurseCard` takes the discarded cards only as `cost.discardedCards`, for the
  hider's side. A seeker's projection has `cost.discardedCount`.

## HiderCard

`card` (absent: face-down), `size`, `state`, `density`, `showAllSizes`,
`reason`, `copyOf`, `actions`, `onPress`, `selectable`.

- Kinds (04 §2.2.5): time bonus (amber, the value of the size large, an S/M/L
  strip), percentage bonus, powerup (blue, hexagon glyph), curse (navy, red
  band, boxed casting cost), plain card (grey). The back is the navy badge.
- States: `deck`, `drawn`, `selected` (lift, frame and check), `inHand`,
  `playable`, `notPlayable` (dashed, lock, reason as text), `playing`, `played`,
  `discarded` (plain grey face, dotted frame, a word), `duplicatedAs`. None of
  them is told by colour alone.
- Densities: `full`, `hand`, `thumb` (no text), `listRow`.
- A11y: static, one group named by `summaryOf`. With `onPress` it is a button
  whose name is what it shows, then the kind and the state as hidden text. A
  toggle (`selectable`) reports `aria-pressed`. A card that cannot be played
  says why.

## DrawKeepPicker

`drawn`, `keep`, `mode` (`normal`, `keepAll`, `searchDeck`), `round`, `stage`
(`dealing`, `choosing`, `confirming`, `overflow`, `done`, `error`), `handCount`,
`handLimit`, `selected`, `layout`, `pickBy`, `onConfirm`, `onRetry`, `children`
(the "Hand full" step).

Cards deal face-down and flip. With one to keep, tapping another card takes its
place. With more, a full choice takes no more. Confirm stays off until exactly
the count is chosen and says how many are missing. The counter is a status
region. The hand count and limit are counts: no ids of the hand.

## HandTray (hider)

`cards`, `limit`, `layout` (`fan`, `grid`, `list`), `display` (`docked`,
`expanded`), `size`, `playability`, `bonusTotal`, `onPlay`, `onDiscard`,
`onDetails`, `onExpand`, `onCollapse`.

Slots show "5 / 6". At the limit they turn to warning. Over it a banner says how
many to discard and each card offers Discard. Docked, it is a strip with the
count, the time in hand and a thumbnail per card. The region is named "Hand, 5
of 6 cards. 42 minutes of time bonuses."

## DeckCounter, DiscardPile, CardSelectGrid

- `DeckCounter`: `remaining`, `total`, `reshuffled`.
- `DiscardPile`: collapsed count and top card, expanded the pile.
- `CardSelectGrid`: `cards`, `constraint` (`count`, `minutes`, `hand`),
  `selected`, `ineligible` (a reason per card), `discardMe`. The running total
  is a status region. A card that cannot be used is not chosen. Discard Me pays
  a count or a minutes cost whole. `constraintStatus` is the pure check.

## What remains for `stable`

All: 310% font scale, screen reader passes, greyscale and CVD review, device
checks, design sign-off, `reviewed` copy. Specific:

- Official card art and the back (TC O7): the `illustration` slot is not built.
- `CardDetailSheet`: the full text with the clarification and actions. The hand
  and picker offer `onDetails` but the sheet is not built.
- Reordering the hand (drag with "Move left/right"). Not built.
- The card-draw animation is a CSS flip: the 55 fps check on a Pixel 6a class
  device is open.
- Haptics on select, flip and discard (`@jetlag/bridge`). Not wired.
- A privacy review of the hider and seeker projections once RULES-12 emits the
  hand-count event (what a seeker may see is a room setting).
