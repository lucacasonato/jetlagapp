# Containers: Card, List, ListSection, ListItem, Divider, Disclosure, Accordion, Tabs, Breadcrumbs

04 §5.3. Status: `beta`.

## Card

`variant` (`elevated`, `filled`, `outlined`), `onPress`, `label`, `disabled`.
With `onPress` the whole card is one button, so its content is one label and
must hold no other controls. Without it, it is a plain region.

## List, ListSection, ListItem

- `List` is a `ul`. `ListSection` (`header`, `footer`, `inset`) is a nested
  group whose header is a heading naming it. `inset` draws the rows as one
  rounded block (default on in the iOS look).
- `ListItem` (`title`, `subtitle`, `leading`, `trailing`, `onPress`, `chevron`,
  `disabled`, `actions`). With `onPress` it is one button. Without, it is plain
  content and can hold controls.
- `actions` are the swipe actions. A touch swipe along the row (iOS and Android
  looks) reveals them. They are always also in a "More actions" menu button at
  the end of the row, so keyboard, screen reader and mouse users do not need a
  swipe. On the touch looks that button is visually hidden until it has focus.

## Divider

`inset`, `vertical`. Decorative: not in the accessibility tree.

## Disclosure and Accordion

`Disclosure`: `title`, `expanded` (bindable), `level`. A heading holding a
button with `aria-expanded` and `aria-controls`; the closed content is `hidden`.
`Accordion`: `items`, `expanded` (ids), `multiple`, and a `panel` snippet that
gets the item id. One item open at a time unless `multiple`.

## Tabs

`items` (`id`, `label`, `icon`, `badge`), `value`, `variant` (`primary`,
`secondary`), `label`, `panel`, `onChange`.

- ARIA tabs pattern: `tablist`, one tab in the tab order, arrows (mirrored in
  right-to-left text), Home and End; selecting follows focus. The selected tab
  controls the `tabpanel`. Selected is marked by weight and an indicator.
- iOS: a segmented pill. Android and web: an underline.

## Breadcrumbs

`items` (`id`, `label`, `href`, `onPress`). A `nav` with an ordered list; the
last item is `aria-current="page"`. Items with `href` are links, others are
buttons. In a container narrower than 30 rem only the parent shows, as a back
link.

## Message keys

`common.action.moreActions`, `a11y.breadcrumbs.label`.

## Remaining for `stable`

The common list (see `overlays.spec.md`), and:

- ListItem: swipe on a real touch screen (feel, thresholds, RTL); the 8 ms
  render budget on a Pixel 6a class device for list rows.
- Tabs: the segmented and underline looks against UIKit and Material.
- Breadcrumbs: the narrow back link uses a text glyph for its chevron.
- Card: pressable card with a long title at 310%.
