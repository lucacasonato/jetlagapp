# Rules articles: review notes (I18N-05)

Draft transcription of the rulebook chapters in `rules/01_quickstart` to
`rules/07_expansion_pack_1`. Every message is `draft` (`_review.json`). The text
is the rulebook's own, including its typos ("recieve", "illistrate", "seperate",
"importanty", "this cast must be cast immediately" and so on). Fix them in
review, not in the extraction.

Not covered: `rules/deck.md` and `rules/expansion_deck.md`. Those are card texts
and belong to I18N-04 and I18N-06.

## Files

- `content/en/rules/<chapter>.json`: the messages, one file per chapter, plus
  `shared.json` (chapter titles, size names, unit words, the map banner).
- `content/rules/articles.json`: not text. The order of blocks in each article,
  the images (by id, path under `rules/images/`), size tags and, for every
  message, where each MF2 argument gets its value. It has no locale, so a
  translation can't drift from it.
- `content/en/rules/_review.json`: status per key. See "For I18N-02" below.
- Keys: `rules.<chapter>.<article>.<heading>.<block>`, for example
  `rules.seeking.radar_questions.list1.i3`. Chapter and article ids are the
  folder and file names without the number.
- Test: `tools/i18n/src/rules_content.test.ts`. It also holds the argument
  resolver and a plain-text renderer
  (`deno run --allow-read tools/i18n/src/rules_content.ts M metric` prints every
  chapter). SCR-03 needs the same resolver in the client.

## How values reach the text

No message has a number with a unit. Durations, distances, hand limit, draw and
keep counts, the question count and the deck ratio are MF2 arguments. Each
argument is bound in `articles.json` to a constant or catalog entry of
`@jetlag/rules` (`HIDING_ZONE_RADIUS`, radar and thermometer params,
`PHOTO_QUESTION_DEADLINE`, card params, category rewards) or, where the catalog
has no value, to the printed pair stored inline. While extracting, every printed
pair was compared with the catalog value it is bound to; they all agree.

## Choices to review

1. **Size pills.** In running text a pill is the argument `{$sizeS}`, `{$sizeM}`
   or `{$sizeL}` (shared messages "Small", "Medium", "Large"). A pill alone in a
   table cell is a `sizePill` cell. If you want a real pill inline, it needs a
   new allowed markup tag (05 §15.2 lists a fixed set).
2. **Size scoping.** Only the sections the rulebook itself scopes ("for medium
   and large sized games, add the following", the tentacle list, table rows)
   carry `sizes`. Opened from a game, the renderer shows only those that include
   the game's size. Other paragraphs still mention all sizes, as printed.
3. **Number words.** "five minutes", "ten minutes", "twenty minutes" became
   durations, so they read "5 minutes", "10 minutes", "20 minutes". Hiding
   periods use `largestUnit=minute` so 60 stays "60 minutes".
4. **Unit style.** `:jl:distance` writes "¼ mi", not "¼ mile". The found
   distance uses `display=long` ("5 feet"). "extends a ¼ mile from the transit
   station" lost its "a" ("extends ¼ mi", "extends 500 m").
5. **Words that depend on the unit system** (miles or kilometers, mph or km/h,
   sq mi or km²) come from shared messages `rules.shared.unit.*` and are passed
   in as arguments, because `:jl:distance` only does lengths. A `:jl:speed` and
   `:jl:area` would be cleaner. The high-speed rail speeds and the
   transit-system map areas are printed pairs bound with `pairedNumber`.
6. **Square sections.** "5' × 5'" and "2 m × 2 m" is one length written twice:
   "5 ft × 5 ft" and "2 m × 2 m".
7. **Plural of "card".** The photo reward ("draw 1 card and keep 1") has a
   `one`/other variant. The other rewards are always plural.
8. **Hand size.** "7 cards (or 8 …)" is the hand limit plus 1 and plus 2.
9. **Links.** Rule links are `{#link to=|rules:<chapter>/<article>|}`; the
   source link `02_game_size.md` pointed at a file that doesn't exist and now
   goes to `choosing_a_game_size`. External links keep their URL. The banner
   link `app:map-rules` is a placeholder for the game's map rules screen.
10. **Lyrics.** One message per verse with line breaks (`\n`). The renderer must
    keep them.
11. **Chapter titles.** "Quickstart" and "Expansion Pack 1" have no title in the
    source; they come from the folder names. The others use the title of the
    chapter's overview.
12. **Access** (`access` on each chapter): Quickstart is `open`, the expansion
    is `expansion`, the rest `base`. This is the proposal in 03 §1.1, not a
    decision.

## Where the rulebook and the app disagree

- **Mapping apps.** V2-1 says the player map decides, not Google Maps. The
  rulebook says the opposite in `seeking/a_note_about_mapping_apps` (Google
  Maps, "5 or more Google Reviews", "use the same maps app"), and the question
  articles, hiding spots, setting map borders and the expansion curses mention
  "your mapping app", Google Maps or Google Flights. All of it is kept as
  printed, and each of those articles starts with a `banner` block
  (`rules.shared.banner.map_is_referee`, 03 §2.4 R2). The banner text is
  placeholder copy. Open: keep `a_note_about_mapping_apps` at all, and how much
  of the rest to reword.
- **Unit-free examples.** "a mile from the park icon", "a mile away", "several
  miles", "miles and miles away", "many many miles" are examples and stay
  literal, so a metric room reads miles there. Keys:
  `seeking.matching_questions.park.p2`, `seeking.measuring_questions.park.p1`,
  `seeking.photo_questions.tallest_structure_in_your_current_sightline.p1`,
  `…tallest_building_visible_from_transit_station.p1`,
  `…tallest_mountain_visible_from_transit_station.p1`.
- **Diagram captions.** The alt texts of the radar, thermometer and tentacle
  diagrams say "100 miles", "10 miles" and "15 miles", like the pictures.
- **Metric values not printed.** The found distance prints only "5 feet", so a
  metric room shows the catalog placeholder, "1.5 meters" (RULES-01, Q-CAT-1).
  The photo question "½ Mile of Streets Traced" has no metric value in the
  catalog; the heading shows "½ mi" in metric rooms
  (`rules.seeking.photo_questions.half_mile_of_streets_traced.title`). The test
  pins this as the only such case.
- **Numbers left as text.** Game lengths in the size table ("4–8 hours", "about
  1 day", "2 to 4 days"), "100% accurate", the lyrics, and all counts without a
  unit ("five steps", "six categories", "two dice", "five turns", "multiplied by
  5", "100,000 passengers"). The worked example in `asking_questions` (draw 3,
  keep 1, then 6 and 2) is not bound to a category. Card names inside text
  ("Discard 1, draw 2") are literal.
- **Out of scope for v1.** The experimental chapter includes "two teams of
  seekers" (D3). It is transcribed; hide it in the UI if it stays out of v1.
- **Duplicates with card content.** `hiding/curses` and
  `expansion_pack_1/curses` are the per-card clarifications that 01 §0.6 puts
  under `card.<id>.clarification`. I18N-04 and I18N-06 should reuse these texts
  or point to them, so there is one copy to review.
- **Rulebook values that differ from the catalog.** None found. Printed pairs
  matched `@jetlag/rules` everywhere they are bound (including radar 50 mi = 80
  km against thermometer 50 mi = 75 km).

## For I18N-02

- `_review.json` here holds `{ "status": "draft" }` per key, with no hash. 05
  §15.2 puts review data in `content/en/_review.json` with a hash of the parsed
  message. The file is per directory to avoid a clash with I18N-04; merge it
  when the tooling exists.
- Shared messages are used as arguments of other messages (`kind: "message"`
  bindings). The linter needs to follow them or it will report
  `rules.shared.unit.*` and `rules.shared.size.*` as unused.
- `.match $units imperial {{…}} * {{…}}` types the argument as the literal
  `"imperial"` in the compiled output, so a typed caller can't pass `"metric"`.
  The compiler could widen a selector that has a `*` variant.
- Used markup: `{#b}`, `{#i}` and `{#link to=…}` only.
