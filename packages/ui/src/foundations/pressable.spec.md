# Pressable

The base for everything that can be pressed (04 §5.1). Buttons, rows and chips
build on it. It draws no background of its own.

## Props

`onPress`, `label` (accessible name, for content with no text), `disabled`,
`disabledReason`, `busy`, `pressed` (makes it a toggle), `hitSlop` (`auto` or
`none`), `radius`, `describedby`, `element` (bindable).

A parent can set `--wp-pressable-bg` and `--wp-pressable-fg` to colour it.

## States

Rest, hover, focus-visible, pressed (`:active`), toggled on (`aria-pressed`),
busy, disabled, disabled with a reason.

- Busy sets `aria-busy`, adds the default "Loading" text for assistive
  technology (`ui.loading`) and ignores presses.
- Disabled with no reason uses the native `disabled`.
- Disabled with a `disabledReason` stays focusable (`aria-disabled`), ignores
  presses, and the reason is its description.

## Look mappings

The control writes the look of the **nearest** provider as its own `data-look`
(`useLook()`), and its styles select on that attribute, never on an ancestor's
`data-look`. With nested providers an ancestor selector would match every outer
look too and the outer rules would leak into the inner subtree. The token
stylesheet has a `[data-look="web"]` block for the same reason: a web subtree
inside an iOS one resets what iOS changed.

| Look    | Press feedback                                               |
| ------- | ------------------------------------------------------------ |
| iOS     | The whole control fades to 55%. No state layer.              |
| Android | A ripple grows from the touch point. A state layer on hover. |
| Web     | A state layer: 8% on hover, 12% pressed.                     |

All three keep the 3 px focus ring with a halo.

### iOS fade

The fade starts on pointer down and is held for at least `--wp-motion-press-min`
(100 ms), so a quick tap is seen. It ends on release. Moving the pointer off the
control cancels it at once and no press follows.

### Android ripple

- One `span.wp-ripple` is created per press, in a layer that is clipped by the
  control's radius (`overflow: hidden`). The layer is a child of the button, so
  the focus ring, an outline of the button, is not clipped.
- It starts at the pointer, in the control's own coordinates. Enter and Space
  start it from the centre. It is sized to reach the farthest corner.
- It is animated with the Web Animations API on `transform` (a translation and a
  scale) and `opacity` only, so it runs on the compositor.
- It expands for at least `--wp-motion-ripple-expand` (450 ms, ease
  `cubic-bezier(0.2, 0, 0, 1)`). It fades over `--wp-motion-ripple-fade` (150
  ms) once the expansion is over **and** the press has ended (pointer up,
  cancel, leave, key up, blur). A quick tap shows a complete ripple. It does not
  depend on `:active`. Several presses make several ripples.
- Reduced motion (the theme's `motion` or `prefers-reduced-motion`): no ripple.
  The state layer still changes.

## Target size

The box is at least `--wp-size-target-min` (48, 64 in glove density). A consumer
that makes the box smaller keeps a 48 px hit area through `hitSlop="auto"`.

## Motion and haptics

State changes use `--wp-motion-duration-fast`; reduced motion makes them
instant. Haptics are not part of this task (TODO when the haptics service
lands).

## Accessibility

A real `button`. Enter and Space press it. Name it with `label` when the content
has no text. Focus is visible in forced-colours mode. The feedback layer is
hidden from assistive technology.

## Message keys

`common.state.loading`.
