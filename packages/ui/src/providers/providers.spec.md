# Providers

Spec for `ThemeProvider`, `LookProvider`, `GameContextProvider` and
`UiMessagesProvider` (04 §5.1). Nest them in this order, from the outside:
`ThemeProvider`, `GameContextProvider` (in a game only), `UiMessagesProvider`,
then `Announcer`.

## ThemeProvider

- Props: `theme` (`system`, `light`, `dark`, `sunlight`), `role` (`neutral`,
  `hider`, `seeker`), `look` (`ios`, `android`, `web`), `density` (`default`,
  `glove`), `motion` (`system`, `full`, `reduced`), `dir`, `locale`, `fill`,
  `installed`.
- Renders one `div.wp-root`. It writes `data-theme`, `data-look`,
  `data-density`, `data-role`, `data-motion`, `data-installed`, `lang` and
  `dir`. The token stylesheet keys on the first three. `system` writes no
  `data-theme`, so the operating system's light or dark setting applies.
- Defines the role accent variables (`--wp-accent`, `--wp-on-accent`,
  `--wp-accent-container`, `--wp-on-accent-container`, `--wp-accent-solid`,
  `--wp-on-accent-solid`). Components colour themselves with these, never with a
  role token directly.
- `installed` is for a native shell or the installed web app: interface text is
  not selectable and a long press shows no callout (`user-select: none`,
  `-webkit-touch-callout: none`). Inputs, textareas, editable text and
  `.wp-selectable` (Text's `selectable` prop) keep both. In a browser tab it is
  off and everything stays selectable. The gallery's iOS and Android frames are
  installed.
- Reduced motion sets every `--wp-motion-duration-*` token to 0.
- Nesting overrides part of the tree.

## LookProvider

Overrides `look` for its subtree. No box of its own (`display: contents`). The
gallery wraps each triptych frame in a ThemeProvider with its own look. In an
app the look is set once.

## GameContextProvider

Props: `units`, `timeZone` (IANA), `size`, `expansion`, `mapVersion`,
`viewerRole`. No markup. Absent outside a game: `getGameContext()` returns
`undefined` and the locale's units and the device time zone apply. No component
takes a per-user unit or time zone inside a game (V2-2, V2-4).

## UiMessagesProvider

- Props: `catalog` (root only), `onError`.
- Resolves `MsgRef` text props for the current locale with the game's units and
  time zone. A message that fails to resolve shows as `{key}` and calls
  `onError`.
- Resolves `UI_MESSAGE_KEYS`: the default texts of built-in parts. Add an entry
  when a component needs one. The key must exist in `messages/en`.
- A nested provider needs no catalog. It takes its parent's and reads the
  nearest game context.

## Accessibility

No interactive parts. `lang` and `dir` are set on the root, so screen readers
pick the voice and layout mirrors.

## Message keys

`common.state.loading` (`UI_MESSAGE_KEYS.loading`).
