# Annotation components: AnnotationLayer, AnnotationToolbar, AnnotationEditor, AnnotationList

04 §5.7; 02 §4.6, §3.1; 03 §2.7 (DS-24). Status: `beta`. Message keys:
`maps.annotation.*`, `maps.layer.annotations`, `maps.layer.group.notes` (all
`draft`, in `messages/en/maps.json`; the tool, hint, mark, purpose, editor title
and list patterns are in `_dynamic.json`). Tokens: `map.annotation.*` (new).
Icons: `map.draw`, `map.area`, `map.label`, `map.station`, `map.measure`,
`ui.undo` (new); the pin tool uses `ui.locationPin`.

The components take props and report through callbacks. They make no API calls;
the screen (SCR-08) owns the store, the outbox and the undo history.

## Data

The shapes are the annotation contract's (`@jetlag/api` `annotation-shape.ts`,
SRV-22) with map positions (`[lon, lat]`) instead of `{lat, lon}`:
`AnnotationShape` in `@jetlag/map`. The screen converts. `AnnotationInput` is
`{ id, shape, pending? }`; `pending` is an annotation made on this device and
not confirmed yet (02 §7.4). Limits are the contract's (2,000 line points, 1,000
ring points, 500-character notes, 200-character labels). Annotations are
seekers' data; a hider's screen never has any to pass (D6).

## AnnotationLayer

A child of `MapView`. It draws on the view's surface (through the map view
context) and draws nothing in the page but the keyboard cross.

Props: `annotations`, `selected`, `hovered` (bindable), `tool`, `draft`
(bindable), `onSelect`, `onPlace`.

Look (layers `overlay-ann-*` above the questions, below the players; the
`annotations` toggle, group "Notes", is offered with
`LayerAvailability.annotations`):

- A pen in the seekers' own accent (`map.annotation.ink`, the seeker role
  accent), cased in `map.annotation.casing` (white on the light map, near-black
  on the dark one), so a drawing reads as theirs over transit lines in both
  schemes.
- Pin: the place pin's shape filled with ink, the first line of its note beside
  it (cut at 32 characters).
- Freehand line: 3.5 px, round caps and joins.
- Area: `note` ink edge and a 12% ink fill; `focus` a 3 px green edge and a 16%
  fill; `eliminate` the elimination fill crosshatched (both diagonals) with a
  dashed ink edge, so a manual constraint never looks like the engine's single
  hatch.
- Label: the person's words on a plate with an ink border, always drawn.
- Station mark: a badge at the station's upper right, with a glyph per mark
  (check, cross, question mark, camera, camera struck through), so the mark
  reads without colour and the station's own state stays visible.
- Selected: an amber glow (`map.annotation.selected`, apart from the ink in both
  schemes), the label plate edged in it, and drawn on top. Hovered: a fainter
  glow and a pointer cursor. Pending: faded to 55%.
- The draft is in the same amber and never toggled off: the freehand stroke, an
  area's preview and corners (the first one larger once a tap on it can close
  the area), a measurement's points and its total on a chip.

Gestures:

- No tool: a tap on an annotation selects it; a tap elsewhere clears the
  selection and goes on to the screen's `onTap`.
- `pin`, `label`: a tap reports `{ kind, point }`.
- `station`: a tap on a station reports `{ kind: "station", stationId }`.
- `line`: the map's one-finger drag is off; a drag draws. The stroke is
  simplified with Douglas-Peucker at 1.5 px on screen (harder until it fits
  2,000 points) and reported. A tap is not a line. A second finger drops the
  stroke and pinches.
- `area`: taps add corners to the draft (up to 1,000); a tap within 22 px of the
  first corner, once there are three, reports the ring.
- `measure`: taps add points; the total is drawn in the room's units. Nothing is
  reported or stored.
- With any tool, double-tap zoom is off, so quick taps stay points.
- Keyboard: with a tool and the map focused, a cross marks the middle of the map
  and Enter or Space taps there (station marks included). Freehand lines need a
  pointer; the list covers reading and changing them.

## AnnotationToolbar

Props: `tool`, `canUndo`, `measured` (metres), `selection` (the selected
annotation's name), `layout` (`auto`, `bar`, `rail`), `onTool`, `onUndo`,
`onDone`, `onEdit`, `onDelete`, `onDeselect`.

- Six toggle buttons with a name under the icon: Pin, Line, Area, Label, Mark,
  Measure. Pressing the pressed one turns it off.
- Narrow map (under 640 px): a bar at the bottom inside the safe area, where the
  thumb is. Above the tools a row says what the tool wants (a polite live
  region; the measured distance for Measure) with Undo and Done; with a
  selection and no tool, it names it with Edit, Delete and Close. The bar tells
  the map view how much it covers (`setBottomInset` of the map view context);
  the view sets `--map-overlay-bottom` (pixels, unitless) and `MapControls`
  (Android), `MapLegend` and `MapAttribution` add it to their bottom insets, so
  nothing hides under it. While the row above the tools is open the bar is
  "crowded" and the credit folds into its Credits button.
- The pressed tool has the seekers' container tint, its label colour and an
  accent edge.
- Wide map: a rail at the top start, across from `MapControls` at the top end,
  with the same row beside it.
- Shortcuts while the focus is in the map: P, L, A, T, S, M pick a tool
  (`aria-keyshortcuts`), Escape is Done (or closes the selection), Ctrl or Cmd
  with Z is Undo.
- Undo and Done are the screen's: `undoDraft` drops the draft's last point (a
  freehand stroke goes whole), else the screen undoes its last change.
  `closeDraft` turns an area draft of three or more corners into its placement;
  `measuredM` is the measure total.

## AnnotationEditor

A modal sheet. Props: `open` (bindable), `shape`, `existing`, `stationName`,
`onSave`, `onDelete`, `onCancel`.

Pin and line: a note. Label: its text, required ("Write what the label says." on
Save without it). Area: what it means (note, rule out, focus, each with a line
of help) and a note. Station: the station's name, the five marks and a note.
Notes are trimmed and an empty one is stored as none. One inset for the whole
sheet (the iOS picker rows drop their inset-group padding). On phones one
full-width Save at the bottom and, for an existing annotation, Delete under it;
the sheet's close button (or Escape) is Cancel, as iOS and Material sheets do.
On the web Save sits at the end and Delete at the start.

## AnnotationList

The text alternative. Props: `annotations`, `selected`, `stationName`,
`onSelect`, `onEdit`, `onDelete`. One row per annotation named by a sentence
("Pin: meet at the fountain", "Larvotto, cleared", "Line, 450 m long"), with
"Selected" or "Not synced yet" under it. A press selects (again clears) and the
screen moves the map to it (`annotationCamera`); Edit and Delete are the row's
actions (menu button, and swipe on touch looks). `describeAnnotation` gives the
same sentence for the toolbar's selection row.

## MapView additions

`data-settled` is true once MapLibre is idle with everything given drawn (tiles,
the game's data, symbol placement) and false while new data or a new style is on
its way; `data-tiles` only covers the tiles. Tests and pictures of a map wait
for it. The loading spinner sits at the top centre, clear of the controls and of
anything at the bottom.

## Stories and tests

Stories: `Map/AnnotationLayer` (AllKinds, Selected, Hovered, DrawingArea,
Measuring, Empty), `Map/AnnotationToolbar` (Default, ToolOn, Measuring,
Selection, each as bar and rail), `Map/AnnotationEditor` (Pin, Label,
StationMark, Area), `Map/AnnotationList` (Default, Empty).

Tests: `packages/map/src/annotations.test.ts` (GL data, draft, simplification,
images, toggle, the notes group); `apps/gallery/e2e/map-annotations.*` (drawing
every kind on one real map, keyboard placement, hover, undo, the phone bar in
dark, axe; and the toolbar, editor and list with MapLibre held back). The
real-GL tests skip on Firefox. They have the `chromium-annotations` and
`webkit-annotations` projects and a CI job each.

## In the game (SCR-08)

`apps/web` wires them for seekers only (`lib/controllers/annotations.ts`; the
views are `views/MapAnnotations.svelte`, `StationMarks.svelte` and
`MapNotes.svelte`):

- `MapControls` has an `annotate` control (`onAnnotate`, `annotateOpen`; never
  in a look's defaults, the screen adds it). It opens the toolbar; a tap on a
  note opens it too, so Edit and Delete are there.
- `FeatureDetail` takes `actions`, a snippet drawn under a station's lines. The
  game puts the five station marks there (`StationMarks`).
- Changes are outbox records (`AddAnnotation`, `EditAnnotation`,
  `DeleteAnnotation`, class `Q`) with the record's id as the key, so an
  annotation's id (`ann_<key>`) is known before the server answers. Queued
  changes are merged on top of the server's list and shown `pending`; the list
  is read when the screen opens and after every subscription, and the team
  channel's `anns` frames apply by `rev`. Nothing retries beyond the outbox.
- "Eliminate" areas and station marks (cleared, ruled out and photo mismatch
  rule a station out, photo match leaves only it, suspect rules nothing) are
  manual constraints of the seekers' elimination, one per annotation, each
  switchable in the Game tab's notes list (`MapNotes`: `AnnotationList` and a
  switch per constraint). A switched-off area is drawn as a plain note. The
  switches are kept on the device.
- A hider's, a spectator's and a finished game's controller is off: it asks for
  nothing, holds nothing and drops what an earlier run left.

## What remains for `stable`

- Moving the corners of an area or the point of a pin; editing here is the
  words, the mark and the purpose.
- Legend entries and `MapSummary` sentences for annotations.
- VoiceOver and TalkBack passes, on-device freehand feel and frame rate with a
  thousand annotations, and the CVD review of the mark badges.
- Messages are `draft` until reviewed.
