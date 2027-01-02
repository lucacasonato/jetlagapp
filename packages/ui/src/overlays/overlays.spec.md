# Overlays: Dialog, Sheet, Popover, Menu, Tooltip

04 §5.3. Status: `beta`. Everything here is a layer over the app (except the
persistent Sheet and the Tooltip description). Layers are not rendered in place:
`Overlay` (internal) moves them into the app root (the outermost `.wp-root`),
which is `position: relative`, so they stay inside a gallery device frame and
inside the real app window alike.

## Shared behaviour (`Overlay`, `layers.ts`, `focus.ts`)

- **Inert background.** A modal layer sets `inert` on everything else in the app
  root, so the focus order and the accessibility tree hold only the layer. Live
  regions (`data-wp-live`: the Announcer and the toasts) stay active, so
  announcements still arrive.
- **Focus in.** Focus moves to the element marked `data-initial-focus`, else the
  first focusable element, else the panel. The mark can sit on an element with a
  `tabindex` (a heading), which then takes focus itself.
- **Focus trap.** Tab from the last control goes to the first, Shift+Tab the
  other way. Between the ends the browser moves focus as usual.
- **Focus out.** On close, focus returns to what had it when the layer opened,
  if that is still in the page.
- **Escape and back.** Escape goes to the top layer that takes it, in the app
  root the event happened in (a page with several roots, like the gallery's
  three looks, keeps their layers apart). A tooltip does not take it: it hides
  itself and Escape carries on to the layer under it. `dismissTopLayer()` does
  the same for the Android back button and the iOS dismiss gesture (the
  navigation task wires it).
- **Safe areas.** `popup` layers are padded by the shell insets (`--wp-inset-*`,
  else `env(safe-area-inset-*)`), and placement keeps inside that padding.
  Layers that fill the screen (Dialog scrim, Sheet, takeovers, MediaViewer)
  cover it and keep their bars and actions out of the insets.
- **Bottom bar.** A modal layer covers the bottom bar (the tab bar, the
  navigation bar), as an iOS sheet, an Android modal bottom sheet and a web
  dialog all do: while one is open the bar is out of the picture and takes no
  press. `Overlay` registers every modal layer with the app's
  `FullScreenOverlays` (`registerModal`), so nothing is done per screen. The web
  bars hide (`visibility`, they keep their room), and the iOS shell hides its
  native tab bar through the same state (`bottomBarHidden`). The side navigation
  (sidebar, rail) stays, under the scrim. The modal layers are the Dialog, the
  Sheet (not a peeked blocking one, not a persistent one), the Popover as a
  sheet, the reaction focus layer, the media viewer, the photo editor and the
  takeovers. Popovers, menus, tooltips and the persistent sheet are not modal
  and keep the bar. A sheet reads its bottom inset (`--wp-inset-bottom`, else
  the safe area) as room below its last row, and its surface runs to the
  screen's edge.
- **Stacking.** `popup` layers (Popover, Menu, Tooltip) sit above `overlay`
  layers (Dialog, Sheet), and toasts above both.
- **Motion.** A layer stays mounted until its exit animation has finished. All
  durations are motion tokens, which are `0ms` with reduced motion, so a layer
  then closes at once.
- **Leaving.** A layer goes away with the component that drew it, even open: a
  page left with a sheet open (a tab switch) takes the sheet with it at once, so
  no frozen copy stays in the app root to show next to a new one.
- **Looks.** Each component reads the look from the theme context and sets
  `data-look` on its own root, so the nearest `LookProvider` wins.

## Dialog

`open` (bindable), `title`, `body`, `children` (extra content), `actions`
(`{ label, onPress, variant, cancel, keepOpen, disabled }`), `destructive`,
`dismissible`, `onDismiss`.

- States: opening, open, closing.
- Focus starts on the least destructive action: the one marked `cancel`, else
  the first that is not `destructive`.
- `destructive` makes it an `alertdialog` and adds a warning icon.
- An action closes the dialog after its `onPress`, unless `keepOpen`.
- Escape and a press on the scrim dismiss it unless `dismissible` is off.
- With two actions the cancel reads first.
- iOS: an alert 17 rem wide, centred text, the actions as plain text rows
  between hairlines (side by side when both fit, else stacked with the preferred
  one on top). The preferred action is bold, a destructive one red. It fades in
  and does not scale.
- Android: a Material 3 dialog (28 dp corners, 24 dp padding) with text buttons
  at the end; a destructive action is a red text button, and a destructive
  dialog centres its icon and title.
- Web: a card with buttons at the end. Only the deciding action is filled; in a
  destructive dialog that is the destructive action and the cancel is outlined,
  never two filled buttons.

## Sheet

`open`, `title`, `size` (`fit`, `medium`, `large`, `full`), `detents`, `detent`
(bindable), `dismissible`, `blocking`, `persistent`, `header`, `children`,
`onDismiss`.

- **Detents** are the heights it rests at: `peek` (the header), `fit` (the
  content, at most the large height), `medium` (50%), `tall` (62%, only when
  asked for: the reaction picker), `large` (85%), `full`. `size` picks the
  default set: fit gives `fit`; medium gives `medium` and `large`; large and
  full give themselves. A persistent sheet adds `peek`.
- **Drag** on the header or the grabber moves the sheet and settles on the
  nearest detent; a flick carries it to the next. A drag below the lowest detent
  dismisses it when it can be dismissed (`detents.ts`, unit tested).
- **Without a drag.** The grabber is a button ("Expand sheet", "Collapse
  sheet"): Enter and Space step up, and back to the lowest from the top; the
  arrow keys step either way. The close button is there whenever the sheet can
  be dismissed. Escape closes.
- **Kinds.** Modal (default): scrim, inert background, trap. `blocking`: modal
  and not dismissible, and it adds `peek`: dragging or the grabber lowers it to
  the header and a tap on the header raises it again; while peeked it is not
  modal and the page behind works. `persistent`: not a layer, drawn over its
  positioned parent, no scrim, Escape lowers it (or closes it when
  `dismissible`).
- **Wide windows** (52 rem and up): a side panel at the end edge, no detents, no
  grabber. A blocking or persistent panel is docked: it reserves its width on
  what it is drawn over (the app root, or a persistent sheet's positioned
  parent) through `data-wp-side-panel` (`side-panel.ts`), so the content reflows
  beside it and nothing is covered. It runs from the top edge, so its top corner
  is square where it meets the bar above (the role banner in a game). Its header
  has a "Hide panel" button that collapses it to a slim tab at the edge, which
  shows the title and brings it back ("Show panel"); focus moves between the
  two. Collapsed is the wide form of `peek` (the bound `detent` is `peek`): a
  blocking panel is not modal while collapsed, and Escape collapses a persistent
  one.
- A body that scrolls is focusable, so the keyboard can scroll it. A peeked
  sheet's body is inert.

## Popover

`open`, `anchor`, `placement` (`bottom-start`, `top`, `end`, ...), `title` (its
heading and name), `children`, `onDismiss`, `arrow`, `spotlight`.

- The title is drawn once, as the heading, in both forms: do not repeat it in
  the content. As a sheet it needs no cancel either: the sheet has its close
  button.
- `arrow` points from the panel to the anchor, kept off the corners. `spotlight`
  dims the rest of the layer and leaves the anchor lit; the dim takes no press.
  CoachMark uses both.

- Not modal. Focus moves in; Escape, a press outside, or Tab past either end
  closes it and focus goes back to the anchor.
- Placed with `position.ts` (flips to the other side when it does not fit and
  stays inside the app root; start and end follow the text direction).
- Below 600 px (`compactBelow`) it renders as a `fit` Sheet. `compactBelow={0}`
  keeps it anchored on any width (CoachMark does).

## Menu

`open`, `anchor`, `label`, `items` (items, `group`s with a label, `divider`s),
`placement`, `onSelect(id)`, `onDismiss`. An item has `label`, `icon`,
`destructive`, `disabled` and `checked` (makes it a checkbox).

- ARIA menu pattern: focus on the first item; ArrowUp/Down (wrapping), Home,
  End; typing letters jumps to the next item that starts with them
  (`typeahead.ts`, unit tested); Enter and Space choose; Escape and Tab close.
- A disabled item stays reachable (`aria-disabled`) and does nothing.
- Destructive items use the danger tone and keep their text label.
- The data form of `items` is what the native menu on iOS and Android takes
  through the bridge (03 §3.5).

## Tooltip

`content`, `placement`, `children({ describedby })`.

- The text is the control's description at all times (a visually hidden element
  referenced by `aria-describedby`), so the bubble is hidden from assistive
  technology.
- The bubble shows on keyboard focus (not on a click, and not when the app moved
  focus itself) and on hover after 400 ms, with a mouse or a pen. It never shows
  for a touch, not even a long press. Escape hides it. It stays while the
  pointer is on it (WCAG 1.4.13).
- It is drawn in the popup layer of the app root, so no container clips it
  (toasts, the team board), and it keeps to the safe area. `IconButton` uses it
  for its label (`describe={false}`: the label is already its name).

## SearchOverlay

Search in a layer of its own, opened from a `SearchTrigger` (or a searchable
Select). A view: `query`, `suggestions` (sections, shown while the query is
empty: recent or nearby) and `results` come in; `onQuery`, `onPick`, `onSubmit`
(a search that runs on request, with an optional "Search for …" row) and
`onClose` go out. The caller's controller filters.

- A dialog (`aria-modal`) named by `label`. The field has the focus on open and
  is a combobox over one listbox (sections are `group`s); the arrow keys move
  `aria-activedescendant`, Enter picks, a status says "N results". Tab stays
  inside; focus goes back to the trigger.
- Escape, the back chain (Android back), Cancel (iOS), the back arrow (Android,
  web) and, on wide windows, the scrim and a close button close it. A pick
  closes it and plays the selection haptic.
- Under the medium breakpoint it fills the app and registers as a full-screen
  overlay (the tab bar goes). iOS: the search controller (field in the top bar,
  Cancel at the trailing edge, the bar rises in). Android: the M3 search view
  (back arrow, a borderless field in a tinted header, a divider). Web: the
  Android shape with an outlined field.
- From the medium breakpoint: a dialog near the top (40rem wide, at most 36rem
  tall) over a scrim, as a command palette. A full-screen list on a desktop
  window is rows too long to read across, and the page stays in view.
- The list is the only area that scrolls (`overscroll-behavior: contain`). Its
  end pads by `--wp-keyboard-inset` (from the shell, or measured here from the
  visual viewport) and the safe area, so the last rows scroll above the
  keyboard. A touch drag of the list puts the keyboard away.

## Haptics

A destructive Dialog action plays a warning through the haptics service, and so
does a destructive choice in `presentNativeAlert` when it is given the service.
A sheet that snaps to a detent plays nothing: system sheets do not, and haptics
are kept for meaningful moments.

## Message keys

`common.action.close`, `a11y.sheet.expand`, `a11y.sheet.collapse`,
`a11y.sheet.hidePanel`, `a11y.sheet.showPanel`. Dialog, Popover, Menu and
Tooltip text comes from props.

## Remaining for `stable`

Common to all: 310% font scale check; VoiceOver and TalkBack passes with the
transcript recorded; greyscale and CVD review; on-device check in the iOS and
Android Capacitor shells; design review and do/don't docs; copy review of the
message keys (all `draft`); performance budget; visual baselines (generated in
CI, not committed from here).

Specific:

- Dialog: on-device check of the iOS alert and Android dialog looks; hold-to-
  confirm alternative flow with `HoldToConfirm` (DS-04a) once it exists.
- Sheet: on-device drag feel and detent heights against UIKit and Material
  sheets; safe-area inset below the sheet (needs the shell values); the
  side-panel threshold on real tablets.
- Popover: on-device check of the sheet fallback; positioning near the keyboard.
- Menu: bridge-presented native menus (03 §3.5) are not built here.
- Tooltip: check on a real touch screen that nothing shows.
