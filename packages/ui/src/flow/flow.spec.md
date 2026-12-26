# Flow: FlowStepper, FullScreenTakeover, CoachMark

04 §5.3. Status: `beta`. All are views: props in, callbacks out.

## FlowStepper

`steps` (`id`, `title`, optional `status` of `done` or `error`), `current`
(index), `onBack`, `onStep`, `level` (heading level of the step title, 1 or 2),
`backSlot` (default true).

- A back button (when `onBack` is given), "Step 2 of 4", the title of the
  current step as a heading, and a row of hexagon markers on a line.
- Markers: done (check), current (filled), error (warning), upcoming (number).
  They are decoration. The list is named "Steps"; each item says its state in
  words ("Set size, needs attention"), and the current one has
  `aria-current="step"`.
- Back is drawn per look (iOS chevron, Android and web arrow) and mirrors in
  right-to-left text. No back button shows without `onBack`: the caller omits it
  on the first step. Its place is kept, so the title never moves. A screen whose
  top bar already has the back button sets `backSlot={false}`: no slot, and the
  title starts at the content edge. The stepper has no inline padding of its
  own; the back glyph lines up with the content edge.
- With `onStep` the markers of earlier steps (and of a step that needs
  attention) are buttons named "Go to step: Set size" that call `onStep` with
  the step's index.

## FullScreenTakeover

`open`, `kind` (`role`, `start`, `gameOver`, `pause`, `rest`), `title`, `body`,
`children`, `actions`, `dismissible`, `onDismiss`.

- Modal, full screen: the app behind is inert, Tab stays inside, focus moves to
  the title and returns to the opener when it closes.
- The title is announced once per opening, assertively, through the Announcer.
- An action runs and closes it. `dismissible` adds a close button and lets
  Escape and the system back gesture leave; without it only the actions do.
- `role` and `start` tint the ground with the accent. The icon backs up each
  kind.
- Entering: iOS rises from the bottom, Android scales and fades, web fades.
  Reduced motion shows it at once.

## CoachMark

`open`, `anchor`, `placement`, `title`, `body`, `step` (`current`, `total`),
`onNext`, `onDismiss`.

- A Popover that stays anchored on every width (`compactBelow` is 0). Not modal:
  nothing behind it is inert and the page stays usable.
- Focus moves to its button and returns to the opener on close. Escape, a press
  elsewhere and tabbing out dismiss it, and `onDismiss` runs for every route.
  "Once per role" is the caller's rule.
- With `step` and `onNext` it is one of a tour: "1 of 2" and a Next button, and
  "Got it" on the last step.

## Message keys

`common.action.back`, `common.action.next`, `common.action.gotIt`,
`common.action.close`, `a11y.flow.step`, `a11y.flow.steps`,
`a11y.flow.stepLabel`, `a11y.coach.step`. Titles, bodies and actions come from
props. All are `draft`.

## Remaining for `stable`

Common to all: 310% font scale check; VoiceOver and TalkBack passes with the
transcript recorded; greyscale and CVD review; on-device check in the iOS and
Android Capacitor shells; design review and do/don't docs; copy review of the
message keys (all `draft`); performance budget; visual baselines (generated in
CI, not committed from here).

Specific:

- FlowStepper: hexagon markers at 8 or more steps (line width); the 310% layout
  of the title next to the back button.
- FullScreenTakeover: the POV-cut motion (04 P2) is a fade and scale for now;
  the safe-area insets from the shell; haptics on role change (no haptics
  service yet); one more pass on the assertive announcement on both platforms.
  PauseOverlay and RestPeriodScreen are built on it in the screens.
- CoachMark: placement near the keyboard and the tab bar (needs DS-05); the
  seen-once record belongs to a controller.
