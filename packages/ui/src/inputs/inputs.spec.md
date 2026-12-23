# Inputs: fields, choices, numbers, time, checklist

Spec for DS-04a (04 §5.2, §3.3). All are views: values come in as props or
`$bindable`, changes go out as callbacks. All text is a message (`TextContent`);
a value a user types is plain `string` (never translated). Every component is
`beta`; what is left for `stable` is at the end.

Shared parts: `FieldShell` (label, bordered box, supporting and error text),
`ControlGlyph` (the marks inside controls), `Listbox` (combobox popup),
`StepButton`. The sprite has only game icons, so the marks (check, minus, plus,
chevron, close, search, alert, question) are drawn by `ControlGlyph` from
`glyphs.ts`; they move to the icon pipeline when it has chrome icons (04 §2.7).

Every control writes the nearest look as `data-look` on its own root and styles
on that.

## TextField, TextArea, SearchField, Select, DateTimePicker (FieldShell)

The label is always visible and tied to the control with `for`. `supportingText`
and `error` are linked with `aria-describedby`; an error is also drawn with an
alert glyph and its text, and sets `aria-invalid`. The error sits in a polite
live region. `required` adds a "Required" word and the native `required`.
States: empty, filled, focus (3 px ring), error, disabled, read-only.

| Look    | Field                                                   |
| ------- | ------------------------------------------------------- |
| iOS     | rounded, filled; label above                            |
| Android | outlined, 4 px radius; the label floats onto the border |
| Web     | outlined; label above                                   |

Boundaries use `border.default` (3:1). The Android label floats when the field
has focus, a value or a placeholder.

- **TextField**: `value` (bindable), `placeholder`, `prefix`, `suffix`,
  `clearable` (a named Clear button, returns focus), `type` (text, email, tel,
  number, search), `autocomplete`, `inputmode`, `enterkeyhint`, `maxlength`,
  `onInput`, `onSubmit` (Enter). `dir="auto"` for typed text.
- **TextArea**: grows from `minRows` to `maxRows` (a hidden copy of the text
  sets the height, no script sizing), then scrolls. `maxlength` shows a counter
  (`n of max`); the counter is not live. A separate status says "Character limit
  reached" once at the limit.
- **SearchField**: `label` is the name, not drawn (magnifier and placeholder).
  `suggestions` (`{id, label}`) make it a combobox: `role="combobox"`,
  `aria-expanded`, `aria-controls`, `aria-activedescendant`; Arrow keys move,
  Enter picks, Escape closes then clears. A status announces the count ("3
  suggestions"). iOS adds a Cancel button while focused or filled; Android a
  pill; web outlined. Deviation from 04: "suggestions slot" is a data prop so
  the combobox semantics stay in one place.
- **Select**: the platform `<select>` by default (iOS picker, Android dropdown,
  web listbox, native accessibility). `searchable` is a combobox with the same
  keys as SearchField and a "No matches" state. `placeholder` defaults to
  "Choose".
- **DateTimePicker**: `mode` date, time or datetime; `value`, `min`, `max` are
  `Temporal.PlainDate`, `PlainTime` or `ZonedDateTime`; `timeZone` (datetime
  only) defaults to the game zone, then the device zone, and shows as a chip.
  `onChange` gets a Temporal value. This is the web picker (HTML date, time,
  datetime-local inputs); wall times skipped by a clock change move later
  (`compatible`). Native pickers through the bridge: TODO(NAT-07a).

## CodeInput

One real input (`autocomplete="one-time-code"`, numeric or text keyboard) drawn
as cells; the cells are hidden from assistive technology. Paste of a whole code
works and separators are dropped (`code.ts`). `length`, `charset` (digits,
alnum), `autoSubmit` (call `onComplete` when full, else on Enter), `status`
(idle, error, verifying), `error`. The code is always left to right. Announces
"Digit 3 of 6" (or "Character") as typed and "Code complete". Verifying makes
the input read-only, draws dashed cells and says "Verifying".

## Switch

A checkbox with `role="switch"`; the whole row is the target. On is a bar and
off a ring on the track (not colour alone); Android also puts a check in the
thumb. iOS 51 by 31 with the role accent as the on colour, Android and web 52 by
32 (Material 3). `description` is the control's description.

## Checkbox

`checked`, `indeterminate` (drawn as a dash, cleared by the user's change),
`description`, `inList`. A box with a check everywhere, except iOS inside a list
(`inList`): a bare check mark at the row's end.

## RadioGroup

A fieldset with the label as legend and native radios, so the arrow keys and "n
of m" work. Options are `ChoiceOption` (`value`, `label`, `description`,
`disabled`). iOS: checkmark rows; Android and web: Material radios.

## SegmentedControl

Two to five options, a radio group named by `label` (not drawn), `size` md or sm
(both reach 48 px). iOS: a track with a raised pill. Android and web: outlined
segments, the selected one filled; Android adds a check. The selected segment is
bold. Long words wrap inside their segment.

## Slider

A native range input with `aria-valuetext` from `format` (a message, so it
follows locale and units; default is the number). `marks` are ticks. Minus and
plus buttons (named "Decrease {label}", "Increase {label}") are on by default so
dragging is never the only way (WCAG 2.5.7). iOS thin track and round thumb;
Android a thick track with a bar thumb (M3 Expressive); web in between. The
value indicator bubble of M3 Expressive is not drawn; the value is shown above.

## Stepper

`value`, `min`, `max`, `step`, `format`. The value is a `spinbutton` (arrow
keys, Page up and down by ten steps, Home, End) between two named buttons. Order
is always minus, value, plus.

## DurationInput

`Temporal.Duration` value, `fields` (h, m, s), `min` and `max` durations. One
number field per unit, each a spinbutton named with the locale's unit ("hours"),
a short suffix beside it. Only the first field is unbounded. Values outside the
bounds move to the nearest bound. Shown left to right.

## ChecklistItem

`label`, `status` (unchecked, checked, pass, fail, unknown), `computed`
(`value`, `mapVersion`), `evidence` (snippet), `needsEvidence`, `action`,
`required`, `disabled`, `onToggle`. The status is always written ("Passed",
"Failed", "Can't check"), never only an icon or colour. `computed` gives a solid
edge and "Computed · map v12". With `onToggle` an unchecked or checked line is a
checkbox.

## Motion

State changes use the duration tokens (instant with reduced motion). No other
animation.

## Message keys

`common.action.clear`, `common.field.required`, `common.field.counter`,
`a11y.field.limitReached`, `a11y.search.results`, `common.select.choose`,
`common.select.noMatches`, `common.state.verifying`, `a11y.codeInput.digit`,
`a11y.codeInput.character`, `a11y.codeInput.complete`, `a11y.stepper.increase`,
`a11y.stepper.decrease`, `common.action.cancel`, `common.checklist.unchecked`,
`checked`, `pass`, `fail`, `unknown`, `needsEvidence`, `computed`. All are
drafts. Reachable through `controlRef()` in `context/control-messages.ts`.

## Not built

`PhoneInput` is "Later (v2+)" in 04 §5.2 and is not part of v1.

## Remaining for `stable` (04 §6.7)

Needs a person or a device:

- VoiceOver and TalkBack passes with written transcripts for every component
  above. Especially: SearchField and searchable Select (activedescendant
  announcements), CodeInput (one-time-code autofill from Mail and SMS; the
  position announcements), Slider and Stepper (adjustable actions), Switch.
- On-device checks: iOS and Android keyboards (`inputmode`, `enterkeyhint`),
  autofill, native `select` and date pickers in the webview, the bridge pickers
  for DateTimePicker (not built).
- 310% font scale accessibility layout verified by eye (Slider and Stepper rows,
  CodeInput cells, SegmentedControl with long words).
- Greyscale and CVD review.
- Design review sign-off and do/don't docs; copy review of the messages above.
- Performance on a mid-range Android device.
- Known gaps to decide in review: no value bubble on the Slider; the glyphs are
  drawn in `ControlGlyph` until the icon pipeline has chrome icons.
