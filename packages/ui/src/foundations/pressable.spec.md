# Pressable

The base for everything that can be pressed (04 §5.1). Buttons, rows and chips
build on it. It draws no background of its own.

## Props

`onPress`, `label` (accessible name, for content with no text), `disabled`,
`disabledReason`, `busy`, `pressed` (makes it a toggle), `hitSlop` (`auto`,
`outset` or `none`), `radius`, `morph` (Android corner morph, for buttons),
`iosPress` (`dim` or `highlight`), `layer` (off when a parent draws the
feedback, see "One shape per surface"), `describedby`, `element` (bindable).

A parent can set `--wp-pressable-bg` and `--wp-pressable-fg` to colour it, and
`--wp-state-layer-color`, `--wp-state-hover`, `--wp-state-press`,
`--wp-state-selected` for the state layer (below).

## States

Rest, hover, focus-visible, pressed, toggled on (`aria-pressed`), busy,
disabled, disabled with a reason.

- Busy sets `aria-busy`, adds the default "Loading" text for assistive
  technology (`ui.loading`) and ignores presses. A busy or disabled control has
  no hover, press, ripple or morph.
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

| Look    | Press feedback                                                        |
| ------- | --------------------------------------------------------------------- |
| iOS     | A soft dim while pressed (opacity 0.7). No hover, no change of shape. |
| Android | Hover overlay, a ripple from the pointer, a spring corner morph.      |
| Web     | A state layer: 8% on hover, 12% pressed. Filled buttons darken.       |

All three keep the 3 px focus ring with a halo.

## The state layer

Pressable's feedback is the **`StateLayer`** primitive
(`foundations/StateLayer.svelte`, controller in `state-layer.ts`). Any element
can use it, which is how Switch, Checkbox, Radio, Segmented, Tabs, Menu,
Accordion and list rows get the same hover, press and ripple (DS-13d/e/f).
Pressable is its first user. Put it as the first child of the host:

```svelte
<label class="row">  <!-- position: relative; has the border-radius -->
  <StateLayer look={look.value} inert={disabled} selected={checked} />
  …
</label>
```

- The layer is a `span.wp-state-layer`: `inset: 0`, `border-radius: inherit`,
  `overflow: hidden`, no pointer events, drawn over the host's content (so a
  pill or chip that has a background of its own shows it). A host whose content
  is only text and icons on its own fill (Button, IconButton, FAB) sets
  `--wp-state-layer-z: -1`: inside Pressable's isolated stacking context the
  layer then sits between the fill and the label, so a dark web overlay or a
  ripple never dims the label. It fills the host's **own** box and takes its
  shape. The host must be the drawn shape, and be positioned. A chip or pill
  that is smaller than 48 px uses `hitSlop="outset"` (the box is the pill, the
  hit area reaches outside it) instead of a 48 px box with a smaller pill
  inside, which made the layer spill out of the pill.
- Props (`StateLayerOptions`): `look`, `inert` (disabled or busy), `selected` (a
  quiet overlay for a toggle that is on), `ripple`, `morph`, `shape` (the
  element that owns the radius), `ios` (`dim` or `highlight`), `focus` (an
  overlay on `:focus-visible`), `keys` (Enter and Space by default). The
  controller is `createStateLayer(host, hooks, options)` with `update` and
  `destroy`, for a component that wants to draw the layer itself.
- Hover uses pointer events and ignores touch, so it is never stuck after a tap.
  Press starts on pointer down (or a key) and is shown for at least
  `--wp-motion-press-min` (100 ms), so a quick tap is seen. Moving off the host
  cancels the press.
- The overlay is `currentColor`. A host sets `--wp-state-layer-color` (a filled
  web button uses `--wp-ref-black`, so hover darkens it) and the opacities
  `--wp-state-hover`, `--wp-state-press`, `--wp-state-focus`,
  `--wp-state-selected`.
- Hover, press, focus and ripple use `opacity` and `transform` only
  (compositor). The corner morph is the one property that has to change shape.
- It writes `data-held` on the host while a press is shown.

### iOS dim

On pointer down the host fades to 0.7 (not the old 55%) and back, kept for at
least the minimum press time. The shape never changes. `ios: "highlight"` is for
rows: a grey overlay instead of a fade.

### Android ripple

- One `span.wp-ripple` per press, in the layer. It is laid out at its final size
  (a circle reaching the farthest corner) and only **scaled** from 0.1 to 1, so
  the browser rasterises it once and the animation is a compositor transform.
  The fade is `opacity`. (The first version moved and scaled a 200 px circle,
  which was re-rasterised and looked choppy.)
- It starts at the pointer; Enter and Space start it from the centre.
- It expands for at least `--wp-motion-ripple-expand` (450 ms, ease
  `cubic-bezier(0.2, 0, 0, 1)`) and fades over `--wp-motion-ripple-fade` (150
  ms) once the expansion is over **and** the press has ended. Several presses
  make several ripples.
- It is clipped to the host's real shape: a rectangle, a chip or a pill.
- The press overlay stays at the hover level while the ripple runs.
- Reduced motion: no ripple, and the overlay goes to the press level.

### Android corner morph

For buttons (`morph`). While pressed, the shape's corners go from the
**measured** radius (half the height for a pill, never the 9999px token) to
`--wp-radius-button-pressed`, and back on release, on a spring (the
`--wp-motion-spring-default-*` tokens sampled into a `linear()` easing, see
`spring.ts`). It starts on pointer down, so the first tap morphs as well as the
later ones, and a quick tap keeps the pressed shape for the minimum press time.
The shape owner is the element that has the radius: the parent when the
Pressable's `radius` is `inherit`. A parent can turn it off with
`--wp-press-morph: none` (connected button groups). No morph with reduced
motion. iOS and the web do not change shape.

## One shape per surface

The feedback fills the shape the person sees. Three rules, so a hover or a focus
ring never sits beside its element as a second shape:

- **A row with a trailing control is one surface** (`SplitRow`; ListItem with
  actions, the parts and corners in the border editor, the exclusion zones, an
  input chip with a remove button). The row has the corners and the fill and is
  the host of the state layer, so hover, press, the ripple and the iOS highlight
  fill the whole row, under the trailing control. The main button is a Pressable
  with `layer={false}` and draws nothing. The trailing control is a button with
  a layer of its own, so over it the row stays hovered and the control's own
  round highlight sits inside the row (a 48 px circle, or 24 px for an
  `IconButton` `size="sm"` inside a 32 px chip). A press that starts in the
  control is the control's (`exclude` on the row's layer). The focus ring of the
  main button is the row's (`:has(> .pressable:focus-visible)`, the main
  button's own ring off), to the row's corners; the control rings itself. This
  is the same on iOS, Android and the web, apart from what each look draws. It
  is not a split button with two fills and a divider: that is for two actions
  that are the same kind (a primary action and its menu), which the app has none
  of.
- **A highlight drawn on part of a control** (the pill behind a Material
  navigation bar icon) uses `listen` on the layer: the layer is in the pill and
  the whole item feeds it events.
- **Rows with hairline separators** use `radius="none"`, so the hover ends at
  the separators; a row on its own surface uses the surface's corners.

## Target size

The box is at least `--wp-size-target-min` (48, 64 in glove density). A consumer
that makes the box smaller keeps a 48 px hit area through `hitSlop="auto"` (box
at least 48) or `hitSlop="outset"` (the box is the content, the hit area is a
pseudo-element that reaches out).

## Motion and haptics

State changes use `--wp-motion-duration-fast`; reduced motion makes the ripple
and the morph go away. Haptics are not part of this task (TODO when the haptics
service lands).

## Accessibility

A real `button`. Enter and Space press it. Name it with `label` when the content
has no text. Focus is visible in forced-colours mode. The feedback layer is
hidden from assistive technology.

## Message keys

`common.state.loading`.
