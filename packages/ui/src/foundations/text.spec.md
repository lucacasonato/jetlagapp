# Text, Heading and Icon

## Text

- Props: `msg` (`Msg`, `MsgRef` or `UserText`; a raw string does not compile),
  `role` (22 type roles), `tone`, `numeric`, `maxLines`, `balance`, `uppercase`,
  `as`, `id`.
- Role styles come from the `--wp-type-*` tokens, so each look has its own
  family, size and line height.
- `MsgRef` is resolved by the messages provider and follows the locale. Markup
  `{#b}` and `{#i}` render as bold and italic. Other markup renders its content
  until a component exists for it.
- `UserText` gets `dir="auto"` and is isolated from the text around it.
- `numeric` uses tabular figures and sets `dir="ltr"`, so `12:04` never reorders
  in right-to-left text.
- `uppercase` defaults to the role (display, card title, banner, diagram roles).
  It is skipped for scripts without case (`:lang(ar)`, `ja`, `zh`, `ko`, `he`,
  `hi`, `th`, `fa`, `ur`).
- Wraps with `hyphens: auto` and `overflow-wrap: break-word`. `maxLines` clamps
  and keeps the full text in the page.
- Tones other than `inherit` use text and status tokens that pass contrast in
  all three themes. There is no disabled tone: a disabled control colours its
  own text.

## Heading

Real `h1` to `h4`. The level also picks the type role: `title1`, `title2`,
`title3`, `headline`.

## Icon

- Props: `name` (generated `IconName`), `size` (`sm`, `md`, `lg`, `xl`, from the
  `--wp-size-icon-*` tokens, so glove density enlarges it), `label`,
  `mirrorInRtl` (`auto` mirrors the names in `DIRECTIONAL_ICONS`), `container`
  (`none`, `hexagon`).
- Draws from the token sprite, which is inlined into the page once.
- Without `label` it is hidden from assistive technology. With one it is
  `role="img"` with that name.
- `weight` (outline or filled) is not implemented: the sprite has no filled
  variants yet.

## Accessibility and motion

Text scales with the root font size. No animation. Contrast is checked by the
gallery's axe run in every theme.

## Message keys

None. All text arrives through props.
