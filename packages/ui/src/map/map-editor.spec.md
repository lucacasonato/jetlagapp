# Map authoring components: MapEditorShell, MapEditorLayer, BorderEditor, TransitPicker, StationEditor, ValidationList, DraftStatus

04 §5.7; 02 §1.2–1.12; 03 §2.9.10, §4.1 (DS-11). Status: `beta`. Message keys:
`maps.editor.*`, `maps.validation.*`, `maps.build.step.*`,
`maps.build.failure.*` (all `draft`, in `messages/en/maps.json`; the patterns
are in `_dynamic.json`). Tokens: `map.editor.*` (new). Icons: `ui.redo`,
`map.merge`, `map.subtract`, `map.boundary` (new).

The components take props and report through callbacks. They make no API calls:
the editor screens (SCR-04a, SCR-04b) hold the draft, turn changes into
`PatchOp`s (`zDraftEdit` of the maps API), keep the undo history and talk to the
build and publish routes. Types and helpers are in `map-editor.ts`; the map data
and geometry in `@jetlag/map` `editor.ts`.

## Mapping to the 04 §5.7 table

| Table                                         | Here                                                          |
| --------------------------------------------- | ------------------------------------------------------------- |
| `MapEditorShell`                              | `MapEditorShell`                                              |
| `BorderEditor` tools, `BorderLayer` (editing) | `MapEditorLayer` (the map) and `BorderEditor` (the panel)     |
| `StationCurator`                              | `StationEditor` and the stations of `MapEditorLayer`          |
| `TransitSourcePicker`                         | `TransitPicker`                                               |
| `ValidationList`                              | `ValidationList`                                              |
| `PublishDialog`, build progress               | `DraftStatus` (the review step's panel, not a modal: 03 §4.1) |
| `SizeFitIndicator`                            | the area and station-count lines of the border and transit    |

## MapEditorShell

Props: `title` (user text), `steps` (`{ id, label, status, badge }`), `current`,
`saveState` (`saved`, `saving`, `offline`, `conflict`, `readOnly`), `savedAt`,
`canUndo`, `canRedo`, `panelTitle`, `detent` (bindable), `coveredBottom`
(bindable: the pixels of map the phone sheet covers, 0 for the side panel; the
screen pads its camera by it, so a selection is framed above the sheet),
`onStep`, `onUndo`, `onRedo`, `onBack`, `onTakeOver`, `onReload`, and the
snippets `actions` (end of the bar), `canvas` (the map) and `panel`.

- A bar: back, the map's name, where the draft is (icon and words, a status
  region), Undo and Redo, the screen's actions.
- Steps with a status icon and words (fine, warnings, errors) and a badge of
  open review items. A strip under the bar on a narrow editor, a column at the
  start from 72 rem (a container query on the shell). The strip scrolls the
  current step into view and fades a chip cut by an edge.
- The stage is the map with the panel as a persistent `Sheet`: on a phone a
  bottom sheet (peek, medium, large) with the map usable above; from 52 rem of
  stage a side panel at the end that reserves its width (`data-wp-side-panel`),
  so the map, which is in the flow, reflows beside it. It hides to a tab. The
  screen lowers the phone sheet to its header (`peek`) while the author draws or
  places a station, and raises it after.
- Ctrl or Cmd with Z is Undo, with Shift (or Ctrl Y) Redo, outside text fields.
- `readOnly`: a banner with Take over, the map and panel inert, Undo and Redo
  off. `conflict`: a banner with Load again.

## MapEditorLayer

A child of `MapView` that draws through the surface's new `setEditor`
(`editorData`). Props: `parts`, `selectedPart`, `selectedVertex`, `editBorder`,
`tool` (`select`, `draw`, `place`), `drawMode`, `drawing` (bindable), `preview`,
`stations` (`EditorStation[]`), `selectedStation`, `picked`, and `onSelectPart`,
`onSelectVertex`, `onMoveVertex`, `onInsertVertex`, `onRemoveVertex`, `onDrawn`,
`onSelectStation`, `onPlace`.

Look (layers `overlay-ed-*`, above the annotations, below the players, never
toggled):

- The border as it will be (added parts joined, cut-outs taken out, with
  polyclip): a 10% blue fill (`map.editor.fill`) and the game border's 2.5 px
  edge on a casing: the strong line. While the border is edited each part's own
  edge is faint and dashed; a cut-out is hatched like an exclusion with a dashed
  red edge, so a cut-out reads without colour.
- The selected part glows amber (`map.editor.selected`); its corners are discs
  (the selected one filled amber, larger), the middles of its edges small hollow
  discs. Touch looks get finger-sized handles: 24 pt corners, 16 pt midpoints
  and a 44 pt hit area (12 pt, 8 pt and 28 pt with a mouse).
- The part being drawn: amber edge and fill, the first corner larger once a
  press on it closes the part. An imported boundary before it is added: its area
  faint blue and, dashed blue, the outline the border would have with it joined
  in.
- Stations use the game map's station images (excluded hollow, selected the
  selected mark); a ring for a highlighted line (its colour), an issue (red or
  amber) or a pick for a merge (amber). Labels from zoom 13.

Gestures: `select` presses a corner (select), drags it (the map does not pan:
`dragStart` of the surface listener takes the pointer; a finger drags the corner
48 px above itself, so the point is never under it), presses the middle of an
edge (insert), a station (select), inside a part (the smallest one there).
`draw` adds corners and closes on the first; `place` reports the place. Double
tap zoom is off while drawing or placing. The cursor says what a press does.

Keyboard, with the map focused: in `draw` and `place` a cross marks the middle
and Enter or Space presses there. With a part selected, `[` and `]` pick a
corner; with a corner, the arrows move it 4 px (Shift 24 px) instead of panning,
Delete removes it (a part keeps three), `I` inserts one after it, Escape lets
go. Changes are announced in a polite region.

## BorderEditor

Props: `parts`, `selectedPart`, `selectedVertex`, `drawing`
(`{ mode,
corners }`), `recommendedM2`, `query`, `searchState`, `results`
(`BoundaryResult[]`), `previewed`, and `onDraw`, `onUndoCorner`,
`onCancelDrawing`, `onFinishDrawing`, `onSearch`, `onPreview`, `onImport`,
`onSelectPart`, `onSetMode`, `onDeletePart`, `onSelectVertex`, `onInsertVertex`,
`onRemoveVertex`.

Draw an area or cut one out (union and subtract, 02 §1.3); the area live in the
editor's units (km² or sq mi from the game or locale units) against the size's
range; a boundary search with kind and area, Add or Cut out each, hover or focus
previews; the parts (select; a "More" menu to make it a cut-out or an area, or
delete it); the selected part's corners as a list (the non-drag alternative:
select, insert after, remove).

## TransitPicker

Props: `systems`, `modes`, `state` (`loading`, `ready`, `error`),
`stationCount`, `recommended`, `highlighted`, `onMode`, `onSystem`, `onLine`,
`onHighlight`, `onRetry`. Mode chips; per system a mixed checkbox, its source
and an old-feed tag; per line the operator colour and mode (`MapSymbol`), a
checkbox and a Show on map toggle. Lines of a mode that is off stay listed,
greyed, with the reason. The toggle highlights the line's stations on the map,
one line at a time.

## StationEditor

Props: `stations` (`StationView[]`), `selected`, `filter`, `query`, `placing`,
`placed`, `duplicates`, `picked`, `onSelect`, `onRename`, `onInclude` (with an
`ExcludeReason`), `onPick`, `onMerge`, `onStartPlacing`, `onCancelPlacing`,
`onAdd`, `onFilter`, `onQuery`. A searchable, filterable list (the first 200
matches; it is the list alternative to the map), a selected station (rename with
its grapheme length, `nameLength`; in or out with a reason; its issue; merge
picked duplicates into it) and adding one (a press on the map, then name and
modes).

## ValidationList, DraftStatus

`ValidationList`: `entries` (`zValidationEntry`), `acknowledged`, `shown`,
`onShow`, `onFix`, `onAcknowledge`. Grouped errors, warnings, notes with a
count; severity as an icon with a name and a tinted edge; title and body from
`maps.validation.<camelCaseCode>.title|body` (`validationKey`); Show on map when
the entry names features; a checkbox per warning when acknowledging.

`DraftStatus`: `build` (`none`, `running` with `step`, `succeeded`, `stale`,
`failed` with a failure code), `entries`, `acknowledged`, `shown`, `changelog`,
`publishState` (`idle`, `publishing`, `published`, `failed`),
`publishedVersion`, and `onBuild`, `onShow`, `onFix`, `onAcknowledge`,
`onChangelog`, `onPublish`. Publish says why it cannot go (`publishBlocker`: no
current build, errors, open warnings, no note), as its description and as text
by it; the screen disables its bar's Publish with the same reason. On phones
Publish is a full-width button kept at the bottom of the sheet, its reason above
it.

## Stories and tests

Stories: `Map/MapEditorShell` (Border, BorderCorners, BorderDrawing,
BorderSearch, Transit, Stations, StationSelected, Review, ReadOnly, Conflict,
Offline, on the real Monaco map through `MapEditorDemo`), `Map/BorderEditor`,
`Map/TransitPicker`, `Map/StationEditor`, `Map/DraftStatus`,
`Map/ValidationList` (each state, panel only).

Tests: `packages/map/src/editor.test.ts` (union and subtract, area, corner
edits, editor data, style), `packages/ui/src/map/map-editor.test.ts` (helpers);
`apps/gallery/e2e/map-editor.interaction.spec.ts`: drawing, dragging and
keyboard-editing a border on one real map, the side panel's reserved width and
the phone sheet, axe with the canvas; and the panels with MapLibre held back.
The real-GL tests skip on Firefox and wait for `data-settled`. Projects
`chromium-editor` and `webkit-editor`, a CI job each.

## What remains for `stable`

- Wiring into SCR-04a/04b: patches, op-log undo across reloads, the lock.
- Circle and rectangle tools, KML/GeoJSON import (`FileDropzone`), snapping,
  exclusion zones with labels and time windows (02 §1.4: same layer, another
  mode), moving a station's icon, split, lasso merge.
- Curation queue items, provenance, bulk actions, category definitions, sandbox
  controls, version diff, admin level mapper (rest of DS-11's row).
- A virtualised station list for 8,500 stations; on-device feel of corner drags;
  VoiceOver and TalkBack passes; messages are `draft`.
