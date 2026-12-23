# Layout primitives and Surface

## Box, Stack, Inline, Grid, Spacer, SafeArea

- All spacing props take a token step (`Space`: `0`, `050`, `100` … `1600`), the
  suffix of a `--wp-space-*` token. No numbers, no units.
- Everything is logical: `padding-inline` and `padding-block`, `inline-size` and
  `block-size`. Rows follow the text direction, so layouts mirror in
  right-to-left text.
- `Box`: `padding`, `paddingInline`, `paddingBlock`, `as`, `grow`, `role`, `id`,
  `labelledby`.
- `Stack`: a column with `gap`, `align`, `justify`.
- `Inline`: a row with the same props. `wrap` (default on) breaks onto new
  lines, which keeps a row usable at large font scales.
- `Grid`: equal columns (`columns`) with `gap`. Items may shrink below their
  content, so long words wrap inside their column.
- `Spacer`: a fixed token step, or all the free space without a `size`.
- `SafeArea`: pads the chosen edges by `--wp-inset-*`, which the shell sets (on
  iOS including the native tab bar), falling back to `env(safe-area-inset-*)`.
- Tokens reach the CSS as custom properties set with `style:--name`, the one
  inline style the lint rule allows.

## Surface

- Props: `level` (0 to 4), `tone`, `radius`, `border`, `padding`, `as`.
- Tones set the background and the matching text colour: `base`, `raised`,
  `sunken`, `inverse`, `accent`, `accentContainer`, `success`, `warning`,
  `danger`, `info`.
- Elevation comes from the elevation tokens: a shadow in light themes, a tint in
  dark themes, a border in the sunlight theme. The iOS look draws level 1 as a
  hairline instead of a shadow.
- Not interactive. Use `Pressable` inside it.

## Accessibility

No roles of their own. `role` and `labelledby` let a caller make a region or
group. Colour pairs are checked by the gallery's axe run in all themes.

## Message keys

None.
