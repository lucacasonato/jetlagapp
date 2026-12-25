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

- Face (TC O7 layout cues from the printed game, drawn with our own icons):
  white, 5:7, in every theme; the title is all caps in the heaviest weight of
  the display face (900), the body light (300). Powerup and time bonus: a large
  line icon in a hexagon outline above the title (`card.<glyph>` from
  `CardView.glyph`, else the icon of the kind), about half the card wide, with
  the title right under it. Time bonus: three S/M/L tiles at the foot, each a
  box in its size colour with the letter on a band and the value below (the
  game's size filled). Curse and plain card: text, title at the top, the casting
  cost at the foot. A long word sets the title smaller (down to 60%) rather than
  break. The edge is a hairline and a soft shadow, not a frame. The back is the
  navy badge: off-white frame with a navy edge outside it, a thin inner frame
  line and the hexagon emblem.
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
`handLimit`, `selected`, `layout` (`auto`, `carousel`, `grid`, `list`),
`pickBy`, `onConfirm`, `onRetry`, `children` (the "Hand full" step).

Cards are dealt from above and turn from back to face (`FlipCard`: 3D rotate in
perspective, lifted off the table while it turns (up and slightly larger, then
down), transform and opacity only, staggered by position; reduced motion
cross-fades; the side that faces away is `inert` and hidden from assistive
technology). The draw is announced once ("You drew ..."). On a phone the cards
are a `CardCarousel` (below), wider they are a wrapping row. With one to keep,
tapping another card takes its place. With more, a full choice takes no more.
Confirm stays off until exactly the count is chosen and says how many are
missing. The counter is a status region. The hand count and limit are counts: no
ids of the hand.

## HandTray (hider)

`cards`, `limit`, `layout` (`carousel`, `grid`, `list`), `display` (`docked`,
`expanded`), `size`, `playability`, `bonusTotal`, `onPlay`, `onDiscard`,
`onDetails`, `onExpand`, `onCollapse`.

Slots show "5 / 6". At the limit they turn to warning. Over it a banner says how
many to discard and each card offers Discard. On a phone the actions (Play or
Cast, Discard, Details) act on the card in the middle and sit under the pager,
the primary one at the end, so no button peeks in with a neighbour. Docked, it
is a strip with the count, the time in hand and a thumbnail per card. The region
is named "Hand, 5 of 6 cards. 42 minutes of time bonuses."

## CardCarousel

Used by the picker, the hand and `CardSelectGrid`. Narrow (the width of the
element, under 40 rem): one full-size card in the middle with the neighbours
peeking, all cards as tall as the tallest, scroll-snap swiping, small filled
page dots (up to six cards; more and a count shows instead), a `footer` snippet
for what acts on the card in the middle, ArrowLeft/Right (mirrored in RTL), Home
and End. Focus moves with the card. A tap on a card at the side brings it to the
middle; the next tap acts on it, so a card is read before it is kept. Wide: a
wrapping row of `hand` cards, no pager. A group "carousel", each card a group
"Card 2 of 5". `--carousel-bleed` lets it run to the screen edges.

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
- The card-draw animation (`FlipCard`) is transform and opacity only: the 55 fps
  check on a Pixel 6a class device is open. Playwright's WebKit draws the 3D
  turn flat, so the faces switch by opacity at the half turn; check on real
  Safari.
- Per-size values inside curse and cost text (the S/M/L chips of the printed
  cards) need the catalog to give the three values as arguments; today the text
  holds the value of the game's size.
- Haptics on select, flip and discard (`@jetlag/bridge`). Not wired.
- A privacy review of the hider and seeker projections once RULES-12 emits the
  hand-count event (what a seeker may see is a room setting).
