# Actions: Button, IconButton, ButtonGroup, FAB, HoldToConfirm, MediaPicker

Spec for DS-04a (04 §5.2, §3.3). All are views: props in, callbacks out. All
text is a message (`TextContent`); default texts come from the catalog (see
Message keys). Every component is `beta`; what is left for `stable` is at the
end.

All of them sit on Pressable (press feedback, focus ring, 48 px hit area,
disabled with a reason). Each writes the nearest look as its own `data-look` and
styles on that (see `foundations/pressable.spec.md`).

## Button

Props: `label`, `onPress`, `variant` (primary, secondary, tertiary, destructive,
ghost), `size` (md 48, lg 56, hero 72; glove density raises all), `icon`,
`iconPosition`, `loading`, `disabled`, `disabledReason`, `confirm` (none, hold,
twoStep), `confirmLabel`, `fullWidth`, `element`.

States: default, hover, pressed, focus, loading, disabled, disabled with reason,
confirming.

| Variant     | iOS                       | Android                  | Web                 |
| ----------- | ------------------------- | ------------------------ | ------------------- |
| primary     | filled capsule, accent    | filled, accent           | filled, accent      |
| secondary   | tinted (accent container) | tonal (accent container) | outlined, accent    |
| tertiary    | plain text                | text                     | ghost (accent text) |
| destructive | filled red                | filled red               | filled red          |
| ghost       | neutral text              | neutral text             | neutral text        |

The shape comes from `--wp-radius-button` (capsule on iOS and Android, 10 px on
web). On Android it morphs from its real radius to `--wp-radius-button-pressed`
on every press, on a spring (see `foundations/pressable.spec.md`); iOS dims
softly and does not change shape; the web darkens a filled button on hover and
press. A busy or disabled button has none of it. Destructive uses the urgent red
pair (`status.pendingUrgent.solid` and `on-solid`): the tokens have no
`danger.on-solid`, and this pair is the red that passes 4.5:1 with white in all
themes. Labels are one line, as on M3 and HIG: the layout gives a button the
room it needs (a long label gets a full-width button), and only if that still
runs out does the label end in an ellipsis; the full text stays the accessible
name. `loading` keeps the button's own colours. Disabled filled buttons become a
faint wash of the text colour (10%) with disabled text, so they read as quiet on
any surface and never outweigh an enabled tonal button. The state layer sits
between the fill and the label (`--wp-state-layer-z: -1`), so hover, press and
the ripple never dim the label.

- `loading` keeps the label, shows a spinner in place of the icon, sets
  `aria-busy`, adds the default "Loading" text for assistive technology and
  ignores presses. The spinner stops turning with reduced motion.
- `twoStep`: the first press shows Confirm and Cancel (ConfirmPair), focus goes
  to Confirm, Escape cancels, the group is named "{label}: confirm or cancel".
  `onPress` runs only on Confirm. Confirm takes the place of the pressed button
  (same start edge, same size) and Cancel opens beside it at the end side, so
  nothing jumps sideways and Cancel is never under the finger.
- `hold`: renders HoldToConfirm with the same props.

## IconButton

Props: `icon`, `label` (required, the accessible name), `onPress`, `variant`
(standard, filled, tonal, outlined), `size` (md 48, lg 56, sm 24 drawn with a 48
hit area, for inside another control: a chip's remove button), `selected`
(toggle, `aria-pressed`), `disabled`, `disabledReason`, `loading`.

A toggle is clearly different on, off and hovered, in every variant: on is the
solid accent container with the on-colour icon, off is quiet (a plain secondary
icon for `standard`, the variant's own container for `tonal`, the edge for
`outlined`, a neutral sunken container for `filled`). Hover is a faint overlay
on either and never changes the container, so it cannot be mistaken for on.
`aria-pressed` carries the state for assistive technology. The label is also a
tooltip on hover and keyboard focus (`hover: hover` devices); Escape hides it
(WCAG 1.4.13). Long press on touch shows no tooltip yet (see remaining).

## ButtonGroup

Props: `label` (group name, `role="group"`), `orientation`, `connected`, `fill`.
Spaced: each button keeps its shape. Connected is the look's own grouping:
Android has 2 px gaps, small inner corners (`radius.sm`, as M3's connected
group) and round outer corners (half the button's height, not the 9999px token;
the pressed button does not morph); the web joins the group, outlined buttons
share one border where they meet and the outer corners are round; iOS has no
joined group, so `connected` draws separate capsules. Only horizontal groups
join: a vertical group is a stack of actions (primary first), the buttons share
one width and are spaced on every look. A `fill` group shares the width by
content. Button labels are one line (an ellipsis only as a last resort), so
every group, connected too, wraps when it runs out of room. Each button is its
own tab stop.

## FAB

Props: `icon`, `label`, `onPress`, `extended`, `size` (md 56, lg 72),
`disabled`, `disabledReason`, `loading`. Collapsed: icon, named by `label`.
Extended: the label shows. Elevation level 3 through Surface. Android draws a
rounded square (`radius-lg`), the web a capsule. It does not position itself.

iOS has no floating action button (it is a Material pattern). There the FAB is a
regular action: a filled Button with the icon and label when extended, a filled
IconButton when collapsed, no elevation. The screen places it where the platform
places such an action (the top bar or the content).

## HoldToConfirm

Props: `label`, `onConfirm`, `onCancel`, `durationMs` (600), `mode` (hold,
twoStep), `gesture` (auto, hold, slide), `variant`, `size`, `icon`, `disabled`,
`disabledReason`, `fullWidth`, `hint`, `showHint`.

The gesture follows the look (`gesture="auto"`): a **hold** on the web, a
**swipe-to-confirm slider** on iOS and Android.

Hold (web): `data-state` on the button is idle, holding, confirmed or cancelled.
The button fills from its start edge over `durationMs` (a transform in the
button's feedback layer, in the button's shape; there is no ring). The gesture
is `hold.ts`: pointer down starts, pointer up or cancel before the end cancels
(the fill goes back), a full hold calls `onConfirm` once (the release after it
does nothing). The context menu is suppressed and pointer capture keeps the hold
when the pointer moves a little. Reduced motion: the fill advances in four
steps.

Swipe (iOS, Android; SwipeToConfirm.svelte): a tinted track with the label and a
thumb. The thumb is at least `size.target.min` (48), so the track is
`size.target.primary` (56) for `md` and `lg` and `size.target.hero` for `hero`.
Behind the thumb is a trail, a pill with the thumb's round end that is hidden
under the thumb at rest. The label (`type.label`) fades as the thumb covers it,
and at the end the thumb shows a check. Dragging the thumb past 90% of the way
confirms once (the thumb stays at the end for a moment, then returns); letting
go earlier springs it back (the spring tokens). A press without a drag nudges
the thumb. The label wraps and is centred in the room the thumb leaves, with
`overflow-wrap: anywhere` as a last resort, so a long German word is never cut
off. The thumb is a real button (named by the label, described by "Swipe to
confirm"); drag uses pointer events with capture and `touch-action: none`.
Reduced motion: no spring, no nudge; the thumb still follows the finger.

No second button to tap instead of the gesture. Accessibility without one, in
both: the control is one button named by the label and described by the hint
(the consequence line, "Hold to confirm. The seekers have to agree."). The
keyboard holds: Space or Enter, held on the focused control, fills the button or
moves the thumb along the track over the hold time and confirms at the end;
letting go early cancels or springs back. A screen reader's activation
(VoiceOver, TalkBack: a click with no pointer press or key before it) confirms
at once, after the name and the consequence were read. `mode="twoStep"` (the
user's own confirm preference, not a fallback) is the one case where a press
shows Confirm and Cancel (ConfirmPair) in the control's place.

## MediaPicker

Props: `label`, `onPick(files)`, `accept` (image, video), `capture`
(environment, user), `multiple`, plus Button's `variant`, `size`, `icon`,
`disabled`, `disabledReason`, `fullWidth`. A Button that opens a file input; on
a phone that is the camera and photo library. The same file can be picked again.
The native shells replace it with the bridge picker (TODO(NAT-07a)).

## Motion and haptics

State changes use the duration tokens (instant with reduced motion). The hold
ring is progress and keeps its duration. A hold or a swipe that completes plays
a light impact through the haptics service (`useHaptics`, `context/haptics.ts`).
A screen reader's activation plays the same; the twoStep pair plays none.

## Message keys

`common.action.cancel`, `common.action.confirm`, `common.hint.holdToConfirm`,
`common.hint.swipeToConfirm`, `a11y.confirm.prompt`, `common.state.loading`
(through Pressable). Reachable through `controlRef()` in
`context/control-messages.ts`.

## Remaining for `stable` (04 §6.7)

All of these need a person or a device:

- VoiceOver and TalkBack passes with written transcripts: Button states, the
  hold-to-confirm alternative (does a VoiceOver double tap arrive as a click
  with no pointer press? The code assumes so), IconButton toggle, ButtonGroup
  name.
- On-device checks on iOS and Android shells: haptics felt on a device, the
  suppressed long-press menu, hold with a real finger, MediaPicker with the
  system picker and the native bridge.
- 310% font scale accessibility layout verified by eye (buttons wrap and grow;
  ButtonGroup wraps).
- Greyscale and CVD review.
- Design review sign-off, do/don't docs, copy review of the listed messages.
- Performance on a mid-range Android device.
- IconButton tooltip on long press (touch).
