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
web) and morphs to `--wp-radius-button-pressed` while pressed. Destructive uses
the urgent red pair (`status.pendingUrgent.solid` and `on-solid`): the tokens
have no `danger.on-solid`, and this pair is the red that passes 4.5:1 with white
in all themes. Disabled filled buttons become a sunken grey with disabled text.

- `loading` keeps the label, shows a spinner in place of the icon, sets
  `aria-busy`, adds the default "Loading" text for assistive technology and
  ignores presses. The spinner stops turning with reduced motion.
- `twoStep`: the first press shows Cancel and Confirm (ConfirmPair), focus goes
  to Confirm, Escape cancels, the group is named "{label}: confirm or cancel".
  `onPress` runs only on Confirm.
- `hold`: renders HoldToConfirm with the same props.

## IconButton

Props: `icon`, `label` (required, the accessible name), `onPress`, `variant`
(standard, filled, tonal, outlined), `size` (md 48, lg 56), `selected` (toggle,
`aria-pressed`), `disabled`, `disabledReason`, `loading`.

A toggle that is on gets the tonal container, so the state is not colour only
for `standard` (the container) and `filled`/`tonal` (state layer plus
`aria-pressed`). The label is also a tooltip on hover and keyboard focus
(`hover: hover` devices); Escape hides it (WCAG 1.4.13). Long press on touch
shows no tooltip yet (see remaining).

## ButtonGroup

Props: `label` (group name, `role="group"`), `orientation`, `connected`, `fill`.
Spaced: each button keeps its shape (iOS capsules). Connected: 2 px gaps and
only the outer corners keep the button radius (Android connected group). Wraps
at large font scale. Each button is its own tab stop.

## FAB

Props: `icon`, `label`, `onPress`, `extended`, `size` (md 56, lg 72),
`disabled`, `disabledReason`, `loading`. Collapsed: icon, named by `label`.
Extended: the label shows. Elevation level 3 through Surface. Android draws a
rounded square (`radius-lg`), iOS and web a capsule. It does not position
itself.

## HoldToConfirm

Props: `label`, `onConfirm`, `onCancel`, `durationMs` (600), `mode` (hold,
twoStep), `variant`, `size`, `icon`, `disabled`, `disabledReason`, `fullWidth`,
`hint`, `showHint`.

States (`data-state` on the button): idle, holding (the ring fills over
`durationMs`), confirmed, cancelled. The gesture is `hold.ts`: pointer down
starts, pointer up or cancel before the end cancels, a full hold calls
`onConfirm` once (the release after it does nothing). The browser context menu
is suppressed so a touch long press does not open it. Pointer capture keeps the
hold when the finger moves a little.

Accessible alternative: Enter, Space and a screen reader's activation (a click
with no pointer press before it) show Cancel and Confirm. `mode="twoStep"` (the
user's confirm preference) does that for pointers too. A "Hold to confirm" hint
sits under the button and is its description.

Reduced motion: the ring advances in four steps instead of smoothly.

## MediaPicker

Props: `label`, `onPick(files)`, `accept` (image, video), `capture`
(environment, user), `multiple`, plus Button's `variant`, `size`, `icon`,
`disabled`, `disabledReason`, `fullWidth`. A Button that opens a file input; on
a phone that is the camera and photo library. The same file can be picked again.
The native shells replace it with the bridge picker (TODO(NAT-07a)).

## Motion and haptics

State changes use the duration tokens (instant with reduced motion). The hold
ring is progress and keeps its duration. Haptics are not wired (no haptics
service yet): TODO on hold start, confirm and cancel.

## Message keys

`common.action.cancel`, `common.action.confirm`, `common.hint.holdToConfirm`,
`a11y.confirm.prompt`, `common.state.loading` (through Pressable). Reachable
through `controlRef()` in `context/control-messages.ts`.

## Remaining for `stable` (04 §6.7)

All of these need a person or a device:

- VoiceOver and TalkBack passes with written transcripts: Button states, the
  hold-to-confirm alternative (does a VoiceOver double tap arrive as a click
  with no pointer press? The code assumes so), IconButton toggle, ButtonGroup
  name.
- On-device checks on iOS and Android shells: haptics (not built), the
  suppressed long-press menu, hold with a real finger, MediaPicker with the
  system picker and the native bridge.
- 310% font scale accessibility layout verified by eye (buttons wrap and grow;
  ButtonGroup wraps).
- Greyscale and CVD review.
- Design review sign-off, do/don't docs, copy review of the listed messages.
- Performance on a mid-range Android device.
- IconButton tooltip on long press (touch).
