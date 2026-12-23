# Review notes for `content/en/` (I18N-04)

Every message in this folder is a draft. The text was transcribed from
`rules/03_seeking/*`, `rules/04_hiding/07_curses.md` and `rules/deck.md`. Check
each message against the physical game. This file lists where the transcription
had no value to copy, where wording was chosen, and what the catalog does not
hold yet.

Review status: there is no `_review.json` yet. Under 05 §15.2 a message with no
review entry is `draft`, so all of them are. I18N-02 owns that file.

## What the files hold

| File              | Keys                                                                                                            |
| ----------------- | --------------------------------------------------------------------------------------------------------------- |
| `questions.json`  | `question.category.<category>.{name,template,answer.<kind>}`, `question.<id>.{subject,clarification}`           |
| `cards.json`      | `card.<id>.{name,text,cost,clarification,removalAdvice.<advice>}` for the 100 base cards                        |
| `conditions.json` | `condition.<id>.label` for the cost conditions of base curses                                                   |
| `effects.json`    | `effect.<ruleId>`, `effect.watch.<failure>`, `effect.constraint.<id>`, `clear.<id>.requirement` for base curses |

Conventions:

- Sizes and units are arguments (`{$distance :jl:distance}`,
  `{$award :jl:duration style=long}`), filled from the catalog. The printed
  `[S1, M5, L30]mi [S2, M10, L50]km` is one argument.
- Paragraph breaks inside a message are a blank line (`\n\n`).
- Emphasis the rulebook prints in italics or bold is `{#i}…{/i}` and
  `{#b}…{/b}`.
- `.subject` is the rulebook's heading in lower case, because it is used inside
  the category sentence. The printed headings are in title case.
- `.cost` is the printed casting cost without the "Casting Cost:" label.
- `.clarification` on a card is the matching section of
  `04_hiding/07_curses.md`.

CI: `tools/i18n/src/content.test.ts` runs `checkContent` (`content.ts`). It
fails when a catalog ID has no key, when a key has no catalog ID, when a message
uses a variable the catalog entry does not have (or the wrong kind of value),
when a catalog argument is used by no message, and when a message has a literal
number followed by a unit (except the list in "Numbers the catalog does not
hold").

## Q-CAT items

- **Q-CAT-1, metric ½ mile of streets traced.** `rules/` prints "½ Mile of
  Streets Traced" with no metric value. The catalog has `metric: null`, and the
  subject uses `{$measure :jl:distance}`, so a metric room cannot render it
  until the value is known. Printed form is "½ Mile"; the message renders "½
  mi".
- **Q-CAT-1, 2 liters (Water Weight).** Printed in liters only. The message uses
  `{$liters :integer} liters`, so imperial rooms also see liters. Is there a
  printed imperial value?
- **Q-CAT-1, found distance.** The rulebook says "within 5 feet" and prints no
  metric value (`FOUND_DISTANCE` uses a 1.5 m placeholder). That text belongs to
  `rules.found_definition` (I18N-05), so it is not in these files.
- **Q-CAT-3, curse counts.** `deck.md` prints a count for every card except
  curses. The catalog has one copy of each (24 curses, 100 cards). Check the
  physical deck. The investigation book was not available, so differences
  between the book and the rulebook were not checked.
- **Q-CAT-2, Q-CAT-4** (expansion time bonus M36, Seventh Seal cost) are
  expansion items for I18N-06.

Every catalog value that `deck.md` and `rules/03_seeking` print was compared
with the catalog: time bonus table, powerup counts, all curse durations,
distances and awards, radar and thermometer values (including 50 mi / 80 km and
50 mi / 75 km), photo deadlines, tentacle distances, size availability and the
80 question count. No differences found.

## Values `rules/` does not have

- Answer labels. `rules/` bolds "yes", "no", "closer", "further", "hotter",
  "colder" and says "I cannot answer the question" and "not within reach". There
  is no printed label for `null` ("Null" chosen, the rules call it a null
  answer), for a photo answer ("Photo"), or for a tentacle place ("Name of the
  location", from "answer with the name of one of the locations").
- Category names are the section titles without "Questions".
- `card.curse_water_weight.removalAdvice.no_water`: not printed. Written like
  the bridge advice: "If there are no bodies of water on the game map, this
  curse should be removed from the deck."
- `card.curse_u_turn.removalAdvice.car_mode`: not printed. Based on
  `06_experimental_game_designs/02` ("Curses that prevent the seekers from
  taking transportation … include cars"). Wording chosen.
- `question.radar.choose.subject` is "Choose", from the printed list item.

## Text I wrote (derived from printed text, not copied)

- All `clear.<id>.requirement` texts. The card prints one paragraph in the
  hider's voice ("you"). The requirement is the seekers' part, rewritten in the
  third person, using the card's own words where possible.
- `condition.seekers_not_on_transit.label`: the card says "They cannot currently
  be on transit." inside its text, not as a cost. Changed "They" to "The
  seekers".
- `effect.watch.*`: the card says what earns the bonus inside one sentence. Each
  watch text is that trigger on its own.
- `effect.<ruleId>` and `effect.constraint.*` copy the restriction sentences
  from the card text, with the arguments.
- Removal advice: the printed removal sentence is in `07_curses.md` inside the
  clarification (Bridge Troll, Unguided Tourist, Impressionable Consumer, Egg
  Partner). I moved it to `removalAdvice.*` and left it out of the
  clarification, so the in-game clarification does not tell players to remove
  the card.
- Conditions: `condition.<id>.label` repeats the card's `.cost` text. `.failed`
  and `.assertedFlag` (01 §0.6) are app copy, not printed text. They are not
  written here and the check does not require them.

## Wording changed because a value is now an argument

A printed "[S10, M20, L30] minute bonus" cannot become "a 10 minutes bonus".

- Endless Tumble, Water Weight: "a bonus of {award}" (printed "a … minute
  bonus").
- Move: "a period of {window}" (printed "a … minute period").
- Hidden Hangman: "must wait {finalWait} more" (printed "wait 10 more minutes").
- U-Turn: "the next {window}" renders as minutes. Printed "[S0.5, M0.5, L1]
  hours", the catalog stores 30/30/60 minutes.
- Jammed Door: "the next {duration}" renders "30 minutes", "1 hour", "3 hours".
  Printed "[S0.5, M1, L3] hours".
- Hidden Hangman: "After {losses} losses" is printed that way, so a small game
  reads "After 1 losses".
- `{$distance :jl:distance}` shows one unit system. The card shows both ("500ft
  (150m)"). Place of Worship and Train Platform print "5' × 5'"; the message
  renders "5 ft × 5 ft".

## Text that conflicts with V2-1 (referee map, no mapping app)

Transcribed as printed. 01 §4.3 says the app replaces these rules, so each needs
a rewrite or a cut.

- "by your mapping app" / "the map icon" / "on your maps app": all matching and
  measuring clarifications for places, the tentacle clarifications for places,
  `matching.station_name_length`, `measuring.body_of_water`.
- Google Flights: `matching.commercial_airport`, `measuring.commercial_airport`.
- "These will be drawn as colored lines in Google Maps": `tentacle.metro_lines`.
- "screenshot all the stations": `matching.transit_line`.
- "Streets must appear on mapping app" and similar in
  `photo.trace_nearest_street`, `photo.half_mile_streets`.
- Sea level: "find this using your phone's compass" (`measuring.sea_level`). The
  app uses the referee map's elevation.
- Park clarifications talk about the map icon and large parks.
- Coastline: "You can see this illustrated below:" points to an image
  (`rules/images/seeking_measuring_questions_3.png`) that these files do not
  hold.
- Unguided Tourist keeps Google Street View (Q-RULE-29: card content, not the
  referee map).

## Numbers the catalog does not hold

V2-6: numbers and units are arguments. These messages still have a literal
number and unit, because the catalog has no value to point at. They are listed
in `KNOWN_LITERAL_UNITS` in `tools/i18n/src/content.ts`. A new literal fails CI.
They need a catalog value in the Rules lane (a `params` entry or a `measures`
entry), then the message can use it.

- `card.curse_cairn.text`: "stand for at least 5 seconds" (also "five seconds"
  spelled out in the same card text).
- `card.curse_ransom_note.clarification`: the thermometer example "Went 5 mi (10
  km)". Printed as a paired value.
- `question.measuring.coastline.clarification`: "never less than 1 mi (1.6 km)
  across". Printed as a paired value.
- `question.measuring.high_speed_line.clarification`: 155 mph (250 km/h) and 124
  mph (200 km/h). `PairedLength` cannot hold a speed.
- `question.photo.tallest_mountain_from_station.clarification`,
  `question.photo.biggest_water_in_zone.clarification`: "Max 3x zoom".

Literal numbers with no unit, kept as printed, some of which repeat catalog
values and could drift from them:

- Overflowing Chalice clarification: "draw 4, keep 1 …" for each category
  (repeats `CATEGORIES.chaliceReward`).
- Card names "Draw 1, Expand 1", "Discard 2, Draw 3", "Discard 1, Draw 2", and
  "Discard 2 cards." in the Hangman and Urban Explorer costs (repeat the catalog
  card counts).
- Hangman "5 letter word" and "7 wrong letter guesses", "five-letter word" in
  the clarification; Jammed Door "2 dice" and "7 or higher"; Endless Tumble "5
  or a 6"; Right Turn "full 180"; Ransom Note "at least 5 words"; Measuring sea
  level "100% accurate"; photo subjects "2 buildings", "5 buildings"; Half Mile
  of Streets "5 turns".

## Typos and oddities kept as printed

- Hangman: "seekers must be the hider in game of hangman" (probably "beat the
  hider in a game"), "can not challenge".
- Unguided Tourist: "They must send a picture the hiders for verification"
  (missing "to"; "hiders").
- Move: "send the hiders the location of your transit station" (seekers?).
- Egg Partner: "This course cannot be played".
- Mediocre Travel Agent: "awarded and extra".
- Water Weight: "after acquisition,the hider", "distributed between seeker".
- Urban Explorer: "cannot ask question when".
- Distant Cuisine: "equal or great distance away"; clarification "must explicit
  reference".
- Cairn: "any rock other then the base rock"; clarification "this cast must be
  cast immediately".
- Luxury Car clarification: "factoring it its year of production".
- Jammed Door clarification: "seperate"; Gambler's Feet: "on purpose. except
  in".
- Lemon Phylactery clarification: "seekers's".
- Matching street or path: "aquires"; matching park: "encourge".
- Card names are mixed case in `deck.md` ("Curse of The Zoologist", "Curse Of
  The Unguided Tourist"). I used "Curse of the X". `deck.md` has "Curse Of Water
  Weight" and "Curse Of Spotty Memory"; `07_curses.md` has "the Water Weight"
  and "the Spotty Memory". I followed `deck.md` (no "the").

## Not in these files

- Chapter text for each question category (format sentence, "null answers
  count", the reward line, diagrams) and the hiding chapters: rules articles,
  I18N-05. The rewards come from the catalog.
- The long powerup descriptions in `04_hiding/06_powerups.md` (for example the
  Randomize "10 mi radar becomes a 50 mi radar" example). The catalog has
  `hasClarification: false` for powerups, so the card text is only `deck.md`.
- Per-question `definitionRef` and map category definitions (02 owns them).
- `rules.json` and `game.json`.
- Expansion cards (I18N-06). When they are added, pass them in the catalog given
  to `checkContent`, or their keys fail as "no catalog ID".

## Decisions for the engineer

- `effect.constraint.<constraintId>` is a new key family. 01 §0.6 does not say
  where the text of `next_question_constraint` goes.
- `.subject` is required only for categories whose template uses it, plus
  `radar.choose`. `.clarification` is optional on questions and required on
  cards with `hasClarification`.
- A photo question may have one `measures` entry (`$measure`). More than one
  needs a naming rule.
- The question template takes `$subject` and, for radar, thermometer and
  tentacle, `$distance` from the question's `param`. Matching "my ____" repeats
  the subject without "nearest", as printed, so it reads oddly for Transit Line,
  Station Name's Length, Street or Path, the administrative divisions and
  Landmass.
- Photo templates ("Send me a photo of ____") take the heading without an
  article, so "tree" and "you" read "Send me a photo of tree".
