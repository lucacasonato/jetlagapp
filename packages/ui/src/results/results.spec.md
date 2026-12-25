# Scoring and results: ScoreBoard, ScoreBreakdown, RunSummary, RunTimeline, RunEndCard, CountUp

04 §5.6, §5.9.11. Status: `beta`. Message keys: `game.score.*`,
`game.runSummary.*`, `game.scoreBoard.*`, `game.timeline.*`,
`game.celebration.*` (all `draft`, in `messages/en/results.json`). They are
views: the numbers come from `@jetlag/rules` (`computeRunScore`, `rankTeams`,
`gameVisibility`) and are never recomputed here.

## ScoreBreakdown

`score`, `previous`, `hand`, `awards`, `pauses`, `viewer`, `revealed`,
`showAll`, `celebrate`.

- A table with a hidden caption and header cells. Its rows are the terms of
  `SCORE_TERMS` from the rules, in that order: hiding time (H), Seventh Seal
  (S), base time (B), time bonus cards, percentage cards, Duplicate copies, Tiny
  Home (a factor), hand bonus, awards (A), total. The list is not written down
  in the UI. A change to the formula's terms in the rules reaches the table, and
  a test compares the two.
- Terms that are zero are left out (`showAll` keeps them). The base is left out
  when there is no Seventh Seal.
- Lines under a term: the pauses that were not counted (with reason and length),
  each Seventh Seal with its cast time, each card and what it is worth, the
  Duplicate and the card it copies (or "no time bonus to copy"), the Tiny Home
  casts, each award (time trap, curse penalty, or a label the caller gives).
  Only `awarded` awards are shown.
- Percentage cards show their share of the base time. Values are cut to whole
  seconds like the total, so a row can differ from the sum by a second.
- Digits are tabular and `aria-hidden`; a visually hidden long form ("2 hours,
  10 minutes") is read instead. The Tiny Home factor reads "times 1.5".
- Privacy: the hider's side sees every term. Anyone else sees only the public
  part (H, S, B, A) until `revealed`; the hand becomes one row, "Hidden until
  the reveal", the total reads "So far" and is H + S + A. The hand terms are
  removed in `visibleScore` before any rendering, whatever the caller passed.
- Correction (RULES-13): with `previous`, every term that changed shows "Was
  ..." under its value, a left bar and a warning background. A term that fell to
  zero stays as a row. The words carry the change; colour only backs them.
- `celebrate`: rows cut in one by one (`motion.cut`, no fade, at most 1.2 s for
  all of them), then the total counts up (`motion.countUp`, 600 to 900 ms, ease
  out). `onCelebrated` fires when the total is final.

## RunSummary

`ending` (`found`, `sniped`, `hardOut`, `didNotHide`), `runIndex`, `runCount`,
`team`, `score`, `previous`, `hand`, `awards`, `pauses`, `questionsAsked`,
`cursesCast`, `finalized`, `viewer`, `revealed`, `celebrate`, `spot`,
`onCelebrated`.

- The title card, a note for the endings that need one (the Sniper photo stopped
  the clock, scored as found at the hard-out, did not hide scores nothing), a
  "Corrected" banner with the old and new total when `previous` is set, the
  breakdown, the counts, and the `spot` snippet for the MiniMap with the hiding
  zone and spot (D6c). The spot is drawn only for the hider or after the reveal.
- `finalized` adds "Final" or "Open to dispute" (the `PT5M` window, 01 §7.2).
- The region is named by one sentence: ending, run, team, total ("so far" when
  partial). `data-celebration` is `off`, `playing` or `done`.

## RunEndCard, CountUp

- `RunEndCard`: navy badge, amber band with the ending word, tilted by
  `angle.banner`, slams in with `motion.banner.slam` (scale 1.25 to 1, one frame
  of overshoot). No confetti. Reduced motion: no slam.
- `CountUp`: `value`, `play`, `delayMs`, `role`. Holds zero until `play`.
  Reduced motion: the final value at once. Screen readers get the final value in
  words and never the numbers in between.
- Reduced motion is read from the theme context (`motion`) or the system
  setting, and in CSS from `data-motion`.

## ScoreBoard

`standings` (from `rankTeams` / `standingsOf`), `teams`, `gameEnded`,
`inProgress`, `viewer`, `precision`.

- One row per team in the rules' order: rank, team, best run, "n played, m
  left". Teams with equal best and second run share a rank and say "Tied". A
  team that ranks apart only by its second run says so ("Tied on best run,
  second run 2:00:00"). Minutes, and seconds when the top two are less than a
  minute apart or any scored team is tied (01 §7.3).
- At the end of the game the winner has a trophy and "Winner", or "Shared win"
  for several. Not before.
- The run in progress is dashed, "In progress", with H + S + public awards so
  far. The hand bonus reaches the row only for the hider.

## RunTimeline

`events` (`ProjectedEvent[]` as the client holds them), `startedAt`, `viewer`,
`revealed`.

- Entries: hiding period, seeking start, hiding station (after the reveal), end
  game, questions with their category, answers, vetoes, randomizes, curses, Move
  windows, pauses, time traps, found claim, found, sniped, hard-out, aborted,
  scored, corrected, revealed. Other event types are left out. A pause or Move
  window is one entry with its length; one that has not ended says "Still
  going".
- Visibility: the rules' projection decides what is sent. The timeline checks
  again against `gameVisibility`: an event in its full form that is not public
  (or `seeker_side` for a seeker) is dropped for a seeker or spectator. What the
  reveal made public shows with "Made public at the reveal" and a dashed disc. A
  score in its redacted form is left out.
- Each entry has an icon, a name, the time in the game's zone and the time into
  the run (digits hidden, words read).

## What remains for `stable`

All of 04 §6.7: 310% font scale, screen reader passes, greyscale and CVD review,
device checks, the 8 ms render budget, design sign-off, `reviewed` copy, privacy
review. Specific:

- Visual baselines (none committed by this task).
- Card thumbnails in the hand lines, with `HiderCard` (P5). The lines show the
  name and value only.
- `spot` takes a `MiniMap` once the map components exist (SCR-07b wires it).
- The timeline stories use hand-made events for questions, curses and Move
  windows. Replace them with the question and curse fixture states
  (`TODO(RULES-06, RULES-09)`). Curse and card names need the content loader;
  entries use generic names.
- Award labels (an Egg, a Lemon) come from the caller. The content names of the
  curses are not wired.
- Tiny Home is the only multiplier in the score. Prosperous Home changes the
  hiding zone radius, not the score, so it has no row.
- The sharing image (`ShareResultImage`, P7) is not part of this task.
- Announcements when the score is corrected while the screen is open.
- Celebration timing and the card look follow TC O9 when it is closed.
