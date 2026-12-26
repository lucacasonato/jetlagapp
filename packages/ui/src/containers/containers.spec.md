# Containers: Card, List, ListSection, ListItem, Divider, Disclosure, Accordion, Tabs, Breadcrumbs

04 §5.3. Status: `beta`.

## Card

`variant` (`elevated`, `filled`, `outlined`), `onPress`, `label`, `disabled`.
With `onPress` the whole card is one button, so its content is one label and
must hold no other controls. Without it, it is a plain region.

## List, ListSection, ListItem

- `List` is a `ul`. `ListSection` (`header`, `footer`, `inset`) is a nested
  group whose header is a heading naming it. The rows are one rounded block in
  every look, plain or sectioned, so the corners are the same on a page that
  mixes both. `inset={false}` on a section runs its rows edge to edge.
- `ListItem` (`title`, `subtitle`, `leading`, `detail`, `trailing`, `onPress`,
  `chevron`, `disabled`, `actions`). With `onPress` it is one button. Without,
  it is plain content and can hold controls. `detail` is a small line under the
  title that runs under the trailing content too (PlayerRow's status line).
  Lines start at the start edge, whatever the direction of the text in them.
- Press feedback is the state layer: iOS fills the row with a grey highlight,
  Android has a ripple, the web a hover and press tint. Separators are a
  hairline above each row but the first: on iOS they start at the text (after
  the leading content), on Android they are inset to the row padding on both
  sides, on the web they run edge to edge.
- `actions` are the swipe actions. A touch swipe along the row (iOS and Android
  looks) reveals them. They are always also in a "More actions" menu button at
  the end of the row, so keyboard, screen reader and mouse users do not need a
  swipe. On the touch looks that button is visually hidden until it has focus.

## Divider

`inset`, `vertical`. Decorative: not in the accessibility tree.

## Disclosure and Accordion

`Disclosure`: `title`, `expanded` (bindable), `level`. A heading holding a
button with `aria-expanded` and `aria-controls`; the closed content is `hidden`.
The button has the state layer (iOS highlight, Android ripple, web tint). The
chevron points down and turns 180 degrees when open on Android and web; on iOS
it points to the end and turns 90 degrees. `Accordion`: `items`, `expanded`
(ids), `multiple`, and a `panel` snippet that gets the item id. One item open at
a time unless `multiple`.

## Tabs

`items` (`id`, `label`, `icon`, `badge`), `value`, `variant` (`primary`,
`secondary`), `label`, `panel`, `onChange`.

- ARIA tabs pattern: `tablist`, one tab in the tab order, arrows (mirrored in
  right-to-left text), Home and End; selecting follows focus. The selected tab
  controls the `tabpanel`. Selected is marked by an indicator and colour (and
  weight on iOS).
- iOS: a segmented pill whose thumb slides to the selected tab. Android and web:
  an underline that slides; `primary` is as wide as the tab's content,
  `secondary` as wide as the tab. Android: the selected label has the accent
  colour and every tab has a ripple.
- A tab does not change size when it is selected: on iOS a hidden bold copy of
  the label reserves its width. Tabs that do not fit scroll sideways with a fade
  at the edge; labels never break inside a word.

## Breadcrumbs

`items` (`id`, `label`, `href`, `onPress`). A `nav` with an ordered list; the
last item is `aria-current="page"`. Items with `href` are links, others are
buttons. In a container narrower than 30 rem only the parent shows, as a back
control drawn per look: iOS a chevron and the title in the accent colour,
Android and web the top-bar arrow and the title.

## Message keys

`common.action.moreActions`, `a11y.breadcrumbs.label`.

## Remaining for `stable`

The common list (see `overlays.spec.md`), and:

- ListItem: swipe on a real touch screen (feel, thresholds, RTL); the 8 ms
  render budget on a Pixel 6a class device for list rows.
- Tabs: the segmented and underline looks against UIKit and Material.
- Card: pressable card with a long title at 310%.
