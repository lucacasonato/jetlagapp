# Questions and computed answers

04 §5.6, §5.9.3, §5.9.4, §5.9.10, §5.9.13 and the §5.4 map-rule components.
Status: `beta`. Message keys: `ask.*` (all `draft`, in
`messages/en/question.json`). Question and category texts are the content keys
`question.*` in `content/en/questions.json`.

Components: `QuestionCategoryIcon`, `QuestionCategoryTile`, `QuestionCatalog`,
`QuestionComposer`, `QuestionCard`, `QuestionHistory`, `AnswerControls`,
`ComputedAnswerPanel`, `AnswerProvenance`, `StaleLocationFlag`,
`TricksterOverride`, `AnswerSummary`, `ActiveStrip`, `MapRulesView`,
`CategoryDefinitionCard`, `CategoryFeatureList`. Props and view types are in
`questions.ts`; message keys and the question sentence are in `keys.ts`.

## Views per viewer

A seeker's view (`SeekerQuestion`) and a hider's view (`HiderQuestion`) are
different types. Only the hider's has `private`: the Trickster mark, the reward,
the fix behind the answer and why it was asserted. The public provenance
(`PublicProvenanceView`) has `computed`, `asserted` and `human`, and nothing
else: a Trickster override is `computed` (or `human`), as in the rules.
`ComputedAnswerPanel`, `AnswerControls` and `TricksterOverride` are hider
components and take the proposal, the fix and the borderline flag, which a
seeker's view cannot hold. `questions.test.ts` checks that at type level.
`storydata.ts` (`fromGame`) shows the mapping from a folded `QuestionRecord`:
the seeker's mapping reads public fields only.

## QuestionCard

`state` is one of `catalog`, `draft`, `queued`, `pending`, `answerQueued`,
`answered`, `vetoed`, `randomized`, `overdue`, `cannotAnswer`, `notWithinReach`,
`null`, `blocked`, `autoVetoed`. `audit` (`corrected`, `disputed`) marks an
answered card. Variants `full`, `compact` (a pressable row with a TimerChip) and
`mini`.

- One accessible summary names the card ("Radar question from Ben, 9:00 AM. Are
  you within 500 m of me? Answered: Yes. Computed from map version 12."). The
  drawn text is hidden from assistive technology; the countdown, the delivery
  slot and the actions stay available. A pressable row's name starts with the
  text it shows, then the summary.
- A queued question has no countdown (the deadline starts at server receipt).
  `answerQueued` shows the urgent frame, the countdown with the "not delivered"
  mark and "Retry now".
- Every answer in a Trickster window shows the marker "Trickster active, may be
  false" in place of the computed or human badge; the asserted flag stays. The
  hider's own card adds "Trickster used" on the override.
- The delivery status, the explanation diagram and the embedded answer controls
  are snippet slots.

## AnswerControls and ComputedAnswerPanel

`mode`: `computed`, `asserted` (stale or missing location: refresh first, assert
as the other way out, flagged to seekers) and `trickster` (override open). A
photo question ignores the mode. A null answer is a map fact and has no
override. `status`: `computing`, `ready`, `submitting`, `submitted`, `error`,
`queued` (with `delivery` and a countdown with `deliveryPending`).

## Fixtures

`QUESTION_STATES` in `@jetlag/fixtures` (`questionPending`, `questionAnswered`,
`questionAsserted`, `questionOverdue`) play a radar question through the real
question machine with a small straight-line `GeoPort` (`question-geo.ts`). The
stories also use hand-built views for the states the machine cannot reach
without cards (veto, randomize, curses).

## What remains for `stable`

All: 310% font scale, screen reader passes, greyscale and CVD review, device
checks, design sign-off, `reviewed` copy for the `ask.*` messages. Specific:

- `AnswerExplanationVisual` is DS-10b. The panel and the card take it as a
  snippet; the stories use a stub.
- `DeliveryStatus` and `PhotoCapture` are DS-07 and DS-04c-later; the stories
  use a stub banner and a placeholder.
- `QuestionCatalog` has no `book` layout (the printed-book look), only tiles and
  cards.
- The custom radar distance uses a stepper in one unit; a unit-aware input waits
  for the composer screen (SCR-10).
- A haptic on the Trickster confirmation. The app plays a success when an answer
  is delivered.
- Category colours and glyphs are the provisional ones (TC O8).
- Native look review of the tile, band and stamp shapes in `ios` and `android`.
- `ActiveStrip` shows curses from a generic item; the curse card wiring comes
  with DS-09.
