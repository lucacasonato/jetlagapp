# Storybook review: iOS, Android and web (2026-12-24)

Product owner review of the gallery, merged from three review passes and the
product owner's own notes. The DS-13 tasks fix everything here. Decisions on
the open questions are at the end.

Captures (resting states and hover/press/focus grids), readable on the review
machine:
`/private/tmp/claude-501/-Users-lucacasonato/4e9cbbec-d5f5-4c7e-88fd-2a6c6a89fa44/scratchpad/`
`cap/`, `cap2/` (resting) and `st/`, `st2/` (state grids).

## Rules that changed earlier calls

- Pressed button corners: iOS has no corner change (keep the dim, slightly
  softer). Android keeps the corner change, fixed as in "Buttons".
- Android progress bar end dot: Material 3's end dot marks where the track
  stops and is hidden once the bar reaches 100%.
- ChecklistItem and the linear ProgressBar have problems (below).
- Passkey wording never names a specific password manager on any platform.

## Shared causes

1. Press feedback comes from one place, `foundations/Pressable.svelte`.
   - iOS fades the whole control to 55%.
   - The pressed corner radius applies on every platform and isn't animated.
   - The Android ripple and hover layer don't fill rectangular shapes or chips:
     TimerChip scrub, social sign-in, ReturnToGameBar, sync chips, pills,
     SizePill.
   - Components outside Pressable get no hover or press feedback: Switch,
     Checkbox, Radio, Segmented, Tabs, Menu, Accordion and the fields.
2. The keyboard focus ring shows for mouse, touch and programmatic focus: when
   you click or tap a field (including the code input), when an overlay opens,
   and on the FullScreenTakeover heading.
3. On Android the field outline cuts through the floating label (TextField,
   TextArea, Select, DateTimePicker, all via `FieldShell.svelte`).
4. Content changes size when its state changes: Tabs, Segmented on Android,
   SizePill, TextField when the clear button appears, SearchField while typing,
   FlowStepper when the back chevron appears, the Stepper value, HoldToConfirm
   on Enter.
5. Text wrapping: UI text is hyphenated; emails and URLs get a hyphen inserted
   mid-value; narrow layouts break words mid-letter instead of reflowing.
6. Feedback components have no per-platform versions: Toast, dialog actions,
   Spinner, search, back link, HoldToConfirm and destructive confirmations are
   built once and only re-themed.

## Content bugs

- UnlockChallenge reads "Open the [object Object] to page 12"
  (`packages/ui/src/lobby/UnlockChallenge.svelte:81`: a nested `{ key }` param
  is stringified instead of looked up).
- PasskeyPrompt says "saved in iCloud Keychain" on every platform; use generic
  wording.
- SocialSignInButton: Apple and Google logos missing (breaks both brand rules);
  Android lists Apple before Google.
- EmailOtpVerification: the resend countdown turns an increasingly urgent red;
  "Open mail app" shows on web.
- Countdown: "Starts in" comes after the time instead of before; doesn't line
  up with "Game time".
- CoachMark: the "Open status" button does nothing.

## Buttons

- Pressed corners on Android: animate both ways (ideally a spring), fire on
  every tap (now skipped on the first press, late on later ones), start from
  the pill's real radius (half its height), not 9999.
- Button groups: the vertical stack and the ghost group look bad; the joined
  horizontal group on web draws doubled borders; the joined group is a
  Material pattern that doesn't belong on iOS.
- Toggle IconButton: on and off hard to tell apart; hover looks like on.
- HoldToConfirm: hold on desktop, swipe-to-confirm slider on iOS and Android;
  jumps on Enter; German label cut off ("ochgeschwindigkeitss"); the ring looks
  like a radio button.
- Two-step destructive button: Cancel appears under the finger; the destructive
  button jumps sideways.
- Busy buttons still react to hover and press.
- Web: hover on filled buttons barely shows and lightens instead of darkening.
- iOS: the FAB is a Material pattern.

## Fields

- All fields: no hover state; click/tap shows the full focus ring; on iOS a
  dark border on top of the fill.
- TextField: height changes when the clear button appears or disappears.
- TextArea: on Android the unfocused label is too bold and dark; the "17 of 80"
  counter wraps when narrow.
- SearchField: grows taller once you type; search icon not vertically centred;
  on Android no placeholder (`FieldShell.svelte:277` hides it until the label
  floats, and search has no visible label); no cancel on Android (see
  decisions); iOS should be a grey fill with no border, Android a filled bar
  rather than an outlined pill.
- Select: the searchable dropdown aligns to the viewport's left edge instead of
  the field; the native `<select>` has no hover.
- DateTimePicker: the time-zone chip is too wide (value squeezed to "13/0" on
  mobile); chip text not vertically centred; calendar button nearly invisible
  in dark mode; on iOS date and time should use native pickers.
- DurationInput: in narrow columns the boxes stack on iOS and grow ~100px on
  Android; on iOS use a wheel picker.

## Selection controls

- Switch: on iOS and web the thumb touches top and bottom but has side room;
  iOS off state has a track border, grey thumb and always-on I/O marks; on
  Android no halo on hover/press and the thumb doesn't grow while pressed.
- Checkbox and Radio: no hover or press state, no Android ripple; iOS uses
  square checkboxes.
- RadioGroup in a 2×2 grid on iOS: checkmarks overflow into the next column;
  long labels spill over (iOS and Android); in the disabled group unselected
  options show empty circles.
- SegmentedControl: hover never fires (the invisible input covers the face); on
  web the selected segment is hard to see; on Android text shifts when the
  checkmark appears, icons are swapped on selection, and the focus ring is
  square inside the rounded group; with 5 options words break mid-letter on
  mobile and the iOS thumb becomes a tall oval; on iOS the selected segment is
  bold with an inset ring.
- Slider: no way to show ticks for discrete steps; matrix ticks don't line up
  with the knob centre; iOS thumb is accent-coloured with a white border, the
  track has a border, −/+ are bare glyphs; Android handle doesn't narrow while
  dragging and overhangs the track at 100.
- Stepper: should fill its container so the buttons don't move; "3 rotations"
  wraps across three lines; disabled looks almost like enabled; on iOS one
  joined capsule.
- Chips and pills: hover background doesn't fill the pill; in the matrix pills
  overlap (no row gap); on iOS selected chips get a checkmark.
- SizePill: hover and selected backgrounds spill outside the pill; the
  checkmark shifts the layout; selected looks like a focus ring.
- ChecklistItem: on iOS doesn't look tappable; text under "passed"/"failed"
  misaligned; "Needs evidence" and "Submit photo" misaligned.
- "Share your location while you play": checkboxes don't line up with labels.

## Feedback and display

- Progress: linear bar looks poor on iOS and web; Android end dot shows at 100%;
  Android indeterminate bar overflows its container; the "Almost done" ring has
  an uneven stroke and is clipped.
- Spinner: on iOS only visibly animates at the largest size, ticks don't fade,
  and the in-button spinner uses a different style; on Android the arc stays a
  fixed length instead of growing and shrinking.
- Toast: not enough right padding; too much space between Undo and Dismiss; on
  iOS multi-line toasts look like blobs; on web stacked toasts aren't
  right-aligned; the "Dismiss" tooltip is clipped; on Android snackbars are
  always dark, not tinted.
- Banner: no space above action buttons; banners without a subtitle are spaced
  oddly with the dismiss button.
- Countdown and TimerChip: black text on an overwhelming dark circle; "Hurry"
  and the hatched "Overdue" have low contrast; the long-label story has no long
  label.
- Divider: almost invisible; on iOS the inset doesn't line up with the text.
- KeyValue: on web label and value ~800px apart; on iOS the value is bold where
  native shows it in grey.
- PlayerAvatarStack: "+X" sits behind the last avatar instead of in front.
- ErrorState: the "Details" disclosure is wider than the content above.

## Overlays

- Dialog: on iOS actions are text buttons with hairline separators and no
  scale-in from 0.94; on Android actions are text buttons; the destructive
  Dialog has two competing filled buttons and on web auto-focuses Cancel with a
  ring.
- Popover on mobile: title twice; both × and Cancel; doesn't render in the
  three-platform view.
- CoachMark: no arrow, no spotlight; auto-focuses with a ring; doesn't render in
  the three-platform view.
- MediaViewer: iOS toolbar wraps; background navy instead of black; controls in
  the status-bar area; close button shows a focus ring on open.
- FullScreenTakeover: × in the status-bar area; on web the heading shows a focus
  box on open.
- Tooltips appear on touch devices and are clipped by their container
  (LobbyTeamBoard, Toast).

## Navigation and lists

- Tabs: iOS shifts on selection; the indicator jumps instead of sliding; iOS
  cuts long labels mid-word, Android truncates with no fade; on Android the
  active label isn't accent-coloured and there's no ripple.
- Lists: on Android and web corner styles differ between sectioned and plain
  lists and between sections on one page; on iOS rows fade when pressed instead
  of highlighting; iOS separators don't line up with the text; outlined cards
  have heavy borders.
- Menu and Accordion: no press state, no Android ripple; the iOS Accordion
  chevron rotates 180° instead of 90°.
- Back link is an underlined text link; iOS needs a native back button and
  Android a top-bar arrow.

## Game and lobby components

- FlowStepper: title moves down when the back chevron appears; can't go back by
  tapping an earlier step.
- PlayerRow (mobile): name wraps one letter per line; tags run off the edge.
- RoleBanner: "You are hiding", "End game" and "Run 3 of 6" misaligned; "Paused"
  has a dashed underline that looks like a link.
- "Paused" and "Move in progress" not vertically aligned with each other.
- ReturnToGameBar: text misaligned; no focus state on mobile; no chevron on web.
- LobbyTeamBoard: drag preview includes the next player and stray borders;
  unwanted horizontal scroll; four controls per row is too dense; Shuffle styled
  differently on mobile and web.
- ConnectionStatusBanner: black button on the red "not delivered" banner has
  poor contrast; "Show waiting changes" indented too far.
- SyncStatusIndicator: hover background wrong and wider than the chip; plain and
  pill items don't line up vertically.

## Fine as is

Tag, Badge, Avatar, EmptyState, MediaPicker, Skeleton, TeamBadge, SizeValue,
LocationSharingPill (apart from the checkbox alignment), ShareLink, QrScanner,
light and dark themes, RTL mirroring, Sheet "fit". InviteQR and
PermissionPrimer apart from the hyphenation.

## Decisions (coordinator, following the review's suggestions)

- Spinner vs indeterminate bar: the bar for loading a known area or page; the
  spinner for small inline waits (inside buttons, pull-to-refresh).
- Search on Android: Material search with a back arrow and a clear ×, a visible
  placeholder, and no Cancel button. iOS keeps Cancel.
- Toggle IconButton stays, with on, off and hover clearly different.

## Fix order

1. Content bugs. 2. Text wrapping. 3. Phone-width layouts. 4. Stop things
shifting. 5. Focus (keyboard only; Android outline vs label). 6. Pressable
(iOS dim without corner change and row highlight; Android reliable corner
morph and ripple clipping; state layers on native-input components).
7. Per-platform components. 8. Polish.
