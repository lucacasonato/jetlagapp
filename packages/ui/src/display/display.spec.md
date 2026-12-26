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
- Team colour rings are not built: there are no team colour tokens yet.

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

`size`, `label`. Role `status` with "Loading" text. iOS look: twelve stepping
ticks. Android and web: an arc. Reduced motion: static.

## Skeleton

`shape` (`text`, `avatar`, `card`, `map`), `lines`, `label`. The container is
`aria-busy` with "Loading" text; shapes are decoration. The shimmer is off with
reduced motion.

## ProgressBar and ProgressRing

`value`, `max`, `tone`, `thickness`, `label` (the name, required), `valueText`
(the spoken value, formatted by the caller). Role `progressbar`; without a value
it is indeterminate. The ring takes `size` and a centre slot. Android bar look:
a gap and a stop dot. The wavy M3 form is not built.

## KeyValue

`items` (`key`, `value`, `numeric`), `layout` (`inline`, `stacked`). A real
description list; rows wrap, so large text never clips.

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
- Spinner: the Android look should match the M3 loading indicator.
- Skeleton: shimmer cost on a mid-range Android device.
