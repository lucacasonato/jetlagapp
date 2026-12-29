# Navigation host components: AppShell, TabBar, NavigationBar, NavigationRail, Sidebar, TopBar, StackHost, StackScreen, BackHandler

04 §3.5, §5.3; 05 §1.4. Status: `beta`.

Navigation content is data, not markup: tab items, titles and bar actions are
props, so the iOS tab model can go to the native tab bar (`toNativeTabs`). Game
status lives in the content area, never in a bar. Content reads its insets from
`--wp-inset-*` (the shell sets them; without them `env(safe-area-inset-*)`
applies).

## NavItem and BarAction

`NavItem`: `id`, `icon` (`IconName`, the `nav.*` icons), `label` (`TextContent`,
always shown), `badge` (a count, or `"dot"`). `BarAction`: `id`, `icon`,
`label`, `onPress`. A badge is hidden from assistive technology and added to the
item's name ("Chat 3 new", "Cards New activity").

## TabBar

`items`, `value`, `chrome` (`web` | `native`), `label`, `onChange`,
`onReselect`. Tapping the selected tab calls `onReselect` (scroll to top, pop to
the root), not `onChange`.

- `chrome="web"`: a `nav` with `aria-current="page"` on the selected item. iOS
  look: a floating capsule of blurred material. Other looks: a flat bar. It is
  not drawn while an on-screen keyboard is open (`keyboard.ts`: touch devices
  only, a focused text field and a visual viewport much shorter than the tallest
  one seen at this width; covers the iOS 26 case where only the visual viewport
  shrinks, and Android `adjustResize`).
- `chrome="native"` (iOS shell, SPK-S5): draws nothing, `aria-hidden`. It is a
  spacer whose height is `--wp-inset-bottom` and whose transition runs for
  `--wp-inset-duration`, both published by the shell (the bar plus the home
  indicator; 0 for the bar while the keyboard covers it or in a full-screen
  camera). `toNativeTabs(items)` gives the model for `nav.setTabs`: labels must
  be message references that exist in the native catalog (`native.tab.*`), a
  count is `badge`, a `dot` badge is `badge: null, dot: true`.
  `connectNativeTabs(bridge, { onSelect, onReselect })` (`native-chrome.ts`)
  sends tabs, selection and hiding to the shell and returns the controller, or
  `null` when the shell has no native bar.

## NavigationBar

Material 3 bottom bar, same props as `TabBar` without `chrome`. A pill behind
the icon marks the selected item. Drawn on every platform.

## Sidebar and NavigationRail

`Sidebar`: `items`, `value`, `variant` (`full` | `rail`), `label`, `header`,
`onChange`, `onReselect`. `NavigationRail` is `Sidebar` with `variant="rail"`.

## TopBar

`title`, `subtitle`, `onBack`, `backTitle`, `leading`, `trailing`, `largeTitle`,
`collapsed`, `titleId`. The title is the level-1 heading; with `largeTitle` the
inline copy is hidden from assistive technology. iOS: blurred bar, centred
title, chevron plus the previous title as back (its name is "Back to {title}").
Android and web: arrow back, title at the start.

## StackHost and StackScreen

`StackHost` clips the stack and shifts the screen below while the top one is
dragged away. Covered screens are `visibility: hidden`. A router that keeps the
whole stack mounted shows the real screen below. The web app's router mounts one
screen at a time, so each navigation first copies the screen it leaves (a
`GhostTrail` in `ghosts.ts`: `leaving()` from `beforeNavigate`,
`arrived(index,
traversal)` from `afterNavigate`), one copy per history entry,
by the entry's position. The host shows the copy of the entry before the current
one (a ghost: inert, hidden from assistive technology, scroll position kept)
below the top screen while it is swiped or slides out, asking `setGhostSource`
for it. Which screen it is comes from the history only, never from a screen's
parent in the route table, so it is right across layouts, tabs and replaced
entries; with no copy for that entry (a deep link, an entry too far back, a
position the router cannot read) there is no ghost and no parallax. The ghost is
shifted 30% and dimmed like a covered screen. It is a static copy: canvases (the
map) and form values are not in it. `safeBottom` (default off): no tab bar sits
below the stack (the screens outside both shells), so each screen pads its body
by the bottom inset.

`StackScreen`: `id`, `title`, `subtitle`, `presentation` (`push`, `modal`,
`sheet`, `fullScreen`), `onBack`, `backBehaviour` (`default` | `confirm`),
`confirm` (title, body, leave, stay), `backTitle`, `leading`, `trailing`,
`largeTitle`, `bar`, `animateEnter`, `ghostBelow` (`onBack` goes back in the
history: show the ghost below).

- `bar={false}`: no top bar, so the screen pads itself by the top inset
  (`--wp-inset-top`, which the app root zeroes while the connection banner
  covers the status bar); the background runs under the inset. Side insets are
  always padded.
- An open keyboard: the body pads its end by `--wp-keyboard-inset` (and uses it
  as `scroll-padding`), so content lays out above the keyboard and scrolls
  inside the body; the page itself never scrolls. The iOS shell publishes the
  variable (and `--wp-keyboard-duration`) and locks the web view's scroll view;
  elsewhere `watchKeyboardInset()` (`keyboard.ts`, started by the app root)
  measures it from the visual viewport. It also scrolls a focused field the
  keyboard covers into view.
- **Pinned actions (`PinnedFoot`):** a screen's body is the one thing that
  scrolls. Actions that stay at the bottom go in a `PinnedFoot` anywhere in the
  screen's markup: it hands them to the `StackScreen`, which draws them under
  the body (a sibling, not a sticky child), padded for the keyboard and, with
  `safeBottom`, the home indicator. A focused field scrolls into view above
  them. Without a screen around, or with `pinned={false}`, they stay in the
  content. Never use `position: sticky` for a screen's bottom actions.
- A flow that is a page of its own registers its full-screen overlay with
  `reclaimBar`: the web bottom bar then gives up its room as well, and the stack
  pads for the bottom inset itself.
- No `onBack` means a root screen: no back button, no gesture, no back handler.
- Back always goes through `handleBack()`. With `confirm` it asks first and
  calls `onBack` only on "leave".
- **Swipe back (iOS look, push):** a 20 px strip along the start edge (the end
  edge in right-to-left text) starts a drag after 8 px. The screen follows the
  finger, the screen below slides in behind it. Release: a flick of 0.5 px/ms
  decides, otherwise 40% of the width. Not committed: a spring
  (`motion.spring.default`) returns it. The spring is JS, so the drag is
  **interruptible**: while it settles, a full-screen catcher takes any press and
  the drag continues from the current offset. A pointer that rested for 100 ms
  has no velocity. The release asks `handleBack()`; if a handler said no, the
  screen springs back.
- **Pop animation:** a commit, and the back button (iOS look, with a ghost
  below, motion not reduced), slide the screen out over the screen below before
  `onBack` runs. The screen that mounts afterwards does not play its entrance
  (`markPopArrival`). Keyboard and browser back pop without a slide.
- **Predictive back (Android):** `backProgress`, `backCommit`, `backCancel` from
  the shell drive a preview (scale to 0.9, a shift towards the edge, growing
  corner radius). Commit shrinks and fades out, then pops. Cancel returns.
- **Reduced motion:** the drag still follows the finger; the release, the
  preview, the exit and the entrance are instant.
- Entrance: iOS slides from the end side, Android shared-axis, web fade with an
  8 px slide, modal and sheet from the bottom. The router owns other pop
  transitions (View Transitions API); the screen only animates gestures.

## Native stack (iOS shell)

When the shell reports `navstack.v1`, a `UINavigationController` owns the
screens and the one web view moves to the screen on top
(`apps/web/src/lib/controllers/native-stack.ts`,
`apps/ios/App/App/Nav/NativeStack.swift`). `setNativeStack(true)` makes every
`StackScreen` leave the bar, the swipe, the entrance and the ghost to the shell.
A root screen with a large title keeps its own bar: it collapses as the body
scrolls, which the native one cannot follow. The bar's title and trailing
actions go to the native bar.

- A push covers the screen with a still, renders the new route under it, then
  slides a native screen in with the web view. `focus()` calls are held
  meanwhile (`FocusGate`) and made once the web view is on the new screen, so
  the keyboard comes with it.
- A native pop (back button, edge swipe) is followed by the router going back in
  history; the still stays until the route is drawn. The keyboard leaves with
  the screen; the page's keyboard inset is held until the pop ends.
- A root screen (each tab's first screen) resets the stack. A deep link opens
  with its parents (screens.ts) below it, each drawn once for its still.
- `StackScreen` wants back only with `backBehaviour="confirm"`. While
  `wantsBack()` is true (an open dialog, a form that asks), the swipe is off and
  the back button sends `navstack.backRequested`, which runs `handleBack()`.
- The full-width back swipe of iOS 26 is off: the page has horizontal drags
  (maps, carousels).

## BackHandler and the back chain

`BackHandler` (`onBack(): "handled" | "default"`, `enabled`, `fallback`)
registers for its lifetime. `back.ts` is the single entry: `handleBack()` closes
the top overlay layer (`dismissTopLayer`), then asks handlers, most recent
first, then the `fallback` handlers (a tab bar that goes to its first tab: it
mounts after the screens inside it, and must be asked after them). Returns
`default` when nobody took it. Shells and router call:

- `handleBack()`: Android back button (`nav.back`), browser back. Web:
  `popstate` (`apps/web/src/lib/controllers/router-back.ts`).
- `backProgress`, `backCommit`, `backCancel`: predictive back
  (`nav.backProgress`, `nav.backCommit`, `nav.backCancel`).
- `connectNativeBack(bridge)` wires all four events to these functions; what
  nobody handled calls `nav.exitApp()`. `AppRoot` calls it once at app start
  (`native-back.test.ts` fails if it stops). It also sends
  `nav.setBackHandled(wantsBack())` at start and each time the answer changes:
  `wantsBack()` is true while an overlay layer is open or a handler that wants
  back is registered (`registerBackHandler(handler, wants)`; a `BackHandler`
  with `enabled={false}` does not). Android's shell takes back only while this
  is true; otherwise the shell moves the app to the background itself, because
  the system's handling of back at the root finishes the activity (and the page
  and its route with it).

## AppShell

`nav`, `value`, `content`, `secondary`, `variant` (`app` | `game`), `chrome`,
`windowClass`, `navLabel`, `activeStripSlot`, `returnToGameSlot`, `brand`,
`onChange`, `onReselect`. The class comes from the shell's own width in rem:
compact under 37.5 rem (600 px), medium to 52.5 rem (840 px), expanded above.

| Class    | iOS look | Android look  | Web look |
| -------- | -------- | ------------- | -------- |
| compact  | TabBar   | NavigationBar | TabBar   |
| medium   | rail     | rail          | rail     |
| expanded | Sidebar  | rail          | Sidebar  |

`secondary` shows next to the content in expanded windows only. With
`chrome="native"` the bottom bar is the placeholder at every size. Landmarks:
one `nav`, one `main`.

In the iOS look the bottom bar floats (the capsule, or the native bar). The
content area runs on under it and the shell sets `--wp-bar-overlap` (its
height). A `StackScreen` keeps its content above the bar, unless it is
`underBar` (the game's Map tab): then it runs to the bottom edge and its content
gets `--wp-under-bar`, which the map's bottom overlays sit above. Android and
the web keep a flat bar below the content.

## Message keys

`common.action.back`, `a11y.nav.main`, `a11y.nav.badgeDot` (in
`UI_MESSAGE_KEYS`); `a11y.nav.backTo`, `a11y.nav.badgeCount` (used by
reference).

## Gallery

Not exported: `NativeShellSimulation` (stories only) sets the inset variables
and draws a labelled stand-in for the native bar, so the placeholder can be seen
and tested. There is no toolbar toggle for it yet: the stories choose
`chrome="native"`.

## Remaining for `stable`

Common to all: the 04 §6.7 manual checks (310% font scale, VoiceOver and
TalkBack passes with transcripts, greyscale and CVD review, on-device iOS and
Android checks, design review sign-off), copy review of the message keys (all
`draft`), and visual baselines (generated in CI).

- **TabBar:** the native placeholder against the real `UITabBar` (NAT-03):
  insets, `--wp-inset-duration`, keyboard and a hidden bar on a device; the
  Liquid Glass look of the web capsule against UIKit. Keyboard detection on real
  iOS 26 Safari and Android.
- **NavigationBar, Sidebar, NavigationRail:** against Material 3 (indicator
  size, ripple, rail header); keyboard shortcuts for the web sidebar are not
  built.
- **TopBar:** large-title collapse feel and Material medium and large bars
  against Material (only one inline and one large variant exist); the `leading`
  action next to a back button is not offered.
- **StackScreen:** swipe feel on a real touch screen (edge zone, velocity,
  spring, the 20 px strip taking a tap at the edge); the predictive preview
  against Android's own; `modal`/`sheet` presentations have an entrance but no
  drag-to-dismiss; haptics.
- **BackHandler, back chain:** wired in the shells (NAT-03) and in the web
  router (CLI-01). Android's system back-to-home preview is not shown: the shell
  always takes back, so that the root moves the task to the background instead
  of finishing the activity.
- **AppShell:** the window classes on real tablets and foldables; the split of
  the second pane is a fixed share.

## Native alerts and menus

`presentNativeAlert(bridge, { title, body, actions })` and
`presentNativeMenu(bridge, { label, items, anchor })` (`overlays/native-ui.ts`)
show a `Dialog` or `Menu` natively when the shell has `ui.native.v1` and every
text is a message reference in the native catalog. They return `false`
otherwise, and the caller opens the web `Dialog` or `Menu`. A native menu is a
flat list of text items: icons, checked or disabled items and labelled groups
need the web `Menu`.
