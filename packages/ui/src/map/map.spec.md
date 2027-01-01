# Map components: MapView, MapSymbol, MapLegend, LayerToggle, MapControls, MapSummary, MapAttribution, MapScaleBar, question overlays, AnswerExplanationVisual

04 §5.7; 02 §4.5, §4.8, §7 (DS-10a, DS-10b). Status: `beta`. Message keys:
`maps.*` (all `draft`, in `messages/en/maps.json`; layer names are looked up as
`maps.layer.*`, legend entries as `maps.legend.*`, `_dynamic.json` lists those
patterns). The renderer is `@jetlag/map`: MapLibre GL JS with the PMTiles
protocol, one style built from the DS-03 tokens (`map.*`, including the new
`map.base.*` for the basemap).

## Mapping to the 04 §5.7 table

The GL layers are one surface, not one element each, so a map with 8,500
stations and 20,000 places stays smooth. The table's components are:

| Table                                                                     | Here                                                                                                                                 |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `MapView`                                                                 | `MapView`                                                                                                                            |
| `PlayerMarker`                                                            | the `players` layers of `MapView` (`MapPlayer[]`), with the five age looks; `MapSymbol` draws the same marks in the page             |
| `StationMarker`                                                           | the `stations` layer, states from `stationStates`                                                                                    |
| `ZoneCircle`                                                              | the zone layers (`zones`, `ZoneInput[]`; own and preview only as `HiderPrivate<…>`)                                                  |
| `POIMarker`                                                               | the `pois:*` layers (one icon per category)                                                                                          |
| `AdminDivisionLayer`, `TransitLineLayer`                                  | the `adminDivisions:1..4`, `transitLines`, `metroLines` layers                                                                       |
| `BorderLayer` (outside dimmed, exclusions hatched)                        | the `border` and `exclusions` layers (the layer is in; `BorderLayer`'s editor part is DS-11)                                         |
| `QuestionGeometryOverlay`, `EliminationMask`, `CandidateArea`             | the `questions`, `eliminated` and `candidates` layers of `MapView` (`QuestionOverlay[]`, `MultiPoly`); see "Question overlays" below |
| `AnswerExplanationVisual`                                                 | `AnswerExplanationVisual`, a figure that wraps a `MapView` crop                                                                      |
| `MapLegend`, `LayerToggle`, `MapControls`, `MapSummary`, `MapAttribution` | same names                                                                                                                           |

Not in this task: `MeasureTool`, `PlayerTrail`, `PinMarker`, `CurseAidOverlay`,
`MiniMap`, the authoring tools (DS-11). The annotation components are in
`annotation.spec.md` (DS-24).

## Question overlays (DS-10b)

`MapView` takes `questions` (`QuestionOverlay[]`), `eliminated` and `candidates`
(multipolygons, `MultiPoly`). They are three layers of the same surface, with
their own toggles (`questions`, `eliminated`, `candidates`, group "Questions" of
the layer list, on by default, offered through `LayerAvailability.overlays`).

**Question geometry** (`QuestionGeometryOverlay`) is drawn like the rulebook
diagrams (04 §2.2.7 O2): flat fills at map-legible opacity (`map.diagram.*`), a
dashed dark radius, bisector or buffer line, a filled star where the seekers
asked (an outlined star for the end of a thermometer), a dot and a name for each
feature the question used, and white capital labels with a navy halo. Every
outcome has a pattern as well as a colour, so it survives greyscale and
red/green CVD: yes is solid, no is a 45 degree hatch, hotter has up chevrons,
colder down chevrons, the tentacle region of the answer is amber and the other
regions blue. The edge of each region is in the colour of its question's
category (`map.question.*`), which ties the shape to its question card.

- `QuestionGeometry` is plain data: regions (each with an outcome, whether it is
  the answered side, and a label point), lines, points and a `focus` box. The
  builders `radarGeometry`, `thermometerGeometry`, `voronoiGeometry`,
  `measuringGeometry`, `tentacleGeometry` and `divisionGeometry` make it from a
  question's inputs for display: circles and half-planes on a flat plane around
  the question, clipped to the game border with polyclip. Authoritative answers
  and the elimination mask come from `@jetlag/geo`, whose regions can be passed
  in the same shape. The label point is the widest part of the part of a region
  that the frame shows, away from the markers.
- `mode`: `preview` draws both outcomes, each labelled with what it would mean
  ("Hider here if yes"); `result` draws the answered side only (tentacle regions
  that were not the answer stay, they are public). Preview fills are fainter.
  The hatched "no" look is the ruled-out look and belongs to a preview: in a
  result the answered side is where the hider is, so a "no" answer draws the
  "no" side solid (`lookOf`, legend entry `noKept`), never hatched.
- Viewer: a `seeker` overlay has no hider position and its result label is
  "Hider is in this area". A hider overlay is `HiderPrivate<HiderOverlay>` (only
  `hiderPrivate()` makes one): it adds the hider's own dot with "Hider is here"
  under it (D6). A seeker's overlay type cannot carry the position.
- Labels are `maps.diagram.label.*`; the legend entries are
  `maps.legend.question.*`. A label gives way to a star or a dot (the markers
  are placed first) and moves to its side; if no place is free it is dropped.

**Elimination mask** (`EliminationMask`): one neutral, hue-free shape, the part
of the border the questions have ruled out, from the engine's `mask` (02 §4.5):
a flat fill and a thin hatch (`map.eliminated.*`), under lines and labels so it
does not pile up colour as questions accumulate. **Candidate area**
(`CandidateArea`): a 1.5 px edge round what is still possible, from the engine's
`candidates`. Stations the questions ruled out are hollow (`stationStates`).

`MapSummary` takes `questions` (the caller's sentences, one per question),
`eliminatedShare` ("12% of the game area is ruled out") and `remaining`.
`areaShare(mask, border)` gives the share.

## AnswerExplanationVisual

`scene` (its border is drawn), `overlay` (`QuestionOverlay`, already filtered
for the viewer), `description` (the text alternative: a catalog sentence in the
room's units, written by the screen), `basemap`, `variant` (`mini` 16:9 for
lists and feed items, `full` 4:3 for the computed-answer panel).

A `figure` named by its sentence, which is also shown under the picture. The
frame is the question's `focus` box; only the border and the question's shapes
are drawn, not stations or transit. The canvas is not interactive, `aria-hidden`
and out of the tab order (the sentence says what it shows). A preview shows both
outcomes for the seekers before sending; the explanation of an answer is the
result. In the story harness the hider stands in the answered region.

Message keys: `maps.diagram.label.*`, `maps.legend.question.*`,
`maps.legend.eliminated`, `maps.legend.candidate`, `maps.layer.questions`,
`maps.layer.eliminated`, `maps.layer.candidates`, `maps.layer.group.questions`,
`maps.summary.eliminated`, `maps.summary.questions`, all `draft`.

Stories: `Map/QuestionGeometryOverlay` (radar, thermometer, matching a place,
measuring, tentacles, matching a division; buttons for preview and result and
for the hider's view), `Map/EliminationMask` (from the geo engine on Monaco,
with buttons for the next question), `Map/AnswerExplanationVisual` (seeker,
hider, preview, all six as thumbnails). Tests:
`packages/map/src/overlays.test.ts` for the geometry and what a seeker never
gets, `apps/gallery/e2e/map-overlays.*` for the drawn maps.

## MapView

`scene` (from `buildScene(MapIndex, layers)`), `basemap`, `source` (`online`,
`offlinePack`, `offlineNoPack`), `visible` (layer ids that are on), `players`,
`zones`, `stationStates`, `camera`, `interactive`, `now`, `label`,
`describedBy`, `handle` (bindable `MapHandle`), `onCamera`, `onTap`,
`onGesture`, `onState`, and `children` (drawn over the map).

- One MapLibre surface per view; it is made when the component mounts and
  MapLibre is loaded then (a separate chunk). A change of theme rebuilds the
  style and puts the images and data back. Light, dark and sunlight follow the
  provider; `system` follows the OS.
- The map draws what it is given. Hider-only data (own zone, possible zones) has
  the `HiderPrivate<T>` type, which only `hiderPrivate()` makes; the hider's
  data store is meant to be its only caller (`TODO(CLI-*)` when the stores
  exist). Role filtering is the caller's job (D6).
- Players: tiers from the age of the fix against the clock (`ClockProvider`) or
  `now`: **live** (up to 30 s, solid), **aging** (to 1 min, solid, the age on a
  chip), **stale** (to 3 min, 40% fill and a dashed ring in the role colour,
  chip), **lost** (older, hollow grey mark at the last place, "Seen 1:03 PM", no
  heading). Heading cone and accuracy circle only for live and aging fixes. Role
  is shape too: seekers are discs, the hider is a rounded square. Own marker has
  an outer ring. The tiers are display only; whether a fix may feed an answer is
  `FIX_MAX_AGE` in `@jetlag/geo`.
- Players are sent to the GL source at most twice a second. Camera moves jump
  with reduced motion.
- States: `loading` (spinner), `ready`, `error`; a basemap that fails shows a
  warning and the game layers stay; `offlineNoPack` shows a notice.
  `data-map-state`, `data-tiles`, `data-zoom`, `data-bearing`,
  `data-theme-drawn` are on the root.
- Basemap labels come from the page's font (the `diagram` font token): the style
  has no `glyphs` URL and MapLibre draws glyphs itself. The street-number and
  minor-road label layers are dropped on purpose: the map is context for the
  game layers.
- Accessibility: the canvas is a region named "Game map", focusable, with
  MapLibre's arrow keys (pan), plus and minus (zoom). `describedBy` points at
  the `MapSummary`. Every marker's meaning is also in the summary and the
  legend.

## MapSymbol

`symbol` (a `LegendSymbol`) and `heading`. Draws a station, player, place, zone,
border, exclusion, division or transit mode in SVG from the same path data and
the same tokens as the canvas. Decorative.

## MapLegend

`sections` (from `legendSections`), `expanded`, `toggle`, `placement`. Lists
only what is on the map now, each entry a symbol and words. Over a map a phone
look opens a sheet and the web look a card above the credits; `inline` keeps the
card in the page. Transit line colours are the operator's and the legend says
so.

## LayerToggle

`groups` (from `layerGroups`), `values`, `onChange`, `onGroup`, `open`,
`anchor`, `inline`. Checkbox list in seven groups, a symbol and a count per
layer, "Show all" and "Hide all" for groups with three or more layers. Sheet on
phone looks, popover on the web (a sheet when narrow). Layers the viewer may not
have are not in `groups`. POIs and divisions start off (`defaultVisible`, 02
§7.3).

## MapControls

`controls`, `bearing`, `following`, `locateDisabled`, `canZoomIn`, `canZoomOut`,
`layersOpen`, `legendOpen`, `placement` and the `on…` presses. iOS: one rounded
group at the top trailing corner, no zoom buttons. Android: round buttons, the
map tools at the top end and locate (and zoom) at the bottom end (SCR-08). Web:
groups at the top end with zoom first. The compass shows when the map is turned
(always on the web). Locate is a toggle and is disabled with a reason when there
is no fix. All 48 px targets.

## MapSummary, MapAttribution

`MapSummary`: sentences for stations, remaining stations, layers on, each player
with the age of the location, zones. `MapAttribution`: the OSM credit is always
on the map, a button opens every credit with its licence; entries are bundle
data.

## Framing clear of the overlays

With `clearOverlays` a `MapView` measures what covers it: every element marked
`data-map-overlay` in the nearest `data-map-frame` (the control column, the
credits, the scale bar, the annotation bar, the screen's chip and rules button).
Each one takes a band on the side where it costs the least of the map
(`overlayInsets`). The bands become MapLibre's padding, so a fit centres the
game area in the free part with an even `FIT_MARGIN` (14 px) around it, and a
move to a point centres it there. A ResizeObserver follows the overlays; while
the person leaves the camera alone, a change frames the area again. The view
exposes `data-free-box` and `data-area-box` for tests.

## MapScaleBar

Every `MapView` draws a scale bar at the bottom start, above the credits (off
with `scaleBar={false}`). The bar stands for the longest round step that fits 96
px: 1, 2, 5 × 10ⁿ m and km, or ft and mi (½ mi, then 1, 2, 5 …) under imperial
units. The label is written by the shared distance formatter, so it follows the
game's units, and outside a game the viewer's. It is worked out from the zoom
and the latitude of the centre and follows the view frame by frame while it
moves (`MapSurface.watchView`). The bar is a picture: its visual is
`aria-hidden` and the element is a `role="img"` named "Map scale: 200 meters",
which changes with the zoom. It takes no presses and sits level with the
credit's text, so the legend panel opens above it.

## Performance

`LargeGame` loads the Japan-sized synthetic map (8,500 stations, 20,680 places,
704 lines) with 12 players, and its button pans and zooms for 5 s and reports
the frame rate (average, slowest 5%, longest frame). Stations and places are
single GL symbol layers with icons from images, players are a small source
flushed at 2 Hz. In the automated run WebGL is software (SwiftShader), which
gives 4 to 5 frames per second and says nothing about a phone. Measure on a
Pixel 6a and an iPhone 12 for spike S1.

## What remains for `stable`

All of 04 §6.7. Specific:

- On-device frame rate (above), WebView with the PMTiles file from the pack
  range-read API (spike S2): the surface takes any pmtiles `Source`.
- Visual baselines (none committed here), VoiceOver and TalkBack passes, the
  greyscale and CVD review (the eliminated station is `ink.400` and about 2:1 on
  the light ground, by the token's design: it is meant to recede).
- Animated interpolation of player positions between samples (02 §7.3).
- Fonts for scripts the diagram font lacks (CJK, Arabic labels in the basemap).
- The overlays: on-device frame rate with several questions and a mask on a big
  map, VoiceOver and TalkBack passes of the figure and the summary sentences,
  the greyscale and CVD review of the five diagram fills (patterns are there,
  not yet reviewed on a device), and the `ComputedAnswerPanel` stories still use
  the stub for the diagram.
- Tap targets on the canvas are reported (`onTap`) but no detail sheets
  (`StationDetailSheet`, `PoiDetailSheet`) yet.
- Sunlight theme map tokens are the light ones with the mode overrides; check
  outdoors.
- Messages are `draft` until reviewed.
