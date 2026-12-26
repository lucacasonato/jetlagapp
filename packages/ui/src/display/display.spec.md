# Display: Avatar, Badge, Chip, Tag, Spinner, Skeleton, ProgressBar, ProgressRing, KeyValue

04 §5.3. Status: `beta`.

## Avatar

`name` (user text), `src`, `size` (`xs` to `xl`), `ring` (`none`, `seeker`,
`hider`), `presence` (`online`, `away`, `offline`), `loading`, `offline`,
`decorative`.

- A picture, or initials (`initials.ts`, unit tested on several scripts) when
  there is no picture or it fails to load. States: loading, fallback, offline.
- An image with the name as its name, plus the presence ("Mira, online").
  `decorative` hides it where the name is written next to it.
- The ring is solid for seekers and dashed for the hider, so the two differ
  without colour. Presence is a dot whose shape changes (filled, half, hollow).
- Team colour rings are not built (the `sys.team.N.solid` tokens exist).

## Badge

`count`, `max` (99), `dot`, `tone`, `showZero`, `label`.

- The number is text ("99+" over the cap). A dot has no text: give it `label`. A
  zero count shows nothing unless `showZero`.

## Chip

`label`, `variant` (`filter`, `input`, `suggestion`), `selected`, `icon`,
`disabled`, `onPress`, `onRemove`.

- Filter: a toggle (`aria-pressed`); selected adds a check, not just a colour
  (Android and web, in a slot that is always there, so the chip keeps its size).
  iOS has no check: the selected chip is solid. Input: a remove button named
  "Remove <chip text>". Suggestion: acts on press.
- 32 px chip, 48 px hit area. iOS: tinted capsule, no outline. Android and web:
  small radius, 1 px outline (`border.outline`); selected chips are filled and
  drop the outline.

## Tag

`label`, `tone`, `icon`. Static, not a control. The text always says it.

## Spinner

`size`, `label`, `tone` (`accent` or `inherit`), `decorative`. Role `status`
with "Loading" text (`decorative` drops both, inside a control that already says
it is busy; buttons use it).

**Spinner or bar.** A wait for a known area or page (a map, a list, an upload)
is a `ProgressBar`: it shows where the content will be and how far it is. A
spinner is for small inline waits only: inside a button, beside a line of text,
in a pull to refresh.

iOS look: twelve ticks that fade behind the leading one and step round, at every
size and inside buttons. Android: the Material arc, which grows and shrinks as
it turns. Web: an arc on a faint ring. Reduced motion: static.

## Skeleton

`shape` (`text`, `avatar`, `card`, `map`), `lines`, `label`. The container is
`aria-busy` with "Loading" text; shapes are decoration. The shimmer is off with
reduced motion.

## ProgressBar and ProgressRing

`value`, `max`, `tone`, `thickness`, `label` (the name, required), `valueText`
(the spoken value, formatted by the caller). Role `progressbar`; without a value
it is indeterminate. The ring takes `size` and a centre slot (it wraps inside
the ring); its stroke is drawn inside the box, so it is never clipped. iOS bar:
slim, round ends, quiet track. Android bar: Material 3 with a gap before the
track and a stop dot at its end, hidden at 100%; the indeterminate bar is two
bars that run inside the track. Web bar: a little thicker. The wavy M3 form is
not built.

## KeyValue

`items` (`key`, `value`, `numeric`), `layout` (`inline`, `stacked`). A real
description list; rows wrap, so large text never clips. At most 36 rem wide,
rows separated by a hairline; iOS shows the value grey and regular.

## Message keys

`common.badge.count`, `common.badge.overflow`, `a11y.avatar.online`,
`a11y.avatar.away`, `a11y.avatar.offline`, `a11y.chip.remove`,
`common.state.loading`.

## Remaining for `stable`

The common list (see `overlays.spec.md`), and:

- Avatar: team colour rings; real pictures and the failed-load state on device.
- Chip: remove is an `IconButton` (48 px target inside a 32 px chip); check the
  hit area against the chip next to it on a phone.
- ProgressBar: Android wavy form (M3 Expressive).
- Spinner: the Android look is the M3 circular indicator; the M3 Expressive
  morphing shapes are not built.
- Skeleton: shimmer cost on a mid-range Android device.
