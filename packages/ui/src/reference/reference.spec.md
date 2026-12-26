# Reference: RulesSnippet

04 §5.3. Status: `beta`. A view: props in.

## RulesSnippet

`title`, `blocks` (`heading`, `p`, `list` with `ordered` and `items`, `table`
with rows of `size` and `text` cells, `image` with `src` and `alt`, `quote`,
`banner`; every text is a message reference), `units` (`metric` or `imperial`),
`level`. The Rules tab draws the rulebook chapters with it (SCR-03).

- Headings stay headings: the title is level 2 (or 3) and block headings sit one
  below it. Lists are real lists. Bold, italic and other markup in the messages
  are drawn by `Text`.
- Sizes need no prop: the content loader binds the size into each message (01
  §0.6). The spec's `size` prop is therefore not here.
- Inside a game values read in the game's units. `units` shows the snippet in
  the other system (the rules reference outside a game, 04 §4.6): it gives the
  components below it a messages context with the units changed, so every text
  in the snippet is formatted with them. Rules values are paired and never
  converted (V2-2).

## Message keys

None. Everything comes from props.

## Remaining for `stable`

Common list as in `flow.spec.md`, and:

- Draw the size and unit markup with SizePill and DynamicUnit once DS-06 lands
  (`TODO(DS-06)` in the component). Until then that markup renders its text.
- The `{#link}` markup (links to other articles) renders its text: no link
  component exists yet.
- A check with the real article content from the loader, in a sheet.
