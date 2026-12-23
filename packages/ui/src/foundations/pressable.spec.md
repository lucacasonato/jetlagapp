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

| Look    | Press feedback                                                    |
| ------- | ----------------------------------------------------------------- |
| iOS     | The whole control fades to 55%. No state layer.                   |
| Android | A ripple grows from the centre and fades. A state layer on hover. |
| Web     | A state layer: 8% on hover, 12% pressed.                          |

All three keep the 3 px focus ring with a halo.

## Target size

The box is at least `--wp-size-target-min` (48, 64 in glove density). A consumer
that makes the box smaller keeps a 48 px hit area through `hitSlop="auto"`.

## Motion and haptics

State changes use `--wp-motion-duration-fast`; reduced motion makes them
instant. Haptics are not part of this task (TODO when the haptics service
lands).

## Accessibility

A real `button`. Enter and Space press it. Name it with `label` when the content
has no text. Focus is visible in forced-colours mode.

## Message keys

`common.state.loading`.
