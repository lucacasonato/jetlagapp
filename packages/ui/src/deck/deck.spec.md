# Deck: DeckBuilder, DeckRatioBar

03 §4.2 step 3, 01 §5.6. Status: `beta`. Message keys: `rooms.deck.*` in
`messages/en/rooms-deck.json` (all `draft`). Card names and the static removal
advice are the content catalog's (`card.<id>.name`,
`card.<id>.removalAdvice.<adviceId>`). Views only (V2-17): the room-creation
controller builds `DeckBuilderModel` from the rules' deck functions and the
pinned map's facts, and handles every action.

## DeckBuilder

`model`, `actions`, `stickyFoot`.

- The mix, the presets, the filters and Done come first. Below them, every card
  type of the room's sets in three groups: time bonuses, powerups, curses.
- A card with one copy is a switch. A card with more has a count (a spinbutton:
  arrow keys, Home and End), and zero is out.
- Advice sits under the card's name as text. Map advice (the pinned map has no
  bridges) is in the warning tone and the card starts out of the deck. Static
  advice (costs money) is secondary text and changes nothing by itself.
- Presets are a segmented control and show only when there is a choice (the
  expansion is on). Filters are toggle chips and narrow the list. With a filter
  on, "Take these out" and "Put these back" act on every card shown.
- Narrow: one column and a Done foot after the list, which stays at the bottom
  of the screen with `stickyFoot` (for a page that scrolls in a box of its own:
  the sticky foot covers the rows under it, so it is the app's to ask for). From
  48 rem of the builder's own width: the list on the start side, and the mix,
  controls and Done in a panel that stays in view on the end side.

## DeckRatioBar

`buckets`, `total`, `compact`.

A bar of the three shares with ticks where the 50 / 25 / 25 targets end. The
legend repeats each share as text with its target, so the bar never carries the
information alone. `compact` leaves the targets and the total out, for a place
that already says them.
