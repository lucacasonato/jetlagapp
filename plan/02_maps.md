# 02 — Maps: authoring, data pipeline, in-game map, answers, elimination, location

Owner focus: player-map authoring and curation, data sources and pipeline,
map rendering, in-game layers per role, exact answer computation, question
geometry and elimination shading, hider map tools, live location, privacy
filtering of map data, offline map packs.

Terminology follows brief D12. Rule references point at files in `rules/`.
Revision 2 decisions (brief §4, V2-1…V2-15) override anything below that
contradicts them.

## Revision 2 changes

- **The map is the referee (V2-1).** Removed: "map data is an aid" (old D9/P1),
  the Google ≥ 5-reviews legitimacy rule, the "agreed external maps app"
  setting, "open in maps app" deep links, and all cross-checking advice. The
  published map version that the room pins defines every question answer and
  every computable curse condition.
- **Curation is a first-class product** (§1.9, §1.10). It covers per-category
  definitions that players can read, review queues driven by confidence
  signals (OSM tags, Wikidata, Overture), bulk accept/reject, adding features
  by hand, rename, merge/split, per-feature provenance, and decisions that
  re-apply on rebuild.
- **Question availability and map rules page** (§1.11, §1.14). Every catalog
  question is validated against the map and gets one of three states:
  `available`, `alwaysNull` or `disabled`, each with a visible reason. A
  map rules page that players can read is generated for each version and is
  available in game and offline.
- **Exact answers** (§4.2). The server computes radar, thermometer, matching,
  measuring and tentacle answers deterministically from the pinned version,
  the hider's location fix and the seekers' fixes. The hider reviews a
  proposed answer with an explanation, then sends it. The hider can only
  override under Curse of the Trickster or when their location is missing or
  stale (flagged as hider-asserted). Sea level uses the DEM in the map bundle,
  not the phone's barometer or GNSS altitude.
- **Exact seeker elimination** (§4.4) runs against the same data and functions,
  still using only seeker-known inputs. The per-question "agreed POI list"
  that seekers could edit is removed.
- **Curse conditions** (§5.5) are each marked computable, partly computable
  or asserted.
- **Transit data (V2-10).** Transitous is the primary GTFS feed catalog (§1.5,
  §2.9), with Mobility Database and Transitland as secondary catalogs and OSM
  route relations alongside. Stations, lines and stop patterns are bundled
  in the map, and v1 makes **no runtime MOTIS/Transitous API calls**.
- **Versioning** (§1.12) gains a draft validation report, a required changelog
  note on publish, previews in a sandbox test room that is not scored, and an
  explicit policy for rooms pinned to old versions.
- **Offline packs for the whole map in v1 (V2-5)** (§7.4). Packs are
  downloaded in the lobby with a size estimate. Game data is required and
  the basemap is recommended. Also covered: storage management, delta
  updates, and how map features behave on poor connections.
- **Units (V2-2)** (§8) are a room setting only, with no per-user override in
  games.
- **Temporal (V2-4).** Build, fix, provenance and opening-hours times are
  Temporal types in code and ISO 8601 / RFC 9557 strings on the wire.
- **No visible strings in map code (V2-6)** (§10). Layer and category names,
  definitions, validation messages and map rules text come from message
  catalogs and content files.
- **One renderer.** MapLibre GL JS runs everywhere: in the SPA and in the
  Capacitor 9 shells' webview under 05's recommended Svelte 5 + SvelteKit 3 +
  Capacitor 9 stack (§7.1).
- Open questions are pruned (licensing, maps app, consulates, mountains and
  altitude are now resolved by curation or decisions), and new ones are added.

---

## 0. Principles

| # | Principle | Consequence |
|---|---|---|
| P1 | **The pinned map version is the referee** (V2-1). | Every question answer and every computable curse condition is a deterministic function of (map version, location fixes, public question parameters). Players read the map's definitions in-app (§1.14). There is no external app to consult. Correctness depends on data quality, so curation tooling gets the most care (§1.10). |
| P2 | **The seeker client never receives hider-sensitive data** (D6). | Seekers' elimination runs only on seeker-known inputs: the public question/answer log, public card events, map data and the seekers' own fixes. Answer computation happens on the server (and on the hider's own device), and only the answer value reaches seekers (§3.4, §4.2). |
| P3 | **Deterministic and reproducible.** | Server, hider client and seeker client share one geodesic implementation (`@jetlag/geo`, GeographicLib WGS84) with a versioned algorithm id (`geoAlgoVersion`). Inputs are quantized and tie rules are written down (§4.2.1). Any answer can be recomputed later from the event log for audits and disputes. |
| P4 | **Elimination is exact, and never shades the true zone.** | The data is now authoritative, so elimination uses exact geometry with no data-uncertainty margins. Constraints whose truth is uncertain (Trickster window, hider-asserted answers) are flagged and can be toggled off. |
| P5 | **Units select value sets, never conversions** (D8, V2-2). | Every distance in game logic comes from the room's unit-system value table (radar ¼ mi and 500 m are different numbers). Values are stored internally in metres *after* selection (¼ mi = 402.336 m). |
| P6 | **One map renderer** (V2-1). | MapLibre GL JS on web, iOS and Android behind the `MapSurface` abstraction, the same code in the SPA and the Capacitor shells' webview (05's recommended stack; §7.1). Protomaps PMTiles basemap. `@jetlag/geo` runs the same geometry on clients, the server and in tests. |
| P7 | **Offline-first map** (V2-5). | The whole player map (basemap, game layers and bundle) can be on the device before the game starts. Everything except the server's authoritative confirmation keeps working offline (§7.4). |
| P8 | **No visible strings in map code** (V2-6). | Map code holds message IDs and content keys, never display text (§10). |

## 1. Player map authoring

Pre-game, unlocked users only (D10), **fully functional on web** (it's the
primary authoring surface; native gets the same screens, but drawing borders on
a phone is a secondary use case).

### 1.1 Data model

```ts
// Time values: Temporal types in code (Temporal.Instant etc.), ISO 8601 / RFC 9557
// strings in storage and on the wire (V2-4), e.g. "2026-12-22T18:11:00Z".
// App-provided visible text is referenced by MessageId (V2-6); author-written
// text (titles, definitions, notes) is user content and stored as-is.
type InstantString = string;          // Temporal.Instant.toString()

// Player map = mutable container; MapVersion = immutable snapshot used by rooms.
type PlayerMap = {
  id: MapId;
  ownerId: UserId;
  title: string;                       // author content: "Greater Zürich, trains + trams"
  description?: string;
  visibility: "private" | "unlisted" | "public";
  forkedFrom?: { mapId: MapId; versionId: MapVersionId };
  draft: MapDraft;                     // editable working copy (§1.12)
  latestVersionId?: MapVersionId;
  requiresExpansion: false;            // maps never require the expansion
};

type MapDraft = {
  revision: number;                    // +1 per autosaved edit (§1.12)
  updatedAt: InstantString;
  border: BorderDef;
  exclusions: ExclusionZone[];
  transit: TransitSelection;           // Transitous / MDB / Transitland feeds, OSM networks, manual (§1.5)
  anchorMode: "station" | "street_terminus";   // §1.13; v1 ships "station" only
  adminLevelMap: AdminLevelMap;        // game division 1..4 -> source level(s), §1.8
  categories: Record<CategoryKey, CategoryConfig>;  // definitions + selection rules (§1.9)
  decisions: CurationDecision[];       // stations, POIs, lines, areas (§1.10)
  coastlineEdits: GeoEdit[];
  landmassOptions: { splitByRiversWiderThanM?: number; manualSplitLines: GeoJSON.LineString[] };
  featuresInExclusionsCount: boolean;  // per-map definition, default true (§1.4)
  questionOverrides: Record<QuestionId, { disabled: true; authorReason: string }>; // §1.11
  rulesIntro: string;                  // author's intro text for the map rules page (§1.14)
  primaryTimeZone: string;             // IANA id, e.g. "Europe/Zurich"; per-feature tz from pipeline
  recommendedSize?: "S" | "M" | "L";   // author's pick, validated §1.7
  basemapBuild?: string;               // optional pin of a Protomaps build, e.g. "20261201"; omitted or no longer served: newest at build time, recorded in the version's snapshot (§2.8, §7.4)
};

type CategoryConfig = {
  enabled: boolean;
  definitionKey: ContentKey;           // default definition text from content files (§1.9)
  authorDefinition?: string;           // author additions: "Includes the Kunsthaus annex."
  selection: SelectionRule[];          // tag/attribute rules + thresholds (§1.9)
  reviewPolicy: "strict" | "balanced" | "inclusive";  // how much goes to the review queue
  options: Record<string, boolean | number>; // e.g. { embassiesCount: false, minParkAreaHa: 0.5 }
};

type MapVersion = {
  id: MapVersionId;                    // content hash of inputs + source snapshot + pipeline version
  mapId: MapId;
  number: number;                      // v1, v2...
  publishedAt: InstantString;
  publishedBy: UserId;
  changelog: string;                   // author note, required on publish (§1.12)
  status: "current" | "superseded" | "deprecated";
  sourceSnapshot: {
    osmReplicationAt: InstantString;
    feeds: FeedVersionRef[];           // { catalog: "transitous"|"mdb"|"transitland"|"manual", feedId, sha256, fetchedAt }
    dem: string; basemapBuild: string; overtureRelease?: string; wikidataDumpAt?: InstantString;
    pipelineVersion: string; geoAlgoVersion: string;
  };
  inputs: MapDraft;                    // frozen
  artifacts: {                         // all immutable, content-addressed URLs
    bundleUrl: string;                 // §2.5 "map bundle" (stations, patterns, POIs, indexes, rules page data)
    overlayPmtilesUrl: string;         // admin polygons, borders, coastline, water, lines
    layersFgbUrls: Record<LayerKey, string>;  // exact geometry per line/area layer
    streetsFgbUrl: string;             // street graph with curated names (§2.5)
    demPmtilesUrl: string;             // clipped DEM, required for sea level (§2.5)
    packManifestUrl: string;           // offline pack manifest with per-file / per-chunk hashes (§7.4)
    sizes: { gameDataBytes: number; basemapBytesByMaxZoom: Record<number, number> };
  };
  stats: { stationCount: number; areaM2: number; featureCounts: Record<CategoryKey, number> };
  validationReport: ValidationReport;  // §1.11, frozen at publish
  questionAvailability: Record<QuestionId, QuestionAvailability>; // §1.11
  attribution: AttributionEntry[];     // §2.7
};
```

A **room pins a `MapVersionId`** when it is created. The host can change it
while the room is in the lobby, and it is frozen at game start. Edits made
after that produce a new version and never affect running games (§1.12).

### 1.2 Authoring flow (wizard + free editor)

```mermaid
flowchart LR
  A[New map] --> B[1. Area / borders]
  B --> C[2. Exclusion zones]
  C --> D[3. Transit systems]
  D --> E[4. Stations review]
  E --> F[5. Divisions mapping]
  F --> G[6. Categories & definitions]
  G --> H[7. Review queues]
  H --> I[8. Validation report & question availability]
  I --> J[Sandbox preview - optional]
  J --> K[Publish version + changelog]
  I --> K
  K --> L[Use in room / share / fork]
```

- The wizard is linear for first-time authors (the "clear guidance"
  requirement). After the first publish, the same steps become tabs of a free
  editor (`MapEditorShell`). Each tab has a status chip (ok / warnings /
  errors) and a badge counting open review-queue items.
- Every step shows a live map preview, on the right on web (≥ 900 px) or as
  the main surface with a bottom sheet on phones.
- Long-running steps (fetching transit, building candidates) run as server
  jobs (§2.4). The UI shows progress and lets the author keep working on
  other steps.
- The draft autosaves every change (debounced, 2 s) and keeps a persisted
  undo/redo history (§1.12).
- All step titles, helper texts, chip labels and validation messages are
  message IDs (§10).

### 1.3 Step 1 — Borders

The rules say all players must use the exact same borders and suggest drawing a
square or circle in Google My Maps (`02_setting_up_your_map/03_setting_map_borders.md`).
Supported ways, combinable (union):

| Method | UX | Notes |
|---|---|---|
| **Pick admin area(s)** | Search box ("Switzerland", "Tokyo", "King County") backed by our admin index (§2.2) → selectable results with level label; multi-select merges. | Most common for M/L (country, prefecture, state). Geometry from OSM boundary relations (clipped to coastline: land only, but see "water" below). |
| **Draw polygon** | Tap/click vertices, drag to edit, snap-to-vertex, delete vertex. | `BorderEditor` with vertex handles. |
| **Draw circle** | Center + radius handle; radius label in chosen units. | Stored as center+radius (exact) plus densified polygon (128 vertices). |
| **Draw rectangle/square** | Two-corner drag; "lock square" toggle. | Square measured in km/mi, not degrees. |
| **Import KML / KMZ / GeoJSON** | File picker / drag and drop (e.g. a border the group already drew in another tool, exported as KML). | Parse with `@tmcw/togeojson` (KML) and plain JSON. If the file has several polygons, the author chooses which are borders and which are exclusion zones. LineStrings that close are converted to polygons. |
| **Subtract** | Any of the above in "subtract" mode. | For carving out e.g. a lake or a neighbouring canton. |

Rules for the resulting border:

- Stored as a single `MultiPolygon` (WGS84), validated (`make_valid`) and
  simplified to 5 m tolerance for storage. Holes allowed.
- **Water inside borders:** an admin area includes lakes; drawn shapes include
  sea. The border stays as authored (the zone circle can include water); POIs
  and stations are filtered by the border. Land/water matters only for
  landmass/coastline questions.
- Area is displayed in the chosen units (km² / sq mi) live while drawing,
  next to the recommended range for the selected size (§1.7).
- Borders and exclusion zones are part of the published version, so every
  player in a room uses exactly the same borders (rule: "all players are
  using the exact same set of borders"). An export (KML/GeoJSON/printable
  PDF) exists for printing a paper map, not for use as a second referee.

### 1.4 Step 2 — Exclusion zones (safety)

Per `02_setting_up_your_map/03` and `05_general_tips`, unsafe areas must be
excluded.

- Drawn the same way as borders (polygon, circle, import, admin area), each with
  an optional label ("construction site", "area X at night") and an optional
  **time window** (e.g. excluded 20:00–06:00) — rendered as hatched red.
- Effects (map-version-level, all applied by the pipeline):
  1. Stations inside an exclusion zone are invalid (removed from the valid
     station set, shown greyed in the editor with reason "in exclusion zone").
  2. Stations whose zone circle *overlaps* an exclusion zone get a warning
     (not removed); in game, the overlapped part is drawn hatched for both
     sides and the hider gets a "don't go there" warning (§5.3).
  3. Elimination: excluded areas are never part of the "possible area" for
     seekers (the hider can't be there).
  4. Features inside exclusion zones: a **per-map definition**
     (`featuresInExclusionsCount`, default *count*, because they are within
     the map border; the rules' "operate as if they do not exist" applies
     to locations outside the border). Shown on the map rules page (§1.14).

### 1.5 Step 3 — Transit systems

The rules allow "trains, trams, metros, light rails, buses, ferries, or any
other form of public transit" (`02_choosing_a_transit_system.md`). The author
chooses **sources** and **mode filters**. Whatever the author selects becomes
the authoritative transit network of the map. Valid stations, route patterns
and "any transit stop" for curse checks are all derived from it.

**Sources**

| Source | How found | Pros | Cons |
|---|---|---|---|
| **Transitous feed catalog (primary GTFS catalog, V2-10)** | The pipeline mirrors the region files of `github.com/public-transport/transitous` (`feeds/<ISO 3166-1 or 3166-2>.json`) as a **catalog only**. Feed files are downloaded from the original publishers' URLs that the catalog lists (resolved via `mdb-id` / Transitland ids or `http`/`ftp` sources), never from Transitous's infrastructure (05 §16.2). The UI lists feeds from every region file whose country/subdivision intersects the border, with names, modes, bbox computed from stops, last update and licence (details in §2.9). | Community-curated per region, with known feed problems recorded as fix flags (`fix`, `use-gtfsclean`, `drop-shapes`) that our pipeline applies itself. Licence metadata per source. Strong European coverage. Many entries cross-reference Mobility Database / Transitland IDs, so deduplication against the secondary catalogs is trivial. | Coverage is still uneven (e.g. Japan's national rail is largely missing from open GTFS). Realtime sources (`type: url`) are irrelevant to us. Region files don't carry bboxes. |
| **Mobility Database / Transitland (secondary catalogs)** | Searched only when Transitous has no feed for an operator the author wants. MDB catalog API (bbox + licence URL) and Transitland Atlas, deduplicated against Transitous by `mdb-id` / Onestop ID. | Broader long tail, including feeds Transitous skipped. | No community fixes. Quality varies more. |
| **OSM route relations** (`type=route` + `route=train/subway/light_rail/tram/bus/trolleybus/ferry/monorail/funicular`), `route_master`, and `public_transport=stop_area` | The pipeline reads the region's filtered OSM extract (§2.2) with DuckDB-spatial and groups by `network`/`operator`, so the UI can show "networks" (e.g. "SBB", "ZVV", "Tokyo Metro"). | Global, consistent, ODbL. Excellent for rail and metro in Japan and Europe. Line geometry and PTv2 stop order act as patterns where GTFS is missing. | Bus coverage is incomplete in many places. PTv2 stop order varies in quality (flagged for review, §2.9). |
| **Manual** | Add a station by tapping the map, import CSV/GeoJSON points, or draw a line with an ordered stop list. | Fills gaps. | Manual effort. |

The author can mix sources, e.g. "all OSM railway stations in Japan" +
"Tokyo Metro GTFS from Transitous" + "two ferry terminals added manually".

**Mode filter** (chips, multi-select): Rail (intercity/regional), Metro/subway,
Light rail, Tram, Bus, Trolleybus, Ferry, Funicular/cable car, Monorail.
Mapping:

| App mode | GTFS `route_type` (basic + extended) | OSM |
|---|---|---|
| Rail | 2; 100–117 | `route=train`; stations `railway=station` (+`train=yes`) |
| Metro | 1; 401–402 | `route=subway`; `station=subway` |
| Light rail | 0 when agency marks LRT; 900-series per feed | `route=light_rail`; `station=light_rail` |
| Tram | 0; 900–906 | `route=tram`; `railway=tram_stop` |
| Bus | 3, 11; 700–716, 800 | `route=bus/trolleybus`; `highway=bus_stop` |
| Ferry | 4; 1000, 1200 | `route=ferry`; `amenity=ferry_terminal` |
| Funicular/cable | 5, 6, 7; 1300–1400 | `route=funicular/aerialway` |
| Monorail | 12; 405 | `route=monorail` |

Additional filters per source: by agency/network, by route (deselect a single
line, e.g. a tourist bus), and "only stops served on game days". The last one
checks the GTFS calendar against the room's planned dates. It is shown as an
informational warning only, because a map version is not tied to dates.

### 1.6 Step 4 — Valid station set (merge, curation)

The hider's zone is "centered on a transit station … drawn as a radius from the
icon for that station on your map" (`04_hiding/02_hiding_zones.md`). So each
station needs **one canonical point** (its "icon") and **one curated name**.
Both are authoritative: the zone is drawn from that point, and Station Name's
Length uses that name.

**Stop → station dedup (server job):**

1. Collect candidate stop points from all selected sources after the mode
   filter.
2. Hard groups: GTFS `parent_station`; OSM `public_transport=stop_area`
   relation members; an OSM `railway=station` node with nearby platforms.
3. Soft merge with union-find:
   - same normalized name (casefold, strip "station/Bahnhof/駅/stop", strip
     platform suffixes like "Gleis 3", "(Bstg A)", "Stop B") **and** distance
     ≤ 150 m (bus stops on opposite sides of a road), or
   - distance ≤ 40 m regardless of name (different feeds naming the same stop),
   - never merge two points that are both `railway=station` nodes with
     different names,
   - cross-source match (GTFS ↔ OSM) by `uic_ref`/`ref:IFOPT`/`gtfs:stop_id`
     tags when present, otherwise the rules above.
   Soft merges below a confidence threshold (name similarity < 0.8, or
   distance 100–150 m) go to the **station review queue** (§1.10) instead of
   being applied silently.
4. Canonical point priority: author-moved icon > OSM
   `railway=station`/`public_transport=station` node > GTFS parent station >
   centroid of member stops.
5. Canonical name priority: author rename > OSM `name` > GTFS `stop_name`.
   When sources disagree (e.g. OSM "Zürich HB", GTFS "Zürich
   Hauptbahnhof"), the station goes to the review queue with both names
   offered. Whatever the author picks is the official name for this map.
6. Keep the member list (stop IDs from every source). Members are used to
   map GTFS/OSM stop patterns onto stations (§2.9) and to detect "passing
   through".

**Station curation (`StationCurator` + map):**

- Table with search, filters (mode, source, warning type, review state) and
  count badges. It shares the review-queue UI with POIs (§1.10).
- Per station: rename (the preview shows the resulting name length), move the
  icon (drag pin), remove (with a reason code), restore, split a merged
  station, merge two stations (lasso select), add a manual station, and view
  provenance (§1.10).
- Decisions are stored keyed by stable source IDs (OSM element id, GTFS
  feed+stop_id), so they **re-apply** when the author rebuilds with fresher
  data. Orphaned decisions are listed for review.
- Bulk tools: "remove all stations of route X", "remove stations within 100 m
  of the border", "only stations with ≥ N departures/day" (GTFS).
- Duplicate names: two valid stations with the same curated name trigger a
  warning (`STATION_NAME_DUPLICATE`), because players identify stations by
  name in chat and in Long Shot guesses. The author can disambiguate, e.g.
  "Bahnhof (Bus)".

**Station record shipped in the bundle:**

```ts
type Station = {
  id: StationId;             // stable within map lineage
  name: string;              // curated, authoritative name
  nameLength: number;        // grapheme clusters of `name` incl. spaces/hyphens, computed
                             // once in the pipeline (pinned ICU) so clients never recount
  lon: number; lat: number;  // the "icon"
  modes: ModeKey[];
  patternIds: PatternId[];   // stop patterns that stop here (§2.9)
  memberRefs: string[];      // source stop ids
  tz: string;                // IANA time zone of the station
  provenance: ProvenanceRef; // §1.10
};
```

### 1.7 Size check vs recommended game size

From `02_choosing_a_transit_system.md`:

| Size | Stations | Area (imperial set) | Area (metric set) | Hiding period | Zone radius |
|---|---|---|---|---|---|
| S | 30–100 | 10–100 sq mi | 25–250 km² | 30 min | ¼ mi / 500 m |
| M | 100–500 | 100–1,000 sq mi | 250–2,500 km² | 60 min | ¼ mi / 500 m |
| L | 500+ | 1,000+ sq mi | 2,500+ km² | 180 min | ½ mi / 1 km |

(Reference points from the rules: Switzerland ≈ 1,800 stations, Japan ≈ 8,500 —
both L.)

`SizeFitIndicator` shows a 2-axis gauge (stations, area — area in the
editor's units, which default from the user's locale (§8), using that
system's range, never a conversion) with the suggested size(s). Additional
derived indicators:

- **Coverage**: % of the border's land area within any station's zone
  (S/M radius and L radius) — low coverage at S/M is fine; it's informational.
- **Density outliers**: clusters where > 20 stations share one zone (suggest
  merging/removing bus stops); isolated stations > 30 km from any other
  (fine, but flag as "edge station").
- The room creation screen re-runs this check against the room's selected
  size and shows a non-blocking warning.

### 1.8 Step 5 — Administrative divisions (game levels 1–4)

The rules define game-level divisions by example
(`03_seeking/03_matching_questions.md`, `04_measuring_questions.md`):

| Game level | US | Switzerland | Japan |
|---|---|---|---|
| 1st | State | Canton | Prefecture |
| 2nd | County | District | Subprefecture |
| 3rd | Municipality | Municipality | Municipality |
| 4th | (NYC) Borough | (Zürich) Kreis/district | (Tokyo) special ward |

Used by: matching 1st–4th division (same division?) and measuring 1st/2nd
division *border* (closer/further).

OSM `admin_level` conventions are country-specific and **do not map 1:1** onto
these game levels. Defaults (from the OSM admin_level wiki tables; to be
verified by the data team per country before launch):

| Country | Game 1st | Game 2nd | Game 3rd | Game 4th | Caveats |
|---|---|---|---|---|---|
| US | 4 (state) | 6 (county) | 8 (city/town/village); also 7 (civil township) in some states | city-specific: NYC boroughs are tagged **6** (county-equivalents) under NYC at 5 | 4th must be chosen per map (pick "boroughs" = the 5 level-6 areas inside NYC). Unincorporated areas have no level 8 → treat as "no municipality" (null answer if seeker/hider in none). |
| CH | 4 (canton) | 6 (district/Bezirk) | 8 (Gemeinde) | 9/10 (city Kreise, e.g. Zürich) — verify | Some cantons have no districts (e.g. Basel-Stadt, Glarus) → 2nd falls back to canton? No: treat as "no district" (author choice). |
| JP | 4 (prefecture) | 5 (subprefecture, Hokkaidō/Tokyo islands) or 6 (郡 county) — author choice | 7 (市区町村 municipality) | 8 (ward of designated cities); Tokyo's 23 special wards are municipalities at level 7 | Rule example "Tokyo special wards" as 4th conflicts with OSM (level 7, same as 3rd). Map author picks: "4th = level 8 wards + Tokyo special wards". |
| DE | 4 (Land) | 6 (Kreis) | 8 (Gemeinde) | 9/10 (Stadtbezirk) | Regierungsbezirk (5) exists in some states — not default. |
| FR | 4 (région) | 6 (département) | 8 (commune) | 9 (Paris/Lyon/Marseille arrondissements) | |
| GB | 4 (England/Scotland/Wales/NI) | 6 (county/unitary) | 8 (district/borough) | 10 (civil parish) or London boroughs (8) | London: 3rd = borough; author choice. |
| Other | 4 | 6 | 8 | 9/10 | Generic default, always shown for review. |

**Mechanism.** `AdminLevelMap` = for each game level, a *rule list*, evaluated
in order:

```ts
type AdminLevelRule =
  | { kind: "osmLevel"; level: number; within?: OsmRelationId }  // e.g. level 6 within NYC
  | { kind: "osmRelations"; ids: OsmRelationId[] }                // explicit picks
  | { kind: "custom"; features: GeoJSON.FeatureCollection }       // imported polygons
  | { kind: "none" };                                             // "no 4th division here"
type AdminLevelMap = Record<1 | 2 | 3 | 4, AdminLevelRule[]>;
```

UI (`AdminLevelMapper`): four rows, each with a preview map that colours the
resulting polygons, counts ("26 cantons", "143 districts"), and a coverage
check: "12% of the map area has no 2nd division" → warning, since a matching
question there can answer "no" or null (§4.2.2). The author can
also mark a level "not applicable" (rules: "Some places have no fourth
administrative division").

**Fallback data:** if OSM boundaries are broken or missing for a country,
offer geoBoundaries (gbOpen, CC BY 4.0) ADM1–ADM4 as an alternative source.

### 1.9 Step 6 — Categories and their definitions

The rules count anything "correctly categorized … by your mapping app". On
this app, **the map is the mapping app** (V2-1). Each category therefore has
three parts:

1. A **definition**: the sentences players read in the map rules page (§1.14),
   e.g. "A museum on this map is a place whose main purpose is exhibiting
   collections to the public. Galleries that only sell art do not count."
   Default definitions ship as content files (`content/map-categories/<key>.yaml`,
   texts as message IDs, V2-6). The author can append their own sentences and
   change category options (e.g. "embassies count as consulates"). Option
   effects render from catalog templates, so players see the options too.
2. **Selection rules**: tag/attribute rules with thresholds that turn source
   data into candidates with a confidence level (high → included, medium →
   review queue, low → suggestions). See §1.10.
3. The **curated feature set**: the result after the author's decisions. Only
   this set exists in the game. For point categories, every feature has a
   **representative point** (the "map icon"). For line/area categories,
   features keep their exact geometry.

**Representative point ("measure from the map icon").** For OSM nodes, the
node. For OSM areas, in order: a `label` / `admin_centre` role node, a node
inside the area carrying the same tags/name, otherwise the pole of
inaccessibility (`polylabel`, 1 m precision). Overture/Wikidata/manual
features use their coordinates. The author can drag any icon (decision
`move`). The rules' big-park edge case ("you may be several miles from that
park's map icon") applies exactly as the rules intend: distances go to the
icon, never to the area.

**Outside the border.** Features whose representative point lies outside the
map border do not exist in the game (rules: "operate as if they do not
exist"). For line/area layers, only the parts inside the border (with a 1 m
tolerance so lines *on* the border stay) exist. The single exception is the
world country layer for Curse of the Distant Cuisine, whose card measures to a
foreign country (§5.5).

**Inside exclusion zones.** Features inside exclusion zones count by default
because they are within the map border. `featuresInExclusionsCount` is a
per-map definition shown on the rules page.

| Category (key) | Used by | High confidence (auto-included) | Review queue (medium) / suggestions (low) | Always excluded | Default definition (summary) |
|---|---|---|---|---|---|
| `commercial_airport` | Matching, Measuring, Planespotter | `aeroway=aerodrome` with `iata=*` **and** OurAirports `scheduled_service=yes` | IATA but no scheduled service; scheduled service but `military`/`private`; Wikidata airport with passenger-airline data and no OSM match (low) | heliports, airstrips without IATA | "An airport with scheduled passenger flights." |
| `high_speed_line` | Measuring | `railway=rail` + `highspeed=yes`; `maxspeed ≥ 250` | `maxspeed` 200–249 (upgraded lines); lines tagged by local definition (e.g. `railway:preferred_direction` / national HSR lists via Wikidata) | `service=*`, disused, abandoned | EU definition by default (≥ 250 km/h new / ≈ 200 km/h upgraded, imperial set 155/124 mph); author can replace it with the local definition |
| `rail_station` | Measuring | `railway=station`/`halt` with train, subway or light_rail; all game stations of rail modes | heritage (`railway:historic`, `usage=tourism`), funicular stations, tram stops (if the author toggles trams in) | disused/abandoned | "Light and heavy rail stations, including metro/subway. All rail stations in the border, not only valid hiding stations." |
| `mountain` | Matching, Measuring | `natural=peak` with `name` and (`wikidata` or `prominence ≥` threshold, default 100 m) | named peaks lacking both; named `natural=volcano`; Wikidata mountains (P31 mountain/summit) without an OSM peak (low) | unnamed peaks | "A named summit listed on this map." Threshold shown in the definition |
| `park` | Matching, Measuring, photo (M+) | named `leisure=park` ≥ `minParkAreaHa` (0.5 ha); `boundary=national_park` | smaller or unnamed parks; `leisure=garden` (public); `boundary=protected_area`; Overture parks without OSM match (low) | private gardens, playgrounds | "A named public park. Distances go to its icon." |
| `amusement_park` | Matching, Measuring, Tentacle L | `tourism=theme_park` | `leisure=water_park`; Overture amusement parks (low) | `leisure=amusement_arcade` | "A theme or amusement park." |
| `zoo` | Matching, Measuring, Tentacle L | `tourism=zoo` | `zoo=petting_zoo`/`wildlife_park`/`enclosure` | | "A zoo open to the public." |
| `aquarium` | Matching, Measuring, Tentacle L | `tourism=aquarium`; `tourism=zoo`+`zoo=aquarium` | aquarium inside another venue (e.g. a mall) | | "A public aquarium." |
| `golf_course` | Matching, Measuring | `leisure=golf_course` area ≥ 5 ha | smaller courses (likely pitch & putt), indoor, `golf=*` ambiguous | `leisure=miniature_golf`, `golf=driving_range` (rule) | "An outdoor golf course. Mini golf and driving ranges never count." |
| `museum` | Matching, Measuring, Tentacle M, Curious Explorer | named `tourism=museum` | unnamed; `tourism=gallery` (option `galleriesCount`); Wikidata museums (P31 museum subclass) without an OSM match (low); Overture museums (low) | | "A place whose main purpose is exhibiting collections to the public." |
| `movie_theater` | Matching, Measuring, Tentacle M | `amenity=cinema` | drive-ins, open-air seasonal cinemas | | "A cinema." |
| `hospital` | Matching, Measuring, Tentacle M | `amenity=hospital` / `healthcare=hospital` | unnamed; facilities tagged clinic but named "Hospital" | `healthcare=clinic`, `amenity=doctors` | "A hospital (not a clinic or doctor's office)." |
| `library` | Matching, Measuring, Tentacle M | `amenity=library` | `access=private`, toy libraries | `amenity=public_bookcase` | "A public library." |
| `foreign_consulate` | Matching, Measuring | `office=diplomatic` + `diplomatic=consulate`/`consulate_general` (and legacy `amenity=embassy` + `diplomatic=consulate`) | `diplomatic=embassy` (counted only if option `embassiesCount`, default off); missing `country` tag | `consulate=honorary_consul`, `diplomatic=honorary_consulate` (rule) | "A foreign consulate or consulate general. Honorary consulates never count. Embassies: per this map's option." |
| `body_of_water` | Measuring, Water Weight, Seabird, photo L | named `natural=water` polygons (incl. reservoirs, basins), `natural=bay`/`strait`, named `waterway=river`/`canal` lines, sea area (from coastline) | named water < 0.1 ha; unnamed large water ≥ 10 ha | `leisure=swimming_pool`, `water=wastewater` | "Any named body of water on this map, excluding pools." One set for all uses: the Water Weight and Seabird clarifications both accept manmade water that is marked on the map |
| `coastline` | Measuring | derived (§2.3) | segments the author is unsure about (narrows near the width threshold) | | Rule definition with the room's width (1 mi / 1.6 km) |
| `international_border` | Measuring | `boundary=administrative` + `admin_level=2` land segments | disputed boundaries (`disputed=yes`) | maritime-only boundaries | "Land borders between countries. Enclaves count." |
| `admin_border_1/2` | Measuring | boundaries of game level 1/2 polygons (§1.8) | | coastline segments, map border itself unless it is a real division boundary | "Borders between [level name]s." |
| `admin_division_1..4` | Matching | polygons from §1.8 | levels with coverage gaps | | Author names each level ("canton", "district"…) |
| `landmass` | Matching | connected land components (§2.3) | islands near the merge threshold; manual split lines | | Rule definition plus the author's split decisions |
| `metro_line` | Tentacle L | `route_master` of `route=subway`/`light_rail`/`monorail` | commuter rail (S-Bahn, RER) shown as coloured lines; trams | | "Metro and light-rail lines listed on this map." |
| `street` | Matching "Street or Path", photo trace references, Grass-Toucher, Impenetrable Fog aid | `highway=*` ways usable on foot, with curated names | none by default (too many). Author chooses included highway classes | `highway=proposed/construction`, `access=private`, `area=yes` plazas (option) | "A street ends where its name changes; unnamed segments end at intersections." |
| `post_office` | Post Office curse | `amenity=post_office` | `post_office=post_partner` (option); unknown `opening_hours` (flag) | | "A post office or (option) post agency." |
| `any_transit_stop` | Quill, Hide-and-Seek-ception, Urban Explorer | every stop/station of the map's selected transit sources inside the border, **including** ones not valid as hiding stations | | | Option `onlyGameStations` (default off) |
| `bridge` | Bridge Troll (deck validation, effect aid) | `bridge=*` ways (road/rail/foot) and `man_made=bridge` areas | | culverts (`layer<0`, `bridge=culvert`) | Rule definition ("elevated structure acting as a path, road or railway") |
| `elevation` | Measuring "Sea Level" | DEM (§2.2), **required** | | | "Ground elevation from this map's elevation model. Floors in buildings and bridges are ignored." |
| `world_countries` | Distant Cuisine | global admin-0 polygons (§2.2) | | | Not clipped to the border |

Every category is built for every version. Size is a room setting, so a map
can't know which size-specific questions will be used. Builds are cheap and
sizes are bounded (§2.6).

### 1.10 Step 7 — Curation: review queues, editing, provenance

The quality of the map *is* the fairness of the game (P1). Curation is
designed as a focused review tool, not a settings page.

**Confidence signals.** Each candidate feature (stations included) carries
signals computed by the pipeline. Signal codes render through the message
catalog.

| Signal | Effect |
|---|---|
| Primary tag + name present (e.g. `tourism=museum` + `name`) | high |
| Conflicting tags (e.g. `tourism=museum` + `shop=*`), missing name | → medium (queue) |
| Lifecycle prefixes (`disused:`, `abandoned:`, `was:`), `opening_hours="closed"` | → suggest reject |
| Wikidata link whose P31 (instance of) matches the category; sitelink count | boost one level |
| Overture Places match (category match, `confidence ≥ 0.8`, ≥ 2 sources) without an OSM match | low (suggestion) |
| Size thresholds (park area, golf area, water area) | below threshold → medium |
| Duplicate cluster (same normalized name within 200 m across sources) | merge suggestion |
| Within 100 m outside the border | info only ("doesn't exist in game") |
| Station merge confidence / name disagreement (§1.6) | → station queue |

**Review queue UI (`StationCurator` queue mode with `CurationQueueItem` rows).** For each category, and for stations:

- A map plus a list sorted by impact, i.e. items closest to many valid
  stations first, because those are most likely to decide answers.
- Each item card shows the name, the proposed category, signal chips, source
  links (OSM element, Wikidata QID, Overture id), nearby existing features of
  the same category, and the station zones it touches.
- Actions: **accept**, **reject** (reason code + optional note), **edit**
  (rename, move icon, recategorize), **merge** with a nearby feature, **skip**.
  On web, keyboard shortcuts (A/R/E/M/S, arrow keys) let an author clear
  hundreds of items quickly. On phones, swipe actions.
- **Bulk actions**: select by filter (signal, tag, source, area, lasso, "all
  in this queue"), then accept or reject. Every bulk action is one undoable
  operation, and the summary shows counts per signal before applying.
- Tabs: *Queue* (medium), *Suggestions* (low; hidden from the count unless
  the author opts in), *Included*, *Excluded*. Any item can move between them.
- **Unresolved queue items are excluded** from the published set and appear
  as a warning in the validation report (§1.11). Publishing is allowed, but
  the warning names the count.

**Editing.**

- **Add manually**: tap the map, set name and category (snapping to an
  existing OSM object is optional). Required: name, point. Optional: a note
  shown in the feature sheet.
- **Rename**: changes the name used in tentacle answers, the map rules page
  and (for stations) name length.
- **Merge**: two or more features become one. The author picks the surviving
  name and icon, and the members stay in provenance. **Split** reverses a
  pipeline merge.
- **Move icon**: changes the representative point (warns if it moves more
  than 200 m or leaves the source area).
- **Recategorize**: e.g. park → excluded garden, or gallery → museum.
- Line/area features (high-speed lines, metro lines, coastline, borders,
  water, bridges) are curated at segment level with include/exclude and
  simple drawing (`GeoEdit`). The UI reuses the queue for flagged segments.

**Provenance.** Every published feature carries:

```ts
type FeatureProvenance = {
  sources: Array<{
    kind: "osm" | "gtfs" | "overture" | "wikidata" | "ourairports" | "manual";
    ref: string;                    // "osm:way/123", "transitous:ch_sbb:stop/8503000", "wd:Q12345"
    sourceVersion?: string;         // feed sha256, Overture release, OSM changeset/version
    fetchedAt: InstantString;
  }>;
  selectedBy: { ruleId: string } | { decisionId: DecisionId };
  confidence: "high" | "medium" | "low";
  signals: SignalCode[];
  decisions: DecisionId[];          // full history, newest last
};

type CurationDecision = {
  id: DecisionId;
  target: SourceRef | ManualFeatureId | StationId;
  action: "accept" | "reject" | "rename" | "move" | "merge" | "split" | "recategorize" | "add";
  value?: unknown;                  // new name, point, merge members, category…
  reason?: ReasonCode;              // from catalog, e.g. "closed_permanently", "not_public"
  note?: string;                    // author content
  by: UserId;
  at: InstantString;
};
```

- Decisions are keyed by stable source refs, so they re-apply on rebuild.
  Orphaned decisions (source feature deleted upstream) are listed for review.
- A rebuild with fresher data adds a **"new since vN" queue**: candidates
  that are new or whose tags changed since the last published version.
- Players can open provenance in game. `PoiDetailSheet` → "Why is this on the
  map?" shows source, "reviewed by the map author" or "added by hand", and
  the author's note. No reviewer identity is shown beyond "map author" unless
  the map is public and the author opted in.

### 1.11 Step 8 — Validation report and question availability

Before publishing (and on every preview build), the pipeline produces a
**validation report** that `ValidationList` shows. Each entry has the shape
`{ code, severity, params, featureRefs[], fix? }`, and its text comes from
`map.validation.<code>.title|body` in the message catalog (V2-6). Each entry
offers "show on map" and, where possible, an automatic "fix". **Errors block
publishing. Warnings must be acknowledged** in the publish dialog. Info
entries are listed.

**Question availability.** For each question in the catalog (01 §4), for each
game size and unit set, the pipeline assigns:

| State | Meaning | Player-visible effect |
|---|---|---|
| `available` | The map has data for a correct, non-trivial answer. | normal |
| `alwaysNull` | The data says the answer is always null, e.g. no aquarium inside the border, or no international border. The rules make null a valid answer that counts as answered, and the hider draws cards. | Kept by default. The question catalog shows a badge "always null on this map" plus the reason. The author can choose to disable the question instead. |
| `disabled` | The map can't produce a correct answer. Examples: the 4th division is marked "not applicable", the DEM doesn't cover part of the border (sea level), no stop patterns exist (Transit Line), or the author disabled it with a reason. | Shown greyed out in the catalog with the reason. It can't be asked, and Randomize never selects it (01 dependency). |

Checks per question family:

| Family | `alwaysNull` when | `disabled` when |
|---|---|---|
| Matching / measuring / tentacle POI categories | 0 features in the curated set | category disabled by author |
| Matching admin division N | — | level N mapped to `none` / not applicable; coverage < 50% of the land inside the border (divisions ∩ land ∩ border over land ∩ border; sea doesn't count, foreign land does — product owner decision) |
| Measuring division border 1/2, international border, coastline, high-speed line | no segment inside the border | — |
| Matching landmass | — | (never; one landmass gives "always yes", reported as info) |
| Matching street/path | — | street layer empty |
| Matching station name length | — | (never) |
| Matching transit line | — | no station has any stop pattern (all-manual stations without lines) |
| Measuring sea level | — | DEM coverage < 100% of the border |
| Tentacle metro lines (L) | 0 metro lines | — |
| Radar, thermometer, photo | — | (never) |

The availability table is frozen into the version and is shown on the map
rules page (§1.14) and in room creation.

**Validation codes.**

| Code | Severity | Condition | Suggested fix |
|---|---|---|---|
| `BORDER_INVALID` | error | self-intersecting/empty border | auto `make_valid` / redraw |
| `NO_STATIONS` | error | 0 valid stations | add transit |
| `DEM_MISSING` | error | no elevation model could be built | retry / report |
| `REVIEW_QUEUE_UNRESOLVED` | warning | N medium-confidence items not decided (they are excluded) | open queue |
| `CATEGORY_EMPTY` | warning | 0 features in a category → `alwaysNull` | add features or disable questions |
| `QUESTION_DISABLED` | info | a question is disabled (with reason) | — |
| `STATION_NAME_DUPLICATE` | warning | two valid stations share a curated name | rename |
| `STATION_NO_PATTERN` | warning | valid station served by no stop pattern (Transit Line always "no" for it; U-Turn / Data Leak can't use it) | add line or accept |
| `PATTERN_ORDER_SUSPECT` | warning | OSM PTv2 stop order inconsistent with geometry | review line |
| `OPENING_HOURS_UNKNOWN` | info | museums/post offices without parseable `opening_hours` → Curious Explorer / Post Office "open" checks become asserted | add hours |
| `STATION_OUTSIDE_BORDER` | info | source stations outside border (excluded automatically) | — |
| `STATION_NEAR_BORDER` | warning | zone circle crosses border | none needed (zone clipping, open question 2) |
| `STATION_IN_EXCLUSION` | info | station removed due to exclusion zone | — |
| `ZONE_OVERLAPS_EXCLUSION` | warning | zone overlaps exclusion | consider removing |
| `SIZE_MISMATCH` | warning | station count/area outside recommended range for author's size | — |
| `DENSE_CLUSTER` | info | > 20 stations within one zone radius | merge bus stops |
| `UNMERGED_DUPLICATES` | warning | same name ≤ 300 m apart, not merged | merge |
| `ADMIN_LEVEL_GAPS` | warning | > 10% of area without a game level-N division | adjust mapping |
| `MULTI_TIMEZONE` | info | border spans several IANA zones (opening hours evaluated per feature tz) | — |
| `STALE_SOURCE` | info | feed older than 90 days / expired calendar | refresh |
| `ORPHANED_DECISIONS` | warning | curation decisions whose source feature disappeared | review |
| `NO_BRIDGES` | warning | `bridge` set empty | **remove Curse of the Bridge Troll** (rule) — deck recommendation |
| `NO_STREET_VIEW` | warning | border intersects countries with limited Google Street View (curated list, e.g. DE) | **remove Curse of the Unguided Tourist** (rule) — deck recommendation |
| `NO_COMMERCIAL_AIRPORT` / `NO_POST_OFFICE` / `NO_MUSEUM` / `NO_WATER` | info | curse can never be cast | deck recommendation |
| `ASSERTED_ONLY_CURSE` | info | Shrewd Critic needs Google ratings the map can't hold → casting cost is always asserted | deck recommendation (optional removal) |

Deck recommendations (Bridge Troll, Unguided Tourist, Planespotter, Post
Office, Curious Explorer, Seabird, Water Weight, Shrewd Critic…) are attached
to the map version. Room creation shows them as pre-ticked "remove from deck"
suggestions (deck customization is owned by `01_game_model.md`).

### 1.12 Drafts, preview, publish, versions, sharing, forking

```mermaid
stateDiagram-v2
  [*] --> Draft
  Draft --> Draft: edit (autosave, undo/redo)
  Draft --> PreviewBuild: "Test this draft"
  PreviewBuild --> Sandbox: open sandbox room
  Sandbox --> Draft: back to editing
  Draft --> Validating: "Publish…"
  Validating --> Draft: errors
  Validating --> Published: warnings acknowledged + changelog
  Published --> Superseded: newer version published
  Published --> Deprecated: author marks wrong
  Superseded --> Deprecated
```

**Drafts.**

- One draft per map. Every edit is an operation in a persisted op log, with
  an autosave debounce of 2 s and `revision` + `updatedAt` (Instant).
- **Undo/redo** survives reloads and devices: the last 500 ops are kept.
  Bulk curation actions count as one op.
- Single editor in v1, enforced by a soft lock with "take over" (the other
  session becomes read-only). Co-editing is v2.
- The draft is never playable in a scored game.

**Validation report before publishing.** "Publish…" runs a full pipeline
build of the current draft revision (reusing cached steps, §2.4). It then
opens `PublishDialog` with:
1. the validation report (§1.11): errors block, warnings each need a tick;
2. question availability changes vs the previous version;
3. a `MapVersionDiff` covering stations added/removed/renamed/moved, feature
   count deltas per category, changed definitions/options, and changed deck
   recommendations;
4. a **required changelog note** (author content, ≤ 500 chars), shown to
   hosts whose rooms could upgrade, and in the version history.

**Preview in a sandbox room.** "Test this draft" builds preview artifacts
for the draft revision. They are tagged `preview:<hash>`, are not shareable,
and expire after 7 days. The author can then open a **sandbox room**:

- No score and no stats. Only the author's unlock is needed, notifications
  stay inside the sandbox, and the room auto-deletes after 7 days. Co-testers
  can join by link.
- The author can play both roles at once and drag a **simulated hider pin**
  and **simulated seeker pins** (or use real GPS). They can ask any question
  and see the computed proposed answer with its explanation (§4.2), as well as
  the seekers' resulting elimination. They can also cast curses to check
  casting-condition results (§5.5), switch size and units, and download the
  offline pack to test size and behaviour.
- Sandbox events are marked `sandbox: true` and never feed public map stats.
- Problems found can be fixed in the draft. "Rebuild preview" refreshes the
  sandbox in place.

**Publish.** Publishing freezes the draft into an immutable `MapVersion`
with content-addressed artifacts (reusing preview artifacts when the hash
matches) and increments `number`. The previous current version becomes
`superseded`.

**Rooms pinned to old versions.**

| Room state | Behaviour when a newer version is published |
|---|---|
| Lobby | Banner: "v5 available" with changelog + diff. The host can upgrade (players' offline packs then fetch a delta, §7.4; readiness resets for pack status only). Default stays on the pinned version (no silent change). |
| Game running / paused / between game days | **Never changes.** All answers, curse checks, disputes and replays use the pinned version, including after the game ends. |
| Version deprecated by author (e.g. found a wrong station) | Lobby rooms get a stronger banner and a recommended upgrade. Running games are not interrupted or patched mid-game; problems are handled with the existing correction/dispute flow (D5), citing the map rules page. |
| New room creation | Defaults to the latest version. Older versions can still be selected (e.g. to replay a past game), with a warning. Deprecated versions require an extra confirmation. |

**Retention.** Versions referenced by any room or game are kept forever, since
game replays need them. Unreferenced, superseded versions are
garbage-collected after 180 days. Artifacts are content-addressed, so shared
blobs survive. Deleting a map hides it from its owner's list, but versions
referenced by rooms are kept read-only (tombstoned map).

**Sharing:** `private` (owner only), `unlisted` (anyone with the link can
view the map and its rules page and use it in a room), `public` (listed in a
searchable gallery by place). Viewing a shared map, or playing in a room that
uses it, does not require unlock. **Creating a room with it, forking or
editing** does (D10, PLAN.md R2).

**Forking** copies the chosen version's inputs, including definitions and
all decisions, into a new map's draft with `forkedFrom` provenance.

**Starter maps:** curated public maps for the rules' example areas (Lower
Manhattan, Hong Kong, Greater London, Switzerland, Japan), owned by a system
account, as templates to fork.

### 1.13 Cars / on-foot mode (street termini) — feasibility

Rules (`06_experimental_game_designs/02`): no transit; zone centered on a
**street terminus** (where a street ends at an intersection or dead end); the
terminus plays the station role (its street's name for name questions).

| Aspect | Assessment |
|---|---|
| Candidate set | Nodes of the named-street graph where the street name changes, at intersections (degree ≥ 3) and dead ends (degree 1). A small city has 10k–50k; Switzerland-scale would be millions. |
| Bundle | Too big to ship as points for M/L; must be vector tiles + server queries. |
| Picking a terminus | Easy: snap hider GPS to nearest terminus via server query. |
| Elimination | Station-level elimination (§4.4) over 50k anchors is still OK client-side for S (typed arrays); for M/L do area-level only (no "N termini remaining" count). |
| Station name length / Transit Line questions | Name length → street name; Transit Line → disabled ("ignore questions that reference transit"). |
| Curses | "On transit" includes moving cars; detection by speed only. |

**Decision:** data model supports `anchorMode = "street_terminus"` and
`Station.kind = "street_terminus"`; **v1 ships transit only**, cars/on-foot is
v2 (aligns with D3 "only if cheap"). A cheap v1.5 option: "manual anchors"
(author drops anchor points by hand) works today with zero new pipeline.

---

### 1.14 Map rules page (player-readable)

Every version generates a **map rules page**. It replaces arguments about
map apps (V2-1). It is reachable from the lobby, from the in-game map
(`MapRulesView`, via the map's info button) and from every question card
("How is this computed?" deep-links to the matching section). It is built
from the bundle plus content files, so it is **available offline** (§7.4)
and always renders in the room's units.

Sections:

1. **Intro**: the author's `rulesIntro`, version number, publish date,
   changelog.
2. **Borders and exclusion zones**: map, area, exclusion zones with labels and
   time windows, and whether features inside exclusions count.
3. **Transit**: systems/feeds, modes, valid station count, and the
   searchable station list with curated names and name lengths.
4. **How answers are computed**: content-file text (message IDs) explaining
   that the app computes answers from this map, that distances are measured
   to the map icon, that features outside the border don't exist, how null
   answers work, the tie rules, that sea level is ground elevation from the
   map's DEM, the location-fix rules, and the hider override exceptions
   (§4.2).
5. **Categories**: for each category, the default definition, author
   additions, active options, feature count, a searchable list and map, and
   notable decisions (e.g. "Embassies do not count", "Zürich Kreise are the
   4th division").
6. **Divisions**: the four game levels with names and coverage.
7. **Question availability**: disabled and always-null questions with
   reasons.
8. **Curses on this map**: deck recommendations and which casting conditions
   the app checks vs which are asserted (§5.5).
9. **Data sources and attribution**: source snapshot dates (Instants rendered
   in the viewer's locale), feeds, licences/attribution texts.

## 2. Data pipeline

### 2.1 Architecture overview

```mermaid
flowchart TB
  subgraph Sources
    OSM[OSM per-region PBF extracts - Geofabrik, + daily diffs]
    LAND[osmdata.openstreetmap.de land/water polygons]
    TRS[Transitous feed catalog - feeds/*.json; files from publisher URLs]
    GTFS2[Mobility Database / Transitland - secondary]
    OA[OurAirports CSV]
    DEM[Copernicus GLO-30 DEM]
    PMB[Protomaps basemap build - pinned]
    OVT[Overture Places - suggestions]
    WD[Wikidata subset - signals]
    TZ[timezone-boundary-builder]
    WC[World admin-0 polygons]
    GB[geoBoundaries - fallback]
  end
  subgraph Pipeline["map-pipeline container (batch; osmium, GDAL/ogr2ogr, DuckDB-spatial, tippecanoe, Deno)"]
    PRE[osmium tags-filter + extract to border bbox → GeoParquet]
    GTFSP[GTFS validate + summarize → Parquet per feed version]
    AUX[airports, land, admin index, tz, signals → Parquet / FlatGeobuf]
    J1[resolve border]
    J2[stations: extract + dedup + decisions]
    J2b[stop patterns per route]
    J3[candidates per category + signals + decisions]
    J4[derived: coastline, landmass, borders, street graph]
    J5[per-station feature index + DEM sampling]
    J6[bundle writer incl. rules page data]
    J7[overlay + DEM PMTiles]
    J8[layer + streets FlatGeobuf writer]
    J9[validation report + question availability]
    J10[offline pack manifest + basemap extract]
  end
  OSM --> PRE
  LAND & OA & GB & TZ & WC & WD & OVT --> AUX
  TRS & GTFS2 --> GTFSP
  PRE & GTFSP & AUX --> J1 --> J2 --> J2b --> J3 --> J4 --> J5 --> J6
  DEM --> J5
  J4 --> J7
  J4 --> J8
  J6 & J7 & J8 --> J9 --> J10
  PMB --> J10
  J6 & J7 & J8 & J10 --> S3[(S3-compatible object storage, immutable keys)]
  S3 --> CDN[CDN with HTTP range support]
  CDN --> Clients
  CDN --> GC[GeoCompute + answer engine - TS, in game server]
```

There is **no geo database** (no PostgreSQL/PostGIS; PLAN.md R3). Map builds
are **batch jobs** in the separate `map-pipeline` container image (05). The
container reads the pieces of our filtered copy of the OSM planet that its
border touches (§2.2.1) and cuts them with `osmium`. All spatial
SQL runs in **DuckDB-spatial** over GeoParquet/FlatGeobuf files, with GDAL
for format conversion and `tippecanoe` for tiles. GTFS feeds (selected from the
Transitous catalog first and fetched from the publishers' URLs, §2.9) are downloaded, validated and summarized in the
same container. Intermediate files are cached per `(region extract date, feed
sha256)`, so rebuilds of nearby maps reuse them. Builds run as a separate
service from the realtime game server (on Railway, V2-9; details in 05), so
they never stall realtime.

Every output is a **per-map-version artifact** on object storage behind the
CDN: the bundle (loaded whole), overlay PMTiles, DEM PMTiles, and FlatGeobuf
files for large layers (streets, exact division polygons, coastline, water,
lines). Clients and the server read the FlatGeobuf files **by bbox via HTTP
range requests** (FlatGeobuf's packed R-tree), or locally from the offline
pack. For each active game, the game server loads the pinned version's bundle
and needed layers into memory, because it **computes authoritative answers
and curse conditions** from them (§4.2, §5.5). `GeoCompute` (§4.7) is the
hider-blind sibling that serves heavy, seeker-safe geometry (buffers, street
regions). Both are TypeScript modules over `@jetlag/geo`, with GEOS
(`geos-wasm`) for heavy boolean operations.

### 2.2 Sources, preprocessing, update cadence

| Layer | Source | Preprocessing | Update | Attribution |
|---|---|---|---|---|
| Basemap tiles | **Protomaps basemap** planet build (PMTiles, vector, z0–15) | host the file; each map version pins a `basemapBuild`; per-map extracts with `pmtiles extract` for offline packs | new build re-hosted monthly; old builds kept while referenced by a non-GC'd version | © OpenStreetMap contributors; Protomaps |
| Basemap fallback | Hosted provider (Protomaps API, MapTiler, Stadia, or OpenFreeMap) | none | — | per provider |
| OSM features | Our copy of the planet (§2.2.1): the weekly planet from AWS Open Data, daily diffs, filtered and cut into pieces | `osmium tags-filter` to needed tags → GeoParquet, loaded by DuckDB-spatial into narrow per-region tables (`stations`, `stops`, `routes`, `pois`, `admin_boundaries`, `water`, `rail_lines`, `bridges`, `streets`) | weekly, or daily diffs for popular regions | © OpenStreetMap contributors (ODbL) |
| Land/water polygons | osmdata.openstreetmap.de | split-polygon shapefiles → GeoParquet, queried by bbox | monthly | ODbL |
| Admin index | OSM boundary relations admin_level 2–10 | names + level + bbox → SQLite FTS5 table for the authoring search box; simplified polygons per level as FlatGeobuf | weekly | ODbL |
| Admin fallback | geoBoundaries gbOpen | on demand per country | yearly | CC BY 4.0 |
| **GTFS (primary)** | **Transitous** region files (`feeds/*.json`) as the catalog; feed zips from the **original publisher URLs** listed there | mirror region files nightly (git pull, pinned commit). Download each selected feed from its publisher URL and apply the catalog's fix flags ourselves (`gtfsclean` etc.). Validate (MobilityData gtfs-validator; report only), summarize with DuckDB: stops, routes, **stop patterns**, departures per stop per weekday, service date range, shapes (§2.9) | catalog nightly; feed refresh when an author selects/refreshes it, cached by sha256 | per source `license` object (`spdx-identifier`, `attribution-text`, `publisher`) |
| GTFS (secondary) | Mobility Database catalog / Transitland Atlas | same processing, raw feed (no Transitous fixes) | catalog nightly | per feed |
| Airports | OurAirports `airports.csv` | join to OSM by IATA; `scheduled_service` | monthly | Public domain |
| **Elevation (required)** | Copernicus DEM GLO-30 | clip to border + 2 km. Encode as Terrarium raster PMTiles at a canonical zoom (z13, ≈ 19 m/px at the equator; finer than GLO-30's 30 m) and z8–12 overviews. Sample per station min/max over each zone radius | yearly | Copernicus attribution text (DLR/Airbus/ESA) |
| Overture Places | Overture monthly release (GeoParquet) | filter categories, conflate against OSM (≤ 100 m + name similarity) → *suggestions only* | quarterly | per record |
| Wikidata | weekly filtered dump subset (items with coordinates and P31 in our category class trees) | join on OSM `wikidata=*`, unmatched items → low-confidence suggestions; sitelink count as a signal | weekly | CC0 |
| Time zones | timezone-boundary-builder | per-feature IANA tz (stations, POIs with hours) | per release | ODbL |
| World countries | Natural Earth admin-0 10m (or simplified OSM admin_level=2) | global layer for Distant Cuisine distances | yearly | Public domain |

#### 2.2.1 Our copy of the OSM planet

Geofabrik refuses connections from our Railway IPs, and a region extract is
much more than a build reads. So we keep **our own copy of the planet**,
updated daily, and builds read small **pieces** of a filtered copy from the
maps bucket. Code: `pipelines/maps/runner/src/mirror/`, keys and manifest
schema in `@jetlag/maps-protocol` (`osm-mirror.ts`).

**Bootstrap.** The newest weekly planet from "OpenStreetMap on AWS" (AWS
Open Data, anonymous): bucket `osm-planet-eu-central-1` (or
`osm-planet-us-west-2`), `planet/pbf/<yyyy>/planet-YYMMDD.osm.pbf` with a
`.md5` beside it (planet-261228: 96.7 GB). It is fetched in 256 MB ranges,
8 at a time (the host is on `PARALLEL_RANGE_HOSTS`), each retried on its
own with `If-Match`, then checked against the md5. Its sequence is the
newest daily replication state not after the PBF header's
`osmosis_replication_timestamp`. A lost volume is restored from our bucket's
copy (`osm/planet/<seq>/`) before AWS is asked.

**Daily update.** `planet.openstreetmap.org/replication/day/` (`state.txt`,
`AAA/BBB/CCC.osc.gz`; it redirects to the same AWS bucket): the diffs after
the local sequence, one request at a time, with the pipeline's User-Agent,
exponential backoff and `Retry-After`. Missed days are caught up, at most
7 diffs per `osmium apply-changes` (one daily diff takes about 0.6 GB of
memory). The diffs go to the **full** planet: a way's new nodes would be
missing from a filtered file. Every file the mirror writes carries the day
sequence and timestamp in its header.

**Filter.** `osmium tags-filter` (keeping referenced objects) by
`MIRROR_FILTER` (`mirror/filter.ts`): the union of every expression a layer
hands `tags-filter` (transit, feature categories and their `disused:`
forms, admin relations, water areas, borders, streets, rail, bridges).
`filter.test.ts` fails when a layer constant, or any expression literal in
the pipeline's source, is not covered.

**Pieces.** An adaptive quadtree of the filtered planet: a tile over
`OSM_PIECE_MAX_MB` (128 MB) is cut into its four children, down to z10, and
empty children are dropped. Each piece is an `osmium extract --strategy=smart`
(multipolygons and boundaries whole), so the pieces a frame touches, merged
(`osmium merge` drops the copies), hold everything the frame's own extract
of the planet holds. PBF, because every step of a build reads PBF with
osmium; GeoParquet would need a conversion and lose the whole relations. A
fixed grid does not fit OSM's density (a z6 tile is 1 GB in Germany and
empty at sea), and country extracts need polygons we would have to keep
and duplicate what crosses borders. `osmium extract` keeps about 4 GB of id
sets per box on the planet (node ids span the whole range in every box), so
a pass writes at most 4 boxes (`OSM_CUT_BOXES_PER_PASS`).

**Storage** (maps bucket; the newest 2 versions are kept, older ones are
deleted after `osm/current.json` names the new one):

| Key | Size (planet, projected) |
|---|---|
| `osm/planet/<seq>/planet.osm.pbf` | ≈ 97 GB |
| `osm/filtered/<seq>/filtered.osm.pbf` | ≈ 30–40 GB |
| `osm/pieces/<seq>/<z>-<x>-<y>.osm.pbf`, `manifest.json` | ≈ 35–45 GB, ≈ 400 pieces |
| `osm/current.json` | the version builds use; written last |

About 350 GB for two versions.

**Builds.** `region: "planet"` (`MIRROR_REGION`) reads `osm/current.json`
and the manifest, takes the pieces that touch the coast frame (border box
plus 50 km), downloads them 4 at a time from our bucket, checks their
sha256 and merges them. The snapshot records `osmSequence`, which is part of
the version id. A build from pieces publishes the same files as a build from
the region's extract; only the bundle differs, by the version id and
`osmSequence` (checked by `maps-pipeline selftest`, and for Monaco by hand).
Other regions still read a Geofabrik-layout extract (`GEOFABRIK_BASE`: the
fixtures, the dev stack).

**Api.** `MirrorRegionFinder` reads the same manifest from the maps bucket:
every border builds from `planet`, and the review step shows
"OpenStreetMap" and the pieces' size. Only while the bucket has no mirror,
and only with `MAP_REGIONS_GEOFABRIK_FALLBACK=1`, it asks Geofabrik's index
(the dev stack sets it).

**Where it runs.** A separate Railway cron service, `osm-mirror`: the same
image, start command `maps-pipeline osm-update`, schedule `30 1 * * *` (the
day's diff is published at about 00:20 UTC). It has the planet volume to
itself, so it never takes disk or CPU from a build, and it is billed only
while it runs. A lock file on the volume keeps a second run out (a lock
older than 20 h is taken over); Railway also skips a cron run while the
previous one runs.

**Resources.** Measured on Monaco with the day diff of 2027-01-01 (93 MB,
2.7 M nodes, 427 k ways) applied: apply 8 s and 0.63 GB, filter 39 MB to
15 MB, cut into 10 pieces 16 s, with about 4 GB of memory per box per pass.
Projected to the planet on 8 vCPU: disk peak ≈ 200 GB (the planet twice
while a diff is applied; later planet + filtered + two levels of pieces), so
a 300 GB volume; memory ≈ 17 GB in the cut (4 boxes per pass) and ≈ 5 GB
for 7 diffs, so 32 GB of headroom; bootstrap ≈ 30–45 min (97 GB download and
md5); a daily run ≈ 3–4 h (apply ≈ 1 h, filter ≈ 40 min, cut ≈ 1.5–2 h,
uploads ≈ 20 min). These are estimates until the first run on Railway
reports its `mirror.phase` timings.

### 2.3 Derived layers (rule-specific)

**Coastline** (`03_seeking/04_measuring_questions.md` + `seeking_measuring_questions_3.png`):
"land meets the ocean, a great lake, or a body of water that flows directly
into the ocean/great lake via a waterway that is never less than 1 mi / 1.6 km
across." Note the value pair: imperial 1 mi, metric 1.6 km — use the room's
unit set (two builds, both cheap).

Algorithm (per map, server job, in a local equal-distance projection per tile):
1. Water = ocean polygon (inverse of land polygons) ∪ Great Lakes (explicit
   OSM relation list) ∪ named inland water polygons intersecting a 50 km buffer
   of the border.
2. **Morphological opening** with radius w/2 (w = 1 mi or 1.6 km): erode the
   water by w/2, then dilate by w/2. Every place in the opened water is part of
   a channel at least w wide.
3. Keep connected components of the opened water that touch the ocean or a
   Great Lake. The original water polygons that intersect a kept component
   *and* connect through ≥w-wide channels are "coastal water" (this exactly
   reproduces the diagram: a bay behind a < 1 mi mouth is excluded even if
   it's > 1 mi wide inside).
4. Coastline = boundary(land) ∩ boundary(coastal water), clipped to border +
   buffer (keep features outside the border? No: rules say locations outside
   borders don't exist → clip to border).
5. The author can include/exclude segments (`coastlineEdits`). Segments
   whose narrowest channel is within ±20% of w go to the review queue
   (§1.10). This is where the rule's "consult with each other if there's
   any weirdness" happens: once, at authoring time, and recorded on the rules
   page.

**Landmass:** connected components of land polygons (from OSM coastline) ∩
border-buffer; then (rule: "if the hider is on a landmass that is entirely
surrounded by the landmass the seekers are on, it counts as a match") islands
lying in holes of a larger landmass are **merged into the parent**
(lake islands). Option: split land by rivers wider than X m
(`natural=water`+`water=river` polygons) — default off; author can also draw
manual split lines (e.g. Cape Cod canal — the rules' own example).

**International & division borders:** boundary lines of the polygons from
§1.8, minus coastline (sea boundaries are not "borders" for the measuring
question), clipped to border.

**Bridges** (`bridge` category): bridge ways/areas in the border. The count
drives the Bridge Troll deck recommendation; the geometry ships as a layer so
the seekers' composer can show the nearest bridge for the Bridge Troll effect
(§5.5).

### 2.4 Map build jobs

A publish (or a preview) enqueues a DAG of jobs. Each job is idempotent and
keyed by `hash(inputs, pipelineVersion, sourceSnapshot)`, so unchanged steps
are reused. A curation-only change re-runs only `stations`/`features` onward
and skips the downloads.

| Job | Input | Output | Typical time (L, Japan) |
|---|---|---|---|
| `resolve_border` | BorderDef, exclusions | border MultiPolygon, area | seconds |
| `stations` | transit selection, border, exclusions, decisions | station table + review candidates | 1–3 min |
| `stop_patterns` | GTFS summaries, OSM route relations, stations | patterns mapped to stations (§2.9) | 1–3 min |
| `features` | category configs, signals, decisions | curated features per category + queues | 1–3 min |
| `derived` | border, unit sets | coastline (×2 unit sets), landmass, borders, admin polygons, street graph | 2–10 min |
| `feature_index` | stations + all layers + DEM | per-station distances and elevation extrema (§2.5) | 1–5 min |
| `bundle` | all above | bundle file (incl. rules page data, availability) | seconds |
| `tiles` | polygons/lines, DEM | overlay PMTiles (z4–z14), DEM PMTiles | 2–10 min |
| `validate` | everything | validation report + question availability (§1.11) | seconds |
| `pack` | artifacts, pinned basemap build | basemap extract per maxzoom, pack manifest with hashes (§7.4) | 2–15 min |

Progress is streamed to the editor over the existing realtime channel. Failures
show the failed step with a retry button and a log id. Job records carry
`startedAt` / `finishedAt` as Instants.

### 2.5 Storage formats

| Artifact | Format | Contents | Client usage |
|---|---|---|---|
| **Basemap** | PMTiles (Protomaps planet, vector MVT) on S3 + CDN | streets, labels, water, landuse | rendered by MapLibre via `pmtiles://` |
| **Map bundle** | single file: canonical JSON (column-oriented tables, integer coordinates), gzip; content-addressed URL. The manifest records the encoding, so a binary encoding can be added later (decided 2026-12-23, as built in MAP-01) | border, exclusions, stations (curated name, `nameLength`, tz), routes and **stop patterns** (§2.9), curated features per category (id, curated name, representative point, `opening_hours`, tz, provenance ref), **per-station feature index**, category definitions/options (content keys + author text), question availability, validation summary, deck recommendations, rules page data, attribution | loaded fully into memory in a Web Worker (clients) and in the answer engine (server); drives markers, station-level elimination, proposed answers, curse checks, the rules page |
| **Overlay tiles** | PMTiles (MVT) per map version | admin division polygons (levels 1–4, with ids), division borders, international borders, coastline, landmass ids, water bodies, high-speed lines, metro lines, exclusion zones | rendered as layers only. Tiles are clipped and simplified, so exact geometry always comes from the layer FlatGeobuf files below |
| **Streets** | per-map-version FlatGeobuf (`streets.fgb`, named ways clipped to border + buffer, spatially indexed) on the CDN, read by bbox via HTTP range requests; basemap roads for display | street graph: ways with curated names and street ids (§4.2.2) | Street matching, Grass-Toucher checks; client (from pack or by range read) and server read the same file |
| **Layer geometry** | per-map-version FlatGeobuf per line/area layer (divisions 1–4, borders, coastline, water, high-speed lines, metro lines) | exact geometry (1 m simplification; the same file feeds answers and elimination, so both agree) | answers, elimination drawing, strict view, `GeoCompute`; read by bbox (range requests online, local file from the offline pack) |
| **DEM** | per-map clipped Terrarium PMTiles (raster), canonical zoom z13 + overviews | ground elevation | **required**: sea-level answers (server + hider client), seekers' sea-level constraint, contour shading; per-station min/max of abs(elevation) in the feature index |

**Per-station feature index** (key idea; makes elimination cheap and exact
enough on phones without heavy polygons). For each station `s` and each
line/area layer `L`, store distances from `s` to `L` computed in the map
pipeline (DuckDB-spatial candidate search by bbox, exact geodesic distance with
GeographicLib):

```ts
type StationFeatureIndex = {
  // distance (m) from station icon to nearest feature of the layer, + id
  nearest: Record<LayerKey, { d: number; id: FeatureId } | null>;
  // for polygon layers: all features within R_MAX (= 1.5 * 1 km zone = 1.5 km, covers
  // Prosperous Home on L metric) with signed distance (negative = inside)
  near: Record<AdminLevelKey | "landmass", Array<{ id: FeatureId; d: number }>>;
  // for distance-to-line layers: also the max distance to the layer over the disk is
  // bounded by d + r (1-Lipschitz); store nothing extra.
  elev: { center: number; minR: number[]; maxR: number[] }; // per supported radius
};
// LayerKey = coastline | international_border | admin_border_1 | admin_border_2
//          | high_speed_line | body_of_water | metro_line:<id> ...
```

Point POI layers are not indexed — the client computes k-nearest from the POI
points directly (KD-tree, `kdbush`/`geokdbush`).

### 2.6 Size budgets

Targets (compressed, over the wire). Measured numbers to be filled in during
the prototype; these are design budgets with rough estimates:

| Item | S (≈80 stations, 150 km²) | M (≈400 stations, 1,500 km²) | L (Switzerland ≈1,800) | L (Japan ≈8,500) |
|---|---|---|---|---|
| Stations + routes | < 20 KB | < 80 KB | ≈ 300 KB | ≈ 1.2 MB |
| POIs (all categories) | < 50 KB | ≈ 200 KB | ≈ 1 MB | ≈ 3 MB (cap) |
| Stop patterns + shapes (§2.9) | < 20 KB | ≈ 100 KB | ≈ 400 KB | ≈ 1.5 MB |
| Feature index | < 10 KB | ≈ 50 KB | ≈ 250 KB | ≈ 1.2 MB |
| **Bundle total** | **< 150 KB** | **< 500 KB** | **< 2.5 MB** | **< 8 MB** |
| Layer FlatGeobuf + street graph | ≈ 2 MB | ≈ 8 MB | ≈ 25 MB | ≈ 60 MB |
| DEM PMTiles (z8–13) | ≈ 1 MB | ≈ 5 MB | ≈ 30 MB | ≈ 80 MB |
| Overlay PMTiles (z4–14) | ≈ 1 MB | ≈ 5 MB | ≈ 20 MB | ≈ 60 MB |
| **Offline game data total** (§7.4, required) | **< 5 MB** | **≈ 20 MB** | **≈ 80 MB** | **≈ 210 MB** |
| Basemap offline pack | z0–15: ≈ 20–60 MB | z0–15: ≈ 80–250 MB | z0–14: ≈ 300–600 MB | z0–12 + on-demand detail: ≈ 500 MB–1 GB |

Rules for staying within budget: POI categories capped at 20k features per map
(over the cap → author must filter, e.g. mountains by prominence); coordinates
quantized to 1e-6° (≈ 10 cm) and delta-encoded; names deduplicated in a string
table. The bundle is downloaded once per version and cached (immutable).

### 2.7 Attribution

Licensing questions are out of scope for now (V2-12). Attribution is still
shown, because it costs nothing and is required by the OSM attribution
guidelines and the Transitous usage policy.

- The map UI always shows `MapAttribution` ("© OpenStreetMap contributors",
  Protomaps, feed attribution texts for the active map, and Copernicus for
  elevation). A tap opens the full attribution sheet listing every entry in
  `MapVersion.attribution`. The same list appears in the map rules page
  (§1.14).
- Per-feed licence metadata from Transitous / MDB is stored with the feed
  version, so attribution text is available. Licence-based blocking
  (e.g. "no redistribution" feeds on public maps) is **not** enforced in v1
  and is recorded as a future concern only.
- We never call Google APIs or store Google content.

### 2.8 Base map provider and self-hosting

**Recommendation:** self-host the Protomaps planet PMTiles on our
S3-compatible storage behind a CDN supporting HTTP range requests (on Railway
buckets per V2-9, with the CDN choice owned by 05). Clients read tiles directly with the `pmtiles`
protocol — no tile server process, cost ≈ storage of ~120 GB + egress. A
small proxy can serve `z/x/y` URLs for clients that
cannot do range requests well (fallback for MapLibre Native versions without
PMTiles, and for MapLibre offline regions which want z/x/y templates).

Until the planet file is mirrored, the pipeline cuts each version's extract
from `build.protomaps.com`, which keeps only the last week of daily builds.
A draft therefore pins no build: the pipeline takes the newest one listed at
`build-metadata.protomaps.dev/builds.json` at build time, and a pinned build
that answers 404 is replaced the same way. The build used is recorded in the
version's `sourceSnapshot.basemapBuild`, and the extract is stored with the
version, so the version stays reproducible without the build.

Style: our own MapLibre style built from `@protomaps/basemaps` flavours (light
and dark) with muted colours so game overlays dominate; fonts (glyph PBFs) and
sprites self-hosted. Language of labels follows the user locale with `name`
fallback.

Fallback: a hosted provider configured by environment variable for staging or
if CDN egress becomes a concern.

---

### 2.9 Transit data: Transitous as catalog, bundled stop patterns (V2-10)

**What Transitous is (researched December 2026).** Transitous
(transitous.org, `github.com/public-transport/transitous`) is a
community-run public transport routing service built on **MOTIS 2**, over an
open catalog of GTFS / GTFS-RT / SIRI / GBFS feeds.

- **Catalog format.** One JSON region file per ISO 3166-1 country or ISO
  3166-2 subdivision in `feeds/`, with `maintainers` and `sources`. A source
  `type` is `mobility-database` (`mdb-id`), `transitland-atlas` (Onestop
  ID), `http`/`ftp` (`url`), or `url` (realtime/shared mobility, with
  `spec: gtfs-rt | siri | siri-json | gbfs`). Options include `fix`,
  `drop-shapes`, `use-gtfsclean`, `skip` + `skip-reason`, `url-override`,
  `http-options` and `extend-calendar`.
- **Licence metadata.** Each source has a `license` object with
  `spdx-identifier`, `url`, `publisher`, `publisher-url` and
  `attribution-text`.
- **Bulk data.** Transitous also publishes processed static feeds at
  `api.transitous.org/gtfs/`. We do **not** download from there (05 §16.2:
  respect their bandwidth); we fetch from the publishers directly.
- **API usage policy.** The MOTIS 2 API is at `https://api.transitous.org/api/`
  (OpenAPI spec). It is meant for **open-source, non-commercial** projects
  that are light on resources. It requires a `User-Agent` with app name,
  version and contact (or `Referer` for browser apps). More than about 720
  requests per 24 h on `/plan`, `/one-to-many` or `/one-to-all` counts as
  heavy use and needs coordination. Commercial use is not allowed. It asks
  for a visible link to its sources page and OSM attribution. Staging and
  internal endpoints must not be used.

**Decision.**

1. **Transitous is the primary GTFS feed *catalog*** for the pipeline
   (05 §16.2 is canonical). Nightly `catalog-sync` pins a commit of the
   region files. Each selected source is downloaded from the **original
   publisher's URL** listed in the catalog (its `http`/`ftp` URL, or the URL
   resolved via its MDB/Transitland reference), not from Transitous's API or
   GTFS mirror. One fetch per feed version, cached by sha256. We apply the
   catalog's fix flags ourselves (`use-gtfsclean`, `fix`, `drop-shapes`).
   Mobility Database and
   Transitland are **secondary catalogs** for operators that Transitous
   doesn't list. **OSM route relations** remain a first-class source
   alongside (§1.5). We contribute missing feeds upstream as region-file PRs
   where we find them (goodwill, and it fixes the data for everyone).
2. **No runtime calls to the public Transitous/MOTIS API in production.**
   (An optional self-hosted MOTIS `transit-router` on Railway is a v1.x
   option, 05 §16.2.) Every game rule
   that needs transit structure is answered from the **map bundle**, because:
   - *determinism*: answers must be reproducible from the pinned version
     (P3), but a live routing API changes with every nightly import and with
     realtime delays;
   - *offline*: trains and tunnels are exactly where Transit Line, U-Turn
     and Data Leak happen (V2-5);
   - *policy*: the usage policy excludes commercial use and caps heavy use.
     Our product's commercial status is not decided (open question), and a
     game with several active rooms would quickly exceed "light".
3. A possible later use, **opt-in and non-authoritative**: realtime "where is
   my train" hints for seekers choosing their trip pattern, served by our own
   self-hosted MOTIS (05 §16.2), never by clients calling the public API. It
   is not in v1.

**Deriving stations, lines and stop patterns.**

| Concept | Derivation |
|---|---|
| Station | Stop dedup → curated station (§1.6). Every source stop id maps to at most one station (`memberRefs`). |
| Line (route) | GTFS `routes` (short/long name, colour, `route_type` → mode) merged with OSM `route_master` by `ref`/`network`/name similarity. Curated name and colour. |
| Stop pattern | For each GTFS route and direction: the distinct ordered sequences of `stop_id` over its trips. Each sequence becomes a pattern. Stops where both `pickup_type` and `drop_off_type` are 1 (no service) are kept as **pass-through** entries, not stops. Stop ids are mapped to stations, and consecutive duplicates (two platforms of one station) are collapsed. Each pattern stores: ordered `[{stationId, stops: boolean}]`, shape (GTFS `shapes.txt` or OSM route geometry, simplified 5 m), trip count, weekday bitmask, service date range (`Temporal.PlainDate` strings), headsign, and route id. For OSM-only lines, each PTv2 route relation variant (`route=*` with ordered `stop` roles) is a pattern without timetable fields. |
| Pattern dedup | Patterns that are sub-sequences of a busier pattern on the same route are kept (express vs local), because Transit Line answers depend on the exact stops. |

Bundle size: patterns are encoded as station-index arrays with delta-encoded
shapes, ≈ 0.5–1.5 MB for Japan scale (§2.6).

**How the rules use it (all offline, all from the pinned version):**

| Rule | Data used |
|---|---|
| Matching **Transit Line** (§4.2) | The seekers pick their current trip pattern in the composer. The app suggests patterns whose shape lies within 100 m of the seekers' recent trail and matches its direction of travel, preferring patterns that run on today's weekday. The answer is a stop-membership test. This replaces the rules' "screenshot all stations". |
| **U-Turn** "next station" (§5.5) | The next entry with `stops: true` after the seekers' projected position along the confirmed pattern's shape. |
| **Data Leak** route + destination | The seekers' declaration is a picker over (pattern, destination station). Compliance hints compare the trail to the pattern shape. |
| **Express Route** "end of a line" | The last stop of the pattern. |
| **Time Trap** pass-through (§5.6) | Pattern shapes and stop lists through the trapped station. |
| Transit-line layer, station detail ("served by") | Patterns per station. |

Timetable-dependent conditions, like U-Turn's "served by another form of
transit in the next 0.5/1 h", stay **asserted** in v1. The station sheet
shows which other routes serve that station as a hint. A per-room timetable
pack (stop times for the scheduled game days) is a possible v1.x addition
(open question).

## 3. In-game map

### 3.1 Layers

Layer ids below are code identifiers. Their display names in `LayerToggle`
and legends come from the message catalog (`map.layer.<id>`, V2-6), and
category layers use the category's catalog name.

| Layer id | Content | Source |
|---|---|---|
| `basemap` | streets, labels, water | Protomaps PMTiles |
| `border` | map border + outside dimmed | bundle |
| `exclusions` | hatched red exclusion zones | bundle |
| `stations` | valid stations (dots; name labels from z12) | bundle |
| `transitLines` | route lines coloured by route colour (toggle) | overlay |
| `pois:<category>` | POI markers per category (icons) | bundle |
| `adminDivisions:<1..4>` | division outlines + names | overlay |
| `borders` | international / level-1 / level-2 border lines | overlay |
| `coastline`, `water`, `highSpeed`, `metroLines`, `landmass` | per category | overlay |
| `players:self` | own position, accuracy halo | local GPS |
| `players:team` | teammates' positions + trails | realtime |
| `players:seekers` | seekers' positions + trails (hider only) | realtime |
| `hider:zone` | own hiding zone circle + station (hider only) | server (hider channel) |
| `hider:spot` | hiding spot pin (hider only; endgame) | server (hider channel) |
| `hider:candidates` | candidate zones preview during hiding period (hider only) | local |
| `questions` | geometry of each asked question (§4) | public question log |
| `elimination` | eliminated-area mask + remaining-station highlight | geo-engine (client) |
| `annotations` | seekers' drawn notes (seekers only) | seeker-team channel |
| `timeTraps` | Time Trap stations with current value | public card events |
| `revealed` | Move original station (+ its old zone), reversed tracker hider position (Untethered Spirit) | public reveal events |
| `curseAids` | e.g. Blind Wanderer ring, Plagued Word no-ask circles, Rewind "return here" pin, Mediocre Travel Agent destination | public curse events |
| `scale`, `compass`, `attribution` | map chrome | — |

`LayerToggle` groups them: **Game** (stations, zones, questions, elimination,
traps), **Places** (POI categories — the categories relevant to the question
being composed auto-enable), **Divisions & borders**, **Players**, **My notes**.

### 3.2 Visibility per role and phase

Legend: ✔ visible, — not visible/not sent, (r) only when revealed by rules.

| Layer / datum | Hider: hiding period | Hider: seeking & end game | Seekers: hiding period | Seekers: seeking & end game | Everyone: run over |
|---|---|---|---|---|---|
| Map data (border, stations, POIs, divisions) | ✔ | ✔ | ✔ | ✔ | ✔ |
| Hider own live location & trail | ✔ (local) | ✔ | — | — / (r) Untethered Spirit reverses the tracker from the moment it is cast (01 E-44) | ✔ replay (subject to 05 location retention) |
| Hider station & zone | ✔ (tentative pick) | ✔ | — | — / (r) Move reveals *original* station; (r) a correct Curse of the Long Shot guess reveals the current station | ✔ |
| Hiding spot | — | ✔ (from end game) | — | — | ✔ |
| Seekers' live locations & trails | ✔ (tracker on during hiding period, rules) | ✔ (— while Untethered Spirit reverses the tracker, 01 Q-RULE-21) | ✔ own side | ✔ own side | ✔ replay |
| Candidate station preview & reachability hints | ✔ | ✔ (for Move) | — | — | — |
| Question geometry & answers | — (none yet) | ✔ (plus "what seekers can deduce" view) | — | ✔ | ✔ |
| Elimination shading | — | ✔ (seekers' view, read-only toggle) | — | ✔ | ✔ with truth overlay |
| Seekers' annotations | — | — | ✔ | ✔ | ✔ (optional share at run end) |
| Proposed answer + explanation and its inputs (hider fix, distances) | — | ✔ (hider only) | — | answer value only | ✔ full `AnswerComputation` in run review |
| Seekers' own-side explanation (their nearest feature, distance) | — | ✔ (seekers' view) | — | ✔ | ✔ |
| Map rules page | ✔ | ✔ | ✔ | ✔ | ✔ |
| Time Traps | ✔ | ✔ | ✔ (public) | ✔ (public) | ✔ |
| Curse aids | — | ✔ | — | ✔ | ✔ |

During the **hiding period**: seekers see the full map (stations, POIs,
divisions) to plan, their own positions, and a countdown; no hider info. The
hider sees seekers (tracker), all stations, their tentative station pick, and
can preview zones and the relevant POIs around candidates.

### 3.3 Hider's "seekers' view"

The hider can toggle `LayerToggle` ("Seekers' view" item) to see exactly the elimination the
seekers' client would compute (same `geo-engine`, same public inputs; never
includes seekers' private annotations). This helps the hider anticipate,
e.g., "only 4 stations remain; Move now?". It's computed on the hider client
from public data, so no extra privacy risk.

### 3.4 Server-side privacy enforcement

Data **never shipped to a seeker client** (unless a rule reveal applies: D6
plus a correct Curse of the Long Shot guess, which reveals the hider's station
— 01 §9, PLAN.md R7):

1. Hider live location samples, trail, accuracy, speed, "on transit"
   inference, battery.
2. Hider station id, zone center, zone radius *changes not yet public*
   (Tiny Home / Prosperous Home radii are public card effects — the radius is
   public, the center isn't).
3. Hiding spot.
4. Proposed answers' inputs and any hider-location-derived number (distances, nearest POI,
   "within zone" flags, casting-condition evaluations).
5. Hider's candidate previews, hider notes, hider's Move target.
6. Derived timestamps that leak position, e.g. "hider entered zone at 12:31"
   or "end game auto-detected" (unless `announceEndGameToSeekers` is on).
7. Hider's GPS in uploaded media (EXIF stripped server-side on upload for all
   media; brief D6).

Mechanics:

- **Channel separation:** realtime topics are per audience:
  `game/{id}/public`, `game/{id}/team/{teamId}`, `game/{id}/hider-private`
  (only current hider team members subscribed). Location fan-out is
  server-side: seekers' samples are published to `team/{seekers}` and to
  `hider-private`; hider samples go to `hider-private` only (or to `public` while
  Untethered Spirit's tracker reversal is active — from cast until run end —
  and to everyone at run end).
- **Serializer allow-lists:** every outbound DTO is produced by an
  audience-aware serializer (`toSeekerDTO`, `toHiderDTO`) with explicit field
  lists; there is no generic "send the entity" path. Contract tests assert that
  for every event type, the seeker serialization contains none of the
  forbidden fields (property-based test feeding random game states).
- **Geo endpoints for seekers are hider-blind:** `GeoCompute` (§4.7) is a
  pure function module with no access to the game state store; it takes only
  map version + public inputs. Code ownership/lint rule: the module may not
  import game-state repositories.
- **Push notifications** to seekers never contain hider-derived numbers (e.g.
  "End game has started" yes; "hider is 400 m away" never). See D6.
- **Reveal events** (Move, Untethered Spirit, correct Long Shot guess, run
  end) are explicit, logged
  events; the serializer checks the reveal ledger before including a hider
  field.

---

## 4. Question geometry and elimination

### 4.1 What the hider's possible location is

- The hider is somewhere in their **hiding zone**: a circle of radius *r*
  around their chosen **valid station** (S/M ¼ mi or 500 m; L ½ mi or 1 km;
  ×0.5 under Tiny Home, ×1.5 under Prosperous Home — both public card
  effects), clipped to the map border and minus exclusion zones.
- Questions are about the hider's **location at the time of answering**, not
  the zone (`05_radar_questions.md` states this explicitly for radar; matching,
  measuring, thermometer and tentacle are phrased about "you" the same way).
  Exception: **Transit Line** and **Station Name's Length** are about the
  hider's *station*; **photo** questions are about the zone/station.
- **The hider moves within the zone between questions** until the end game.
  So constraint Cᵢ holds for the location at time tᵢ, not for all times.

Therefore the correct seeker-side model is **station-level**:

> Station *s* is a **candidate** iff for every location constraint Cᵢ asked in
> the current zone epoch, `zone(s) ∩ Cᵢ ≠ ∅`, and every station constraint
> holds for *s*.

and the **possible area** shown is the union of the zones of candidate
stations. Note this is *not* `⋃ zone(s) ∩ C₁ ∩ C₂ …` — that stricter
intersection is only valid if the hider hasn't moved. We show it as an
optional secondary tint, "where the hider was when answering" per question,
and as the real constraint once the **end game** has started (the hider is
then fixed at the hiding spot, so all constraints asked *after* end game start
intersect; except under Curse of the Untethered Spirit, where the hider may
move within the zone again).

**Zone epoch:** a Move powerup starts a new epoch (new station). Constraints
from the old epoch no longer constrain the new station; the old station
becomes known (revealed) and is drawn as `revealed`. Seekers can keep old
constraints visible as faded history.

**Implicit constraints** (seeker-known, applied automatically, toggleable):

| Event | Constraint |
|---|---|
| End game announced (only when room setting `announceEndGameToSeekers` is on; default off — 01 Q-RULE-5) | at that moment, some seeker position p (off transit) lies in the zone → candidates = stations with `dist(s, p_k) ≤ r` for any seeker k (using their sample at the announcement time) |
| Bridge Troll cast | all seekers ≥ S1/M5/L30 mi or S2/M10/L50 km from hider at cast time → hider outside those circles (location constraint) |
| Long Shot cast | seekers within S2/M5/L50 mi or S3/M8/L80 km of hider; wrong guess → that station eliminated; correct → only that station |
| Landline / Freewheeler cast | seekers ≥ S2/M5/L50 mi or S4/M8/L80 km |
| Blind Wanderer cast | seekers ≥ S2/M6/L20 mi or S4/M12/L30 km |
| Plagued Word cast | seekers ≥ S1/M3/L25 mi or S2/M6/L40 km |
| U-Turn cast | seekers' next station N is further from the hider than the seekers' position p → hider in the half-plane closer to p than to N (thermometer-like bisector) |
| Mediocre Travel Agent | the destination is further from hider than seekers' current position → same bisector construction |
| Distant Cuisine | hider is at a restaurant within the zone (no geometry) |
| Seekers physically clear a zone | manual "cleared" mark (annotation) |

Rule-derived constraints are only applied if the condition is one the rules
make the hider verify (they're in the card's public casting cost); each is a
distinct `Constraint` with a source event, so the seekers can toggle any of
them off.

**Trickster curse and hider-asserted answers:** the hider may lie on one of
the next three questions. Constraints answered under an active Trickster
window get a `possiblyFalse` flag, and so do answers marked `hiderAsserted`
(no usable location fix, §4.2.3). The engine computes elimination with them
(default view) and lets seekers disable each one. The `ConstraintList` shows
a warning badge. All other answers are exact (§4.2), so their constraints are
not flagged.

### 4.2 Authoritative answer computation (V2-1)

The server computes the answer to every radar, thermometer, matching,
measuring and tentacle question from the **pinned map version**, the **hider's
location fix**, and the **seekers' fixes/pins recorded in the question**. The
hider reviews the proposed answer and sends it (§4.2.3). Photo questions stay
human.

#### 4.2.1 Inputs, determinism, common rules

| Input | Definition |
|---|---|
| Map version `V` | Bundle, layers, DEM and street graph of the room's pinned version. |
| Hider point `H` | The fix of the hider team's `isLocationAnchor` member **at the time of answering** (rules: radar "your location at the time of answering"). The answer intent carries the fix the hider device used: `{lat, lon, accuracyM, fixAt}` with `fixAt` an Instant. During the end game, `H` is the recorded **hiding spot** (with Untethered Spirit: the anchor's fix again). |
| Fix acceptance | **Canonical constants (used by 01, 03, 04, 05):** `FIX_MAX_AGE = PT60S`, `FIX_MAX_ACCURACY = 50 m`. A fix is **usable** if its accuracy is ≤ `FIX_MAX_ACCURACY` and `fixAt` is ≤ `FIX_MAX_AGE` before the use instant (for answers, the Send tap that creates the intent; 01 §8.6). Device clock skew is corrected with the server-provided offset (05), and the server checks that `fixAt` is not more than 2 min before receipt for online sends (a transport sanity check, not a usability threshold). An offline-queued answer (§7.4) is accepted if its fix was usable when the answer was created. They are fixed constants, not room settings. If no usable fix exists, the location is **unavailable** → hider-asserted path (§4.2.3). |
| Seeker anchor `A` | The asking seeker's fix at ask time, included in the ask intent (same usability rule; the composer refreshes or blocks). There is no free pin: questions say "of me". On a device without location (e.g. a desktop browser), the seeker may place a **manual anchor**. It is flagged and shown to the hider as "manual position" (open question). |
| Thermometer `S`, `E` | Fixes recorded by the app at start and at "send". The app enforces geodesic `dist(S, E) ≥` the chosen distance before sending. |
| Hider station `σ` | The locked station (01 §3.3). The seekers' station for name length `σA` is chosen in the composer; it defaults to the valid station nearest `A`. |
| Distances | `@jetlag/geo`: coordinates quantized to 1e-7°, geodesic WGS84 (GeographicLib `Inverse`). Point-to-polyline/polygon distance is the minimum geodesic distance to any segment, found by projecting into an azimuthal-equidistant frame centred on the query point and refining the nearest candidate geodesically (exact to < 1 mm for segments < 50 km; long segments are densified in the pipeline). Inside a polygon the distance is 0. Distances are compared after rounding to **integer centimetres**. |
| Feature sets | Curated features of `V` only. Point categories use representative points. Features outside the border don't exist (§1.9). |
| Ties | Two features at equal rounded distance: the one with the lower stable feature id wins (documented on the rules page). Equal distances in comparisons: see the per-question rule. |
| Boundaries | A point within 0.5 m of a shared division/landmass boundary belongs to the polygon with the lower stable id. |
| Null | Null when the relevant feature set is empty inside the border (rules). Null counts as answered and the hider draws cards (01). |
| Record | The server stores an `AnswerComputation`: inputs (fix ids, anchor, version, `geoAlgoVersion`), intermediate values (distances, feature ids, elevations), and the result. It is **hider-private until run end**, then revealed in the run review for transparency. Only the answer value is public during the run. |

#### 4.2.2 Per-question computation

| Question | Computation | Answer | Edge cases |
|---|---|---|---|
| **Radar** distance `D` (room value set, or "choose" any `D > 0`) | `d = dist(A, H)` | **yes** iff `d ≤ D` ("within" is inclusive), else **no** | never null |
| **Thermometer** | `dS = dist(S, H)`, `dE = dist(E, H)`, with `H` at answer time | **hotter** iff `dE < dS`; otherwise **colder** (rules: "Otherwise, you are colder", so equal → colder) | never null |
| **Matching — POI category K** (commercial airport, mountain, park, amusement park, zoo, aquarium, golf course, museum, movie theater, hospital, library, consulate) | `nA = nearest_K(A)`, `nH = nearest_K(H)` over representative points, with tie rule | **yes** iff `nA = nH`, else **no** | `K` empty → **null** |
| **Matching — admin division N (1–4)** | `DA = division_N(A)`, `DH = division_N(H)` by point-in-polygon on exact geometry | both present: **yes** iff equal. Exactly one present: **no**. Neither present: **null** | level not applicable → question `disabled` (§1.11) |
| **Matching — landmass** | `LA`, `LH` = landmass containing the point (enclosed islands merged into the parent, author split lines applied). A point on water (ferry, pier, bridge) snaps to the nearest landmass | **yes** iff equal | — |
| **Matching — street or path** | Street graph from the curated `street` layer. A named street is a maximal connected set of ways with the same curated name (a name change ends it). An unnamed street is a way portion between intersections. `sA`, `sH` = nearest street to each point | **yes** iff same street id | ties by stable id |
| **Matching — station name length** | `σ.nameLength` vs `σA.nameLength`. Grapheme count of the curated name, spaces and hyphens included, precomputed in the pipeline | **yes** iff equal | — |
| **Matching — transit line** (seekers on moving transit) | Seekers select pattern `π` (§2.9). Then check `σ ∈ {stations of π with stops: true}`. Pass-through entries don't count (rules: express trains that don't stop → "no") | **yes** / **no** | whole pattern vs remaining stops: open question. "On moving transit" is asserted by seekers, with the on-transit heuristic as a hint |
| **Measuring — point categories** (commercial airport, rail station, mountain, park, amusement park, zoo, aquarium, golf course, museum, movie theater, hospital, library, consulate) | `dA = dist(A, nearest_K(A))`, `dH = dist(H, nearest_K(H))` | **closer** iff `dH ≤ dA`; otherwise **further** (equal → closer, per 01 Q-RULE-10, which is canonical) | `K` empty → **null** |
| **Measuring — line/area layers** (high-speed line, international border, 1st/2nd division border, coastline, body of water) | Same as above with point-to-geometry distance. Body of water: 0 inside a water polygon. Coastline uses the room's width variant (1 mi / 1.6 km) | same | layer empty in border → **null** |
| **Measuring — sea level** | `e(P)` = ground elevation from `V`'s DEM at the canonical zoom, bilinear interpolation, rounded to 0.1 m. **The phone barometer and GNSS altitude are not used**: the DEM is deterministic, identical for both sides, and available offline | **closer** to sea level iff `abs(e(H)) ≤ abs(e(A))`; otherwise **further** (equal → closer, 01 Q-RULE-10) | floors and bridges are ignored (stated in the definition) |
| **Tentacle** category K, radius `R` (museums/libraries/movie theaters/hospitals 1 mi / 2 km; metro lines/zoos/aquariums/amusement parks 15 mi / 25 km) | If `dist(A, H) > R` → **not within reach**. Else `T = {f ∈ K : dist(A, f) ≤ R}` (metro lines: distance to line geometry). Answer `argmin_{f ∈ T} dist(H, f)` with tie rule | the **named feature** (curated name), or **not within reach** | `T` empty while `H` within `R` → **null**. Overall-nearest feature outside `R`: open question 6 |
| **Photo** | — | human | — |

Randomize replaces the question with another `available` (or `alwaysNull`)
question and the same computation runs. Veto skips computation.

#### 4.2.3 What the hider sees and can do

1. A question arrives. The **hider device computes the proposed answer
   locally** (same `@jetlag/geo` code, pack data, own current fix), so it
   appears instantly and works offline. The server computes in parallel,
   from the latest server-held fix, as a cross-check.
2. `AnswerControls` shows the **proposed answer pre-selected and locked**,
   plus an `AnswerExplanationVisual` mini-map: the hider's own position and
   accuracy halo, the seekers' anchor (or S/E pins), the relevant features
   (both nearest features, the Voronoi edge, the radar circle, the iso-line,
   the tentacle circle and sectors), the distances in room units, and "based
   on your location at 18:11:03 (±8 m)". A "How is this computed?" link opens
   the map rules section.
3. While the sheet is open, the answer **recomputes live** as the hider moves.
   If it flips, a notice explains why ("you are now closer to Kunsthaus than
   to Museum Rietberg"). If the decision margin is smaller than the fix
   accuracy, a **close-call** note appears. It is informational only, because
   the fix is the referee.
4. **Send** creates an answer intent with the fix used, the client result and
   `geoAlgoVersion`. The server recomputes from the same fix and `V`. If they
   match, it is accepted. On a mismatch (version skew or a bug), the server
   result wins, the hider is told, and the event is logged for investigation.
5. **Overrides are only possible when:**
   - **Curse of the Trickster** is active and unused: a "Lie" control unlocks
     any other valid answer value (another named feature for tentacles). The
     server records `lied: true` as hider-private. Seekers already treat
     answers in the Trickster window as `possiblyFalse` (§4.1).
   - **Location unavailable** (no usable fix): the hider picks an answer
     manually. It is recorded as `hiderAsserted`. Seekers see the badge
     "answered without a location fix", and their constraint is marked
     `possiblyFalse` and can be toggled off. Repeated asserted answers are
     highlighted in the run review.
   - **Photo** questions (human, unchanged).
   There is no "I think the map is wrong" override. Data disputes go through
   the correction/dispute flow (D5) after the fact, citing the rules page.
6. Seekers receive only the answer value (and the feature name for
   tentacles). Their own explanation (their nearest feature, their distance,
   their elevation) is computed **on the seeker client from seeker-known
   inputs**. The hider's numbers stay hider-private until run end.

### 4.3 Constraint types and geometry (seeker side)

The seekers know `V`, `A` (or `S`/`E`), the question parameters and the
answer. Each answer defines the exact region where `H` was at answer time.
All distances come from the room's unit value set (P5) and use the same
`@jetlag/geo` functions as §4.2, so seeker geometry and server answers agree
by construction.

| Question | Answer | Location constraint (region containing `H`) | Drawn as |
|---|---|---|---|
| **Radar** | yes / no | yes: geodesic disk(A, D). no: complement | `QuestionGeometryOverlay` (radar), matching `seeking_radar_questions.png` |
| **Thermometer** | hotter / colder | hotter: {x : d(x,E) < d(x,S)}. colder: {x : d(x,E) ≥ d(x,S)}. The boundary is the geodesic perpendicular bisector | arrow S→E, dashed bisector, shaded losing side (`seeking_thermometer_questions.png`) |
| **Matching — POI category** | yes / no / null | `P* = nearest_K(A)` (computed by the seeker client, same tie rule). yes: Voronoi cell of P* among all features of K. no: complement | Voronoi edges + highlighted cell (`seeking_matching_questions.png`) |
| **Matching — admin division** | yes / no / null | yes: D(A). no: border minus D(A) (and if A is in no division: the union of all divisions). null: the area outside all divisions, or nothing if A is in one | division outline |
| **Matching — landmass** | yes / no | yes: L(A). no: complement | landmass fill |
| **Matching — street or path** | yes / no | yes: the Voronoi region of street s(A) among streets (from `GeoCompute` or the local street file, §4.7). no: complement | drawn near candidates only |
| **Matching — transit line** | yes / no | **station constraint**: yes → candidates ∩ stops(π). no → candidates minus stops(π) | stops highlighted along the line |
| **Matching — station name length** | yes / no | **station constraint**: `nameLength(s) = σA.nameLength` (yes) or ≠ (no) | — |
| **Measuring — features/layers** | closer / further / null | `dA` as computed by the seeker client. closer: {x : dist(x, K) ≤ dA} = closed buffer of K (ties → closer, 01 Q-RULE-10). further: complement | iso-line at distance dA around all features (`seeking_measuring_questions_1/2.png`) |
| **Measuring — sea level** | closer / further | closer: {x : abs(e(x)) ≤ abs(e(A))}. further: complement, from the same DEM | contour shading |
| **Tentacle** | feature P / not within reach / null | P: disk(A, R) ∩ Voronoi cell of P among T. not within reach: complement of disk(A, R) | circle with Voronoi sectors, chosen sector highlighted (`seeking_tentacle_questions.png`) |
| **Photo** | photo / cannot answer | no geometry. Seekers can attach the photo to stations ("matches" / "doesn't match") as a manual station constraint | thumbnail pinned on stations |
| **Veto / randomized** | — | veto: none. randomized: the replacement question's constraint | — |

Notes:

- There is no per-question "agreed list" any more: the feature set is the
  map's curated set, which both sides can inspect on the rules page.
- Rendering boundaries follow the tie rules of §4.2.1. Measure-zero
  differences don't affect station elimination (§4.4).
- `possiblyFalse` constraints (Trickster window, hider-asserted) are drawn
  hatched and can be toggled.

### 4.4 Station-level elimination algorithm (seeker client, Web Worker)

Elimination is now **exact** against the map data (V2-1). It still uses only
seeker-known inputs (P2): the public question log with answers, the seekers'
own anchors, public card events, seeker annotations, and `V`.

For each candidate station s with current zone radius r (Tiny Home /
Prosperous Home applied), with the zone clipped per open question 2, each
location constraint is classified as `inside`, `outside` (eliminate) or
`partial`, in two stages:

**Stage 1: closed-form bounds** (fast, decides most stations):

| Constraint | Test (c = station icon) |
|---|---|
| Radar yes, disk(A,D) | outside iff dist(c,A) − r > D |
| Radar no | outside iff dist(c,A) + r ≤ D |
| Thermometer | signed distance δ from c to the bisector. outside iff δ is on the losing side and \|δ\| > r |
| Matching POI yes (P*) | outside iff dist(c,P*) − dist(c, nearest other) > 2r |
| Matching POI no | outside iff dist(c, nearest other) − dist(c,P*) > 2r |
| Matching admin / landmass yes (D) | outside iff D ∉ index.near[level] or signed distance > r |
| Matching admin / landmass no | outside iff the station's division is D and signed distance < −r |
| Measuring closer (dA) | f = distance-to-layer, which is 1-Lipschitz. outside iff f(c) − r > dA |
| Measuring further | outside iff f(c) + r ≤ dA |
| Tentacle answer P | outside iff dist(c,A) − r > R, or the Voronoi test restricted to T |
| Tentacle not within reach | outside iff dist(c,A) + r ≤ R |
| Sea level closer/further | from per-station min/max of abs(e) over the disk (feature index, exact over the DEM cells covering the disk). outside iff min > abs(e(A)) (closer) / max ≤ abs(e(A)) (further) |
| Station constraints | direct set membership |

**Stage 2: exact test** for stations left `partial` by a constraint where the
bound is not tight (Voronoi, division and buffer constraints). The worker
computes `zone(s) ∩ region ≠ ∅` with exact geometry: the 128-vertex geodesic
disk intersected with the constraint polygon (Voronoi cell, division polygon,
or buffer from §4.7), using `polyclip-ts`. Only stations within one radius of
the region boundary need this, typically a few dozen per question.

A station is a **candidate** iff no non-toggled constraint of the current zone
epoch classifies it as `outside`, and all station constraints hold. With k-d
trees and the feature index, a full recompute over 8,500 stations × 30
constraints is < 50 ms for stage 1 and < 200 ms for stage 2 in a worker. It
is incremental: each new constraint only filters the surviving set.

Output: `remainingStations: StationId[]`, the per-station reason for
elimination (which question eliminated it, shown in `StationDetailSheet`),
and counts ("214 of 8,512 stations remain"). Reason texts are message IDs
with parameters.

### 4.5 Area rendering (elimination mask)

1. **Candidate zones union:** union of disks (64-vertex geodesic polygons) of
   remaining stations, computed in the worker with `polyclip-ts` (Turf v7's
   boolean engine) using spatial bucketing (union per grid cell, then merge),
   clipped to border, minus exclusions. ~8,500 disks: first union ≈ 0.5–1.5 s
   on mid-range phones; later updates are incremental (only removing disks →
   recompute touched buckets).
2. **Elimination mask** = border − candidate union, drawn as a single fill
   layer (dark, 45% opacity) above the basemap and below labels/markers. One
   polygon avoids overlapping-transparency artefacts.
3. **Per-question geometry** (circles, bisectors, Voronoi edges, iso-lines) is
   drawn as line layers on top, colour-coded per question, toggleable from the
   `QuestionHistory` (tap a question → highlight its geometry).
4. **Strict view** (optional; automatic after end game start only when
   `announceEndGameToSeekers` is on, because otherwise seekers aren't told): intersect the
   candidate union with the exact constraint regions; needs exact geometry for
   polygon constraints (division polygons from the layer FlatGeobuf files;
   buffers from GeoCompute §4.7).
5. Before any question has been asked the mask is just "outside the border".

Geometry notes: thermometer bisector built as a densified great circle (points
every 1 km) closed along the map bbox; circles are geodesic; all boolean ops in
lon/lat with densified edges (error < 1 m at ≤ 1 km edge length, negligible vs
GPS error). Maps crossing the antimeridian are out of scope for v1 (open question 6).

### 4.6 Manual annotations (seekers)

- Tools (`AnnotationToolbar`): pin with note, freehand line, polygon,
  "eliminate area" polygon, "focus area" polygon, text label, measure distance
  (ruler, in room units), and per-station marks: *cleared*, *eliminated*,
  *suspect*, *photo match/mismatch*.
- "Eliminate area" polygons and station marks become **manual constraints** in
  the engine (toggleable, clearly styled as manual).
- Shared live among all seekers via the seeker team channel; stored
  server-side as seeker-private data (never sent to the hider during the run;
  optionally shared in the post-run review).
- Offline: annotations are created as ops with client ids, shown as "pending
  sync", and merged on reconnect (§7.4).
- Paper-map export: "Download printable map" (PDF/PNG of border + stations +
  current shading) for seekers who like the rules' printed-map approach.

### 4.7 Where things are computed

| Computation | Where | Inputs |
|---|---|---|
| **Authoritative answers** (§4.2) and **casting-cost checks** (§5.5) | **Game server, answer engine module**, hider-private | `V` + hider fixes / hiding spot + public question parameters + seeker fixes |
| Proposed answer preview, live recompute, offline answering | **Hider client** (same `@jetlag/geo` code, pack data) | the hider's own fix + cached question + `V` |
| Station-level elimination, union mask, Voronoi, radar/thermometer, seeker-side explanations | **Seeker client** (`@jetlag/geo` in a Web Worker) | `V` + public question log + public card events + seeker annotations + seekers' own fixes |
| Heavy seeker-safe geometry: exact buffers around complex lines (coastline, borders, water), street Voronoi, DEM contours | **`GeoCompute`** (server; also runs on device from the offline pack, just slower), hider-blind, stateless, cached by `(mapVersion, layer, distance in cm)` | `V` + public parameters only |
| The same, for the hider's "seekers' view" | hider client | same public inputs |

The answer engine and `GeoCompute` are separate modules. `GeoCompute` has no
access to game state (lint rule + unit test asserting no game-state
dependency injection). The answer engine's outputs go only to hider-private
channels, except the final answer value, which is published through the
normal question event with its explicit visibility declaration (01 §9).

### 4.8 Answer explanations per question (hider view)

Examples of the `AnswerExplanationVisual` text. All of it is rendered from message
templates (V2-6) in room units:

| Question | Explanation shown with the locked proposed answer |
|---|---|
| Radar | "You are **0.31 mi** from the seekers → **YES** (within ½ mi)." Circle around the seekers, your dot inside. |
| Thermometer | "Start 4.2 km, end 3.1 km from you → **HOTTER**." Bisector drawn. |
| Matching POI | "Your nearest zoo: **Zürich Zoo** (2.1 km). Seekers' nearest: **Zürich Zoo** → **YES**." Voronoi edge shown. |
| Matching admin / landmass | "You: Kreis 4. Seekers: Kreis 5 → **NO**." |
| Matching street | "Your nearest street: Langstrasse. Seekers': Langstrasse → **YES**." |
| Matching station name length | "Your station **Zürich HB** = 9 characters. Theirs **Stadelhofen** = 11 → **NO**." |
| Matching transit line | "The seekers' S8 towards Winterthur stops at your station → **YES**." Stop list shown. |
| Measuring | "Seekers 3.4 km from the coastline, you 1.2 km → **CLOSER**." |
| Measuring sea level | "Ground elevation (map DEM): you 412.3 m, seekers 398.0 m → **FURTHER** from sea level." |
| Tentacle | "You are within 2 km of the seekers. Nearest listed museum: **Kunsthaus** (350 m)." Or "→ **NOT WITHIN REACH**". |
| Photo | Reminder of the photo spec, and that "cannot answer" is valid when the subject doesn't exist in the zone. For "visible from transit station" questions, a link to navigate to your station. |

In the run review, both sides can open every question's full
`AnswerComputation` (§4.2.1).

## 5. Hider tools

### 5.1 Picking the station (end of hiding period)

- During the hiding period, `StationPicker` shows valid stations with a
  "nearest to me" list and lets the hider tentatively pick one (changeable).
  Selecting a station shows its zone circle (correct radius for size/unit set)
  and relevant POIs.
- At the end of the hiding period the server locks the station (state
  machine owned by 01 §3.3 / E-1):
  - if the hider declared one → the last declared station is locked; if the
    hider's GPS is > 150 m from it, the hider (only) gets a warning;
  - if none was declared → the confirm-station sheet (03 G21) lists valid
    stations ranked by distance from the hider's GPS and the hider declares
    one ("wherever you are is your zone", `04_hiding/02`). Seeking starts on
    time, but seekers can't ask until the station is declared (max 5 min,
    then seekers may ask and the hider answers from their current position).
    No auto-lock.
  - If GPS is > 300 m from every valid station, flag "unusual lock" in the
    audit log (visible in post-run review).
- The member who confirms the station becomes the team's `isLocationAnchor`
  (01 E-17): their device's fixes are "the hider's location" for answers, zone
  warnings, end-game detection, curse-cost checks and Untethered Spirit
  publishing. Any hider-team member can switch the anchor later (logged).
- Move powerup: the same picker with the Move timer (S10/M20/L60 min); the
  previous station becomes public; constraints reset (new epoch).

### 5.2 Hiding spot (end game)

- When end game starts, the server records the hider's current GPS as the
  **hiding spot** (rule: final the moment the end game starts). The hider can
  refine the pin by ≤ 30 m to correct GPS error (logged). The correction
  distance is still open (V2-13, open question 4). The hiding spot is `H` for
  all end-game answers (§4.2.1).
- Helper: distance to the nearest walkable way in the map's `street` layer
  (rule: within 10 ft / 3 m of a marked path or road "on the map app", which
  is this map). Informative only, because GPS error is far larger than 3 m.
- Warning if the hider moves > 20 m from the spot during end game (unless
  Untethered Spirit is active: then the warning is "leaving zone" only).

### 5.3 Zone warnings

- Leaving zone: when `dist(hider, station) > r − max(accuracy, 25 m)` show a
  yellow "near edge" banner; beyond r a red banner + haptic + local
  notification. Uses current radius (Tiny Home / Prosperous Home).
- Native: register an OS geofence (iOS region monitoring / Android Geofencing
  API) on the zone (radius ≥ 200 m is fine for both), so exits are detected
  in background with low battery cost.
- Exclusion overlap: entering an exclusion zone triggers a red warning.
- **Suppressed during pauses and rest periods** (the rules allow leaving the
  zone during rest); on resume, a "return to your paused position" helper
  shows distance to the pause position.

### 5.4 End game detection (server-side)

Rule: end game begins when seekers are inside the zone *and* no longer on
transit (`01_quickstart/09_the_end_game.md`). 01 §2.4 is canonical: the
**server starts the end game automatically** when the condition holds; this
section defines the geometry and the on/off-transit classifier it uses.

Server check (hider-private): any human seeker with a usable fix
(§4.2.1) and `dist(seeker, station) ≤ r`, classified not-on-transit for
≥ `PT30S` (debounce, 01 Q-RULE-28), where not-on-transit
= speed < 2.5 m/s (median over last 60 s) and not within 30 m of a transit line
geometry while moving > 5 m/s, or the seeker device's activity recognition
says walking/still (native). → The server appends `EndGameDetected` +
`EndGameStarted{source: 'computed'}`; the hiding spot is the anchor's latest
usable fix. The hider gets a push + in-app `Banner` (actions: confirm or
correct the spot once, 01 Q-RULE-33). No confirmation is needed to start the
end game. If seeker fixes are missing or stale, the hider declares it
manually (flagged); the hider may also declare early. Seekers learn nothing
(no event, banner or push) unless `announceEndGameToSeekers` is on (default
off, 01 Q-RULE-5).

### 5.5 Curse conditions computed from the map

When the hider opens a curse in the cast flow, its casting conditions are
evaluated against the pinned version, the hider's fix and the seekers' latest
usable fixes. The evaluation runs locally on the hider device (so the
checklist works offline as a preview) and is confirmed by the server on
receipt; the cast itself is online-only (01 §8.6). `CurseCastFlow` shows a
`ChecklistItem` per condition with three states:

- **C (computable):** ✔ or ✘ from data. A computed ✘ **blocks casting**. The
  same override exceptions as answers apply: if a required fix is unusable
  the condition falls back to asserted and is flagged.
- **P (partly computable):** the app computes the geometric part and shows
  it. The rest is asserted by the hider (e.g. "off transit"), with the
  on-transit heuristic as a hint.
- **A (asserted):** honor system (D5), with evidence in the feed.

"Seekers must be…" conditions use **every seeker on the seeker side with a
usable fix**. Seekers without one make the condition P, with a warning that
names who is missing. Effect conditions that the seekers must satisfy when
asking (e.g. Grass-Toucher, Blind Wanderer, Rewind, Plagued Word) are checked
by the **seekers' composer** against seeker-known data, which blocks or warns
before sending. They are re-checked by the server against the ask intent's
anchor. All values come from the room's unit set.

| Curse | Condition | Status | How |
|---|---|---|---|
| Bridge Troll | cast: seekers ≥ S1/M5/L30 mi · S2/M10/L50 km from hider | **C** | min geodesic distance seeker→H |
|  | effect: next question asked from under a bridge | P | composer shows nearest `bridge` feature and distance; "under" asserted |
| Water Weight | cast: seekers within 1,000 ft / 300 m of a body of water | **C** | distance to curated `body_of_water` (0 inside polygons) |
| U-Turn | cast: seekers heading the wrong way: next station further from hider than seekers | P→C | pattern suggested from trail and confirmed by hider or seekers (the rules allow asking). Then next station N = next `stops: true` entry. C: `dist(N,H) > dist(seekers,H)` |
|  | effect: N served by another form of transit in the next S/M 0.5 h, L 1 h | A | routes serving N shown as hint (no timetable in v1, §2.9) |
| Mediocre Travel Agent | destination within S/M ¼ mi · 0.5 km, L ½ mi · 1 km of seekers, and further from hider than the seekers' position | **C** | hider picks destination on a map that highlights the valid ring segment |
|  | seekers not on transit; destination publicly accessible | A | heuristic hint |
| Unguided Tourist | Street View location within 500 ft / 150 m of seekers | **C** | distance from seekers to the chosen point |
|  | seekers outside | A | — |
| Distant Cuisine | cast: hider at a single-country restaurant in zone | A | — |
|  | effect: country distance | **C** | geodesic distance from H to the nearest point of the country polygon (`world_countries`, unclipped). The seekers' candidate restaurant country is measured from their position on their own client |
| Urban Explorer | effect: no questions on transit or in a station | P | composer checks station areas (`public_transport=station` / platform polygons) + on-transit heuristic |
| Right Turn | — | A | — |
| Long Shot | cast: seekers within S2/M5/L50 mi · S3/M8/L80 km | **C** | distance |
|  | guess correctness | **C** | station id equality |
| Landline / Freewheeler | cast: seekers ≥ S2/M5/L50 mi · S4/M8/L80 km | **C** | distance |
|  | Freewheeler effect: questions asked on moving transit | P | heuristic |
| Blind Wanderer | cast: seekers ≥ S2/M6/L20 mi · S4/M12/L30 km | **C** | distance |
|  | effect: next question ≥ S1/M3/L10 mi · S2/M5/L15 km from position at cast | **C** | composer (seeker side) |
| Plagued Word | cast: seekers ≥ S1/M3/L25 mi · S2/M6/L40 km | **C** | distance |
|  | effect: no-ask circles (S¼/M1/L5 mi · S0.5/M2/L8 km) for S1/M1/L2 h (game clock) | **C** | composer (seeker side) |
| Planespotter | seekers within 10 mi / 15 km of a commercial airport | **C** | distance to `commercial_airport` |
| Post Office | seekers within 0.5 mi / 1 km of a post office | **C** | distance to `post_office` |
|  | open for the next hour | P | curated `opening_hours` evaluated with `opening_hours` lib for the interval [now, now + PT1H] as `Temporal.ZonedDateTime` in the feature's tz. Unknown hours → A |
| Curious Explorer | seekers within 0.5 mi / 1 km of a museum open ≥ 1 h | **C** / P | distance C, hours P (as Post Office) |
|  | off-transit | A | heuristic hint |
| Seabird | seekers within 0.5 mi / 1 km of a body of water (natural or manmade, per clarification) | **C** | distance to `body_of_water` |
|  | off-transit | A | heuristic hint |
| Quill | seekers ≥ 500 ft / 150 m from any transit station | **C** | distance to `any_transit_stop` (per-map definition, §1.9) |
| Hide-and-Seek-ception | seekers ≥ 1,000 ft / 300 m from a transit station | **C** | same |
|  | off-transit | A | heuristic hint |
| Grass-Toucher | cast: hider ≥ 250 ft / 75 m from any named street | **C** | distance to `street` ways with a curated name |
|  | effect: next question asked ≥ 250 ft / 75 m from a named street | **C** | composer (seeker side) + server re-check on ask |
| Shrewd Critic | 4.3★ location within 500 ft / 150 m | **A** | the map holds no ratings (deck recommendation `ASSERTED_ONLY_CURSE`) |
| Tiny Home | hider within half the radius of the station | **C** | `dist(H, σ) ≤ r/2`; new radius applied to zone & warnings |
| Prosperous Home | — | — | radius ×1.5 applied |
| Rewind | cast: last question asked during end game | **C** | game state |
|  | effect: ask from the exact place of the last question | **C** | composer checks distance to the recorded anchor ≤ max(25 m, fix accuracy) (01 §10, product owner decision; a manual pin counts as 25 m) |
| Strider | hider's on-foot distance over 30 min | P | trail length (hider-private) with walking segments by speed/activity. Value sent to seekers when cast (the card makes it public). Seekers' collective distance tracker |
| Express Route | effect: can't disembark unless at end of line | P | end of line from the confirmed pattern |
| Data Leak | effect: declare route & destination when boarding | **C** (format) / P (compliance) | picker over bundled patterns + destination station. Compliance hint compares trail to pattern |
| Time Trap | placement on a valid station | **C** | — |
|  | pass-through | P | §5.6 |
| Impenetrable Fog | — | A | intersections of named streets can be highlighted as an aid |
| Untethered Spirit | tracker reversed | — | turns on hider location publishing to seekers from cast until run end (and stops sending seekers' locations to the hider, 01 Q-RULE-21). Free movement in the zone applies once end game starts (01 E-44) |
| All other curses (Zoologist, Luxury Car, Cairn, Egg Partner, …) | physical | A | evidence in feed |

### 5.6 Time Traps (expansion)

- Placement: `StationPicker` (timeTrap) lets the hider pick any **valid station**
  (rule: stations that are valid hiding zones). Becomes public immediately
  (`timeTraps` layer for everyone) with its value growing every S15/M30/L60
  min by S4/M6/L10 min, measured on the **hider clock** (01 §3.1, §3.6: frozen
  during pauses, rest, Move windows and overdue questions).
- "Visit or pass through" detection hint (rule: traveling along a transit line
  that physically passes through the station — rail line for train stations,
  same side of road for bus stops): server checks seeker trails for
  (a) a sample within 100 m of the station icon, or (b) a trail segment that
  matches a route shape passing the station (GTFS `shapes.txt` or OSM route
  geometry; for buses also side of road via stop point direction). Produces a
  prompt to the **hider** ("Seekers likely passed through Oerlikon — claim
  Time Trap?") and the seekers are notified only once the hider claims it;
  either side can dispute via the normal correction flow (D5).

---

## 6. Live location

### 6.1 Sampling by state

| State | Seekers (publish to seekers' team + hider) | Hider (server-only, hider-private) |
|---|---|---|
| Lobby / pre-run | off | off |
| 10-min handover before a run | off (optional preview "share now") | off |
| Hiding period | foreground 5 s / background: distance filter 30 m, max 30 s | 15 s or 50 m (for station pick & previews) |
| Seeking | foreground 5 s; background distance filter 25 m, max 20 s; on detected transit 10 s | 30 s or 25 m; geofence for zone exits |
| End game | 3 s foreground / 10 s background (hider watches them approach) | 60 s (stationary at spot) |
| Move window | seekers frozen: 60 s | 15 s |
| Pause / rest period | **not sampled, not broadcast**; last position shown with "paused" badge | not sampled |
| Run over / game over | off | off |

Untethered Spirit active (any phase after cast): hider sampled at 5 s and
published to seekers; seekers' samples no longer forwarded to the hider.

The server tells clients the current sampling profile (part of game state) so
all platforms agree; clients never decide based on local timers alone.

Every sample is a `LocationFix` (V2-4: Instants as ISO strings on the wire):

```ts
type LocationFix = {
  id: FixId;                 // client-generated, idempotent upload
  lat: number; lon: number;  // WGS84, quantized to 1e-7° before any game computation
  accuracyM: number;
  speedMps?: number; headingDeg?: number;
  activity?: "still" | "walking" | "running" | "vehicle" | "unknown"; // native activity recognition
  fixAt: string;             // Temporal.Instant from the device, corrected by the server clock offset
  receivedAt?: string;       // Temporal.Instant set by the server
  source: "gnss" | "fused" | "network" | "manual";
  // device altitude is deliberately not used by any game rule (sea level uses the DEM, §4.2.2)
};
```

Answers and curse checks reference fixes by `id` (§4.2.1), so every computed
result can be traced back to the exact sample.

### 6.2 Battery strategy

- Native iOS (18+, *When In Use* only, 05 §8.1): `CLLocationUpdate.liveUpdates()`
  while a `CLBackgroundActivitySession` and the run Live Activity are held for
  the active run (blue location indicator); live configuration and distance
  filter per profile (best accuracy only in end game for seekers, else ~10 m);
  no region monitoring or significant-change service (both would need
  *Always*). After a force-quit the server's gap detection marks the player
  stale and pushes "tap to resume".
- Native Android: foreground service (type `location`, while-in-use
  permission only) with persistent notification ("Jet Lag game: sharing your location"), Fused Location Provider
  with priority by profile (`HIGH_ACCURACY` end game, `BALANCED_POWER` else),
  batching (`setMaxUpdateDelayMillis`) in background; Activity Recognition for
  still/walking/in-vehicle.
- Web: `navigator.geolocation.watchPosition` while the tab is open; optional
  Screen Wake Lock in end game; clear UI that background sharing needs the app.
- Uploads batched (≤ 1 per 5 s, or immediately on end-game-relevant changes),
  small binary payloads, sent over the existing realtime connection; queued
  offline and flushed with original timestamps (late samples go to trails, not
  to "current position").
- Battery level shared within one's own side (teammates) to anticipate
  dropouts; never sent across sides.

### 6.3 Display

- `PlayerMarker`: avatar initial / team colour, heading arrow when moving,
  accuracy halo (radius = reported accuracy), "on transit" badge (heuristic).
- **Staleness:** fresh ≤ 30 s (solid), stale 30 s–3 min (faded + "1 min ago"),
  lost > 3 min (grey hollow + "last seen 12:04"), paused (pause icon).
  These are display tiers only; whether a fix may feed a computed answer or
  condition is decided by `FIX_MAX_AGE`/`FIX_MAX_ACCURACY` (§4.2.1).
- **Trails:** `PlayerTrail` polyline, last 2 h by default (full run in
  history), fading with age; simplified (Douglas-Peucker 5 m) for rendering.
  Seekers' trails visible to the hider (full run) and to seekers; hider trail
  only to the hider until run end. Raw samples are deleted per 05 §8.2
  (default 72 h after game end), so post-game replay is bounded by that
  retention.
- Thermometer/radar anchors snap to the asking seeker's latest usable sample
  (`FIX_MAX_AGE`, `FIX_MAX_ACCURACY`, §4.2.1); if none, the composer asks to
  refresh before sending.

### 6.4 Pauses and rest periods

When the server enters a pause or rest period, it broadcasts the state change
and stops forwarding any location; clients stop sampling (native: stop
updates, remove geofences). Positions at pause time are stored (each player's
own pause position is visible only to that player and their side) to support
the rule that everyone resumes from the same spot. Rest periods allow leaving
the zone: hider warnings are suppressed until resume.

---

## 7. Rendering technology

### 7.1 Library choice

**Decision: MapLibre GL JS (v5) is the single map renderer on every platform**
(V2-1: one map stack). It sits behind the `MapSurface` abstraction in
`@jetlag/map` (05). The design-system component `MapView` (04) renders
through `MapSurface`, and screens never touch MapLibre directly. Background
location, geofences and offline file access come from native modules, not
from the map.

05 recommends **Svelte 5 + SvelteKit 3 + Capacitor 9** (05 §1.3, pending
product-owner confirmation):

| Surface | Hosting |
|---|---|
| Web | GL JS in the SvelteKit SPA |
| iOS / Android | GL JS in the app's single WKWebView / Android WebView, the same code as web. Pack files are served by the shell's scheme handler with Range support (05 §4.6, §7.4 here). |

*Fallback if React Native + Expo were chosen:* GL JS inside an embedded web
surface (Expo DOM component or `react-native-webview` hosting `@jetlag/map`)
with pack files via `expo-file-system`. MapLibre Native would **not** be
used, because it would be a second renderer (V2-1).

Spike S1 (8.5k stations, elimination polygons and 12 live markers at
≥ 50 fps on a Pixel 6a / iPhone 12) applies to both hosting surfaces. If S1
fails, the fallback is a native MapLibre view with the same style spec for
the in-game map on mobile only. That is two renderers, which needs product
owner sign-off (open question).

All layers use one **MapLibre style spec**, the PMTiles basemap, overlay
tiles and GeoJSON sources. Layer ids are code identifiers. Layer *names*
shown in `LayerToggle` and legends come from the message catalog (§10).

Rejected: Google Maps SDK (can't render our own open basemap and data under
its ToS, no PMTiles), Mapbox (licence/cost), Leaflet (raster-first, poor
performance with thousands of dynamic features).

### 7.2 Geometry stack

| Need | Library |
|---|---|
| Distances, bearings, geodesic circles | `geographiclib-geodesic` (all game-relevant distances: answers, curse checks, elimination; §4.2.1) + Turf only for display helpers |
| Boolean ops (union, difference, intersect) | `polyclip-ts` (Turf v7 engine) — robust for disk unions |
| Buffers of lines (client fallback) | JSTS (`BufferOp`) only for small geometries; large ones via GeoCompute |
| Spatial index | `kdbush` + `geokdbush` (k-nearest on sphere), `flatbush` for bboxes |
| Point-in-polygon | `@turf/boolean-point-in-polygon` with flatbush prefilter |
| Voronoi on sphere | compute planar Voronoi in a local azimuthal equidistant projection centered on the seekers' anchor (`d3-delaunay`), densify, clip; accurate for regions ≤ a few hundred km |
| Polylabel (POI icon) | `polylabel` (pipeline, 1 m precision) |
| Opening hours | `opening_hours` evaluated against `Temporal.ZonedDateTime` in the feature's tz (client + server, same version) |
| Server | No database geometry: `@jetlag/geo` for answers, curse checks and elimination, GEOS via `geos-wasm` for heavy buffers/unions in `GeoCompute`; `flatgeobuf` JS reader for bbox range reads. Pipeline: DuckDB-spatial (GEOS inside), GDAL, osmium, tippecanoe |

`geo-engine` (`@jetlag/geo`) is a pure TS package (no DOM), used in a Web
Worker on web and inside the shells' webviews, and on the server. Golden tests
compare TS results with GEOS/DuckDB-spatial results on fixtures.

### 7.3 Performance

- Stations: one GeoJSON source (8,500 points) with `circle` layer + `symbol`
  labels from z12; remaining/eliminated as feature-state (no source rebuild on
  every elimination update).
- POIs: one source per category, symbol layer with sprite icons, collision
  enabled; categories off by default except those relevant to the open
  question.
- Zones for "all stations" preview: one union polygon, not 8,500 circles.
- Players: small GeoJSON source updated at most 2×/s (coalesced), animated
  interpolation between samples.
- Worker: bundle parsing, k-d trees, elimination, unions run off the UI thread
  (Web Worker on web and in the shells' webviews).
- Target: 60 fps pan/zoom on a 2021 mid-range Android with Japan map loaded,
  elimination update < 300 ms.

### 7.4 Offline map packs (v1, V2-5)

Signal is often poor (trains, tunnels, rural Switzerland/Japan). An offline
pack holds **the whole player map**, so every map feature except the server's
confirmation works without a connection.

**Pack contents**

| Part | Contents | Size (see §2.6) | Requirement |
|---|---|---|---|
| **Game data** | map bundle (stations, patterns, curated features, feature index, rules page data, availability), all layer FlatGeobuf files (whole files, not range reads), street graph, overlay PMTiles z4–14, DEM PMTiles, `world_countries`, style JSON, sprites, glyph ranges for the map's scripts, and the message catalog + content files for the player's locale | S < 5 MB · M ≈ 15 MB · L ≈ 40–100 MB | **Required** before a player can mark themselves ready |
| **Basemap** | `pmtiles extract` of the pinned `basemapBuild` for the border bbox + 2 km buffer, maxzoom by size (S/M z15, L z14; Japan-scale L z13 + z14–15 for a chosen area, e.g. around the hider's candidate zones) | §2.6 | Room setting `offlineBasemap: "required" \| "recommended" (default) \| "off"` |

**Lobby flow** (screens owned by 03):

- On joining a room, an `OfflinePackManager` card shows, for example,
  "Greater Zürich v5 · game data 18 MB (required) · basemap 210 MB
  (recommended)". The estimate comes from `MapVersion.artifacts.sizes`, and
  free space is checked (`navigator.storage.estimate()` / native free
  space).
- Download options: Wi-Fi only (default on cellular), progress, pause/resume.
  Downloads are chunked HTTP range requests, and each chunk is verified
  against the manifest's sha256. Native downloads continue in the
  background.
- The lobby readiness board (03) shows each player's pack status (none /
  downloading x% / game data ready / complete), without contents. The host
  can't start while a player lacks game data, unless they force-start
  through an explicit confirmation (that player then streams online).
- If the host changes the pinned version in the lobby, players fetch a delta
  (below) and readiness resets for pack status only.

**Storage management** (`OfflinePackManager` in settings):

- Lists packs per map version with size, the rooms using them and last use.
  Delete per pack or per part (keep game data, drop basemap).
- Auto-cleanup: a pack not referenced by any lobby, running or scheduled room
  is offered for deletion 7 days after its last game ends, and deleted
  silently after 30 days if the OS signals low storage.
- Web: request `navigator.storage.persist()`. Store files in OPFS and indexes
  in IndexedDB. A Service Worker caches style, sprites, glyphs and app
  assets.
- iOS: app support directory, excluded from iCloud backup. Android:
  app-specific storage. Native file access is through the Capacitor bridge
  (`bridge.packs`, 05 §4.6). The basemap is
  read by the `pmtiles` JS custom protocol through a range-read API; spike S2
  verifies this inside the webview/DOM surface.

**Delta updates**

- The pack manifest lists every file with its sha256 and content-addressed
  URL. Upgrading v4 → v5 downloads only files whose hash changed. Game data
  files are small and replaced whole.
- The basemap is pinned per map version, so most upgrades reuse it
  unchanged. When `basemapBuild` changes, the pipeline publishes a
  **basemap delta** (a PMTiles archive with only added/changed tiles plus a
  tombstone list) between the two builds, clipped to the map. The client
  stores it as an overlay archive consulted before the base. Once deltas
  exceed 30% of the base, the client re-downloads (compaction) on Wi-Fi.
- Pack integrity is re-verified lazily (hash on read for game data, a
  per-chunk check during idle time for the basemap).

**Behaviour on poor or no connectivity (map features)**

| Feature | Offline behaviour |
|---|---|
| Seekers' elimination, constraint list, station counts | Fully local (pack + cached public log). New answers apply when received. |
| Question composer | Works. The ask intent (with anchor fix) goes to the outbox with an idempotency key. The feed shows **"not yet sent"** prominently, and the answer deadline starts when the server receives it (R9). |
| Hider's proposed answer | Computed locally from the cached question and own fix (§4.2.3). The answer is queued with the fix used and the server recomputes on receipt. The deadline is judged by receipt time (R9), so a red **"answer not delivered"** banner shows with a timer. |
| Curse casting checks | Evaluated locally as a preview; casting itself is online-only (01 §8.6), so [Cast] is disabled offline. Online, the server re-checks on receipt; if its check differs (e.g. newer seeker fixes it already had), the cast is rejected with the reason and the card stays in the hand. |
| Seeker positions on the hider's map / teammates on the seekers' map | Last known position with age and staleness tier (§6.3). Banner "connection lost since 12:04". Trails show gaps. |
| Own location | Fixes keep being recorded with `fixAt` and are uploaded on reconnect as trail history (never as "current"). |
| Annotations | Created as ops with client-generated ids, shown as "pending sync", and merged on reconnect (last-writer-wins per annotation, deletes as tombstones). |
| Map rules page, definitions, provenance | Fully offline (in the bundle). |
| Areas outside the downloaded basemap | Neutral placeholder pattern with "outside offline area"; game layers still render. |
| Without a pack (online-only player) | Range reads over the CDN with HTTP caching; same features while connected. |

## 8. Units

- **In a game, the room setting `units: "imperial" | "metric"` is the only
  source (V2-2).** Every player sees the same units on every map surface:
  scale bar, ruler, distance labels, answer explanations, curse aids, zone
  labels and the map rules page. There is no per-user override in games.
- **Outside games** (map authoring, browsing maps), the user's locale picks
  the default, and the editor has a units toggle for its own display. A
  sandbox room is a room: it has its own units setting, defaulting to the
  author's locale.
- Units select **value sets**, not conversions (D8). The value tables (radar
  list, thermometer list, tentacle radii, zone radii, curse distances,
  coastline 1 mi vs 1.6 km) are owned by `01_game_model.md`, and this section
  consumes them.
- Internally every selected value is stored in metres with full precision
  (¼ mi = 402.336 m; 500 m = 500 m). Metric is never derived from imperial
  or the other way round.
- Area guidance in the size check shows the ranges of the active system
  (25–250 km² vs 10–100 sq mi), never a conversion.
- Formatting uses the i18n package's `:jl:distance` MF2 function
  (`Intl.NumberFormat` unit style) inside catalog messages (V2-6, 05 §15.2). Imperial: below 0.1 mi shows feet (rounded to 10 ft),
  otherwise miles with the rules' fractions (¼, ½). Metric: below 1 km shows
  metres.
- The map bundle is unit-independent except the coastline layer, which is
  built for both widths. The client and server pick by room units.

## 9. Map-related UI components

All names below are the **canonical component names from
`04_design_system.md`** (§5.7 and others; mapping of earlier names in 04
§5.10). Components marked *(new in rev 2)* are in 04's inventory or mapped in 04 §5.10.
All live in the component gallery with states: loading, empty, error,
offline, light/dark, phone/tablet/desktop.

**Core map**
- `MapView` — rendering through `MapSurface` (GL JS on every platform, §7.1), declarative sources/layers, camera, gestures.
- `MapControls` — zoom, locate-me, compass/north-up, layers button, scale bar in room units.
- `MapAttribution`, `MapLegend`, `MapSummary` (text alternative).
- `LayerToggle` — grouped layer switches; for the hider also the "Seekers' view" item (§3.3).
- `Banner` over the map — offline / stale data / paused / reconnecting / not delivered; also the hider's zone warnings (§5.3) and the end-game-started banner with spot confirm/correct (§5.4).
- `Sheet` (`persistent`) — draggable sheet for details on phones; side panel on desktop.
- `MapRulesView` *(new in rev 2)* — the player-readable rules page (§1.14), with deep-link anchors.
- `DeliveryStatus` / `SyncStatusIndicator` *(new in rev 2)* — per-item "pending / sent / confirmed" marker for queued asks, answers, casts and annotations.

**Markers & overlays**
- `StationMarker` (states: default, candidate, eliminated, selected, hiderStation, revealed, timeTrap with value badge; marks cleared/suspect/photoMatch; zoom-dependent label).
- `StationDetailSheet` (name, name length, routes/patterns, elimination reasons, photos attached), `PoiDetailSheet` (with "Why is this on the map?" provenance, §1.10).
- `POIMarker` (per-category icon set). (`PoiChecklist` is removed in rev 2; no per-question agreed list.)
- `PlayerMarker` (team colour, accuracy halo, heading, staleness, on-transit badge), `PlayerTrail`.
- `ZoneCircle` (own zone, revealed zone, preview; with radius label).
- `PinMarker` (variants: hiding spot, thermometer start/end, ask anchor (read-only, or manual-flagged), saved position, destination, return-here; simulated hider/seeker in sandbox).
- `BorderLayer` (border + hatched exclusion zones), `AdminDivisionLayer`, `TransitLineLayer`.
- `QuestionGeometryOverlay` (`variant` radar / thermometer / voronoi / measuring / tentacle / divisionMatch / elevation).
- `EliminationMask`, `CandidateArea`, `RemainingStationsCounter`, `ConstraintList` (toggle constraints incl. implicit/manual/possiblyFalse).
- `CurseAidOverlay` (rings, no-ask circles, Travel Agent radius).
- `ThermometerTracker` (start pin, live distance travelled vs required).

**Hider tools**
- `StationPicker` (`mode` confirm / move / timeTrap / guess), `AnswerControls` (locked proposed answer, Trickster "Lie" and location-unavailable manual modes), `ComputedAnswerPanel` + `AnswerExplanationVisual` *(new in rev 2)* (mini-map + computed values, §4.2.3), `CurseCastFlow` (check step built from `ChecklistItem` with computable ✔/✘, partial and asserted states), `DynamicUnit` for distance readouts.

**Seeker tools**
- `AnnotationToolbar`, `AnnotationLayer`, `MeasureTool`, `TripPatternPicker` *(new in rev 2)* (Transit Line / Data Leak / U-Turn confirmation; stop list); printable map export is a `Menu` action.

**Authoring**
- `MapEditorShell` (wizard / tabs with status chips and queue badges), `BorderEditor` tools (polygon/circle/rectangle/subtract, vertex handles; `target` border/exclusion; segment include/exclude mode), `SearchField` (admin areas), `FileDropzone` (KML/KMZ/GeoJSON), `TransitSourcePicker` (Transitous region feeds, secondary catalogs, OSM networks), `Chip` filter group (modes), `StationCurator`, `StationCurator` queue mode + `CurationQueueItem` + `BulkActionBar` *(new in rev 2)* (review queue with signals, bulk actions, keyboard shortcuts), `CategoryDefinitionEditor` *(new in rev 2)* (default definition, author text, options, live counts), `FeatureProvenance` in a `Sheet` *(new in rev 2)*, `AdminLevelMapper`, `SizeFitIndicator`, `ValidationList`, `QuestionAvailabilityList` *(new in rev 2)*, `PublishDialog` *(new in rev 2)* (report + diff + changelog), `SandboxControls` *(new in rev 2)* (simulated positions, role switch, rebuild preview), `ProgressBar` (build steps), `MapVersionDiff`, `MapCard`, `Sheet` + `ShareLink` (share map), `Button` (fork).

**Offline**
- `OfflinePackManager` (lobby card with size estimate and readiness, settings list with storage management, §7.4).

---

## 10. Strings and content (V2-6)

- Map code contains **no visible string literals**. Layer names, category
  names, default definitions, option descriptions, signal and reason codes,
  validation titles/bodies, availability reasons, explanation templates,
  rules-page section text and unit patterns are all message IDs in the
  catalogs (Unicode MessageFormat 2, one source locale, per-message review status),
  or content keys in `content/map-categories/*.yaml` and
  `content/map-rules/*.yaml`.
- The pipeline and server emit **codes + parameters** (`CATEGORY_EMPTY
  {category: "aquarium"}`), never sentences. Clients render them. Push
  notifications that mention map things (e.g. Time Trap claimed) use catalog
  templates with station names as parameters.
- **Author content** (map title, description, `rulesIntro`, author
  definitions, notes, curated feature names) is user data. It is shown
  as-is and not translated.
- **Source data names** (OSM `name`, GTFS `stop_name`) become author content
  once curated. Their language is the map's, independent of the UI locale.
- A lint rule (shared with 05) rejects string literals in JSX/Svelte markup
  and in `@jetlag/map`/`@jetlag/geo` user-facing APIs. CI checks that every
  emitted code has catalog entries.

## Open questions

Resolved in revision 2 and removed: GTFS licensing (V2-12), which external
maps app to use (V2-1), consulates vs embassies (now the per-map option
`embassiesCount`, §1.9), mountain threshold (now a category option plus
review queue), sea-level altitude source (DEM, §4.2.2), "any transit station"
for Quill (now the per-map definition `any_transit_stop`), POIs inside
exclusion zones (now the per-map definition), end-game announcement and
locked users creating rooms (resolved in PLAN.md R1/R2).

**Still open**

1. **Hider not at a station when the hiding period ends.** `04_hiding/02` says
   "that's where your hiding zone is", while the quickstart says the hider
   must be at a station. Current behaviour follows 01 E-1 (the hider declares
   the nearest station, seekers wait up to 5 min, no auto-lock), plus an
   audit flag if > 300 m away.
2. **Zone clipped to map border?** Can the hider wander outside the map border
   while inside their zone circle? Proposed default: the zone is clipped to
   the border and exclusion zones (room setting). This affects whether `H`
   can lie outside the border, and therefore elimination.
3. **Tentacle semantics.** If the hider is within R of the seekers but their
   overall nearest feature is outside R, do they answer with the nearest
   feature *within R*? The diagram suggests a Voronoi among features within
   R. We implement that (§4.2.2); please confirm.
4. **Hiding-spot correction distance** (V2-13: still open). Currently the
   hider can nudge the pin ≤ 30 m (§5.2); 03 proposes a single update to
   the nearest valid spot.
5. **Station-distance thresholds** (V2-13: still open). Warn the hider if GPS
   is > 150 m from the declared station at lock, and flag "unusual lock" if
   > 300 m from every valid station (§5.1).
6. **Antimeridian / polar maps** (e.g. Fiji, Alaska): out of scope for v1.
7. **Should the hider see the seekers' elimination view** (§3.3)? Proposed:
   yes, as a room setting, default on.
8. **Implicit constraints from curse casting conditions** (§4.1): applied
   automatically by default? Proposed: on, with a per-room toggle "assisted
   deduction".
9. **Cars/on-foot mode** deferred to v2. Confirm "manual anchors" as the
   interim.
10. **Two seeker teams** (out of scope for v1): the visibility model supports
    it, but elimination would need per-team question logs.

**New in revision 2**

11. **Transit Line scope:** does "would stop at the hider's station" mean any
    stop of the seekers' trip pattern (default), or only stops still ahead
    of them?
12. ~~**Measuring ties**~~ *(resolved by 01 Q-RULE-10, canonical)*: equal
    rounded distances (or elevations) answer "closer".
13. ~~**Fix usability thresholds**~~ *(resolved)*: `FIX_MAX_AGE = PT60S`,
    `FIX_MAX_ACCURACY = 50 m` for hider and seeker fixes; without a usable
    fix the hider asserts and the answer is flagged (V2-1, 01 §4.7).
14. **Seekers without device location** (desktop web): allow a flagged manual
    anchor, or require a phone fix for location-based questions?
15. **Data errors discovered mid-game:** confirm the policy of no hot-patching
    of pinned versions, with disputes handled by the correction flow.
16. **Transitous:** we only use the catalog (`feeds/*.json`) and download
    feeds from publishers, so no Transitous infrastructure is in the path.
    Contact the maintainers before launch about attribution and contributing
    fixes upstream. Commercial status (which gates any public-API use) is
    tracked in 05's open questions.
17. **Timetable-dependent conditions** (U-Turn's "served by another form of
    transit in the next 0.5/1 h"): add a per-room timetable pack for the
    scheduled game days in v1.x, or keep them asserted?
18. **Sea level from the DEM** ignores building floors and bridges, and can
    differ from what a phone shows. Accept?
19. **Unresolved review-queue items:** block publishing of *public* maps
    until the queue is empty? (Default: a warning only, with items excluded.)
20. **Offline basemap default:** "recommended" or "required" for M/L rooms?
    Large packs (Japan ≈ 0.5–1 GB) argue for recommended.
21. **Second renderer fallback:** if spike S1 fails, is a native MapLibre view
    for the mobile in-game map (two renderers) acceptable, or must we
    simplify the map instead?
22. **Admin matching with "no division" on one side** answers "no", and on
    both sides answers null (§4.2.2). Confirm.

## Dependencies on other sections

- **01_game_model.md**:
  - authoritative distance value tables per size and unit system (radar,
    thermometer, tentacle, zone radii, curse distances, coastline width);
  - question catalog with stable `QuestionId`s matching §4.2.2, null-answer
    semantics, and a per-map `disabled` state (§1.11) that Randomize and
    the catalog respect;
  - answer event fields: `hiderAsserted`, `lied` (Trickster, hider-private),
    `computation` (hider-private until run end), the fix references;
  - card effects that change zone radius, reveal events, Time Trap value
    growth;
  - run state machine events (station lock, end game start, pause/rest, Move
    window, run end);
  - curse conditions per §5.5 with C/P/A status, and blocking on computed ✘;
  - deck recommendations from map validation.
- **03_app_layout_and_flows.md**:
  - where the map lives in navigation for each role, and where
    `MapRulesView` is reachable;
  - the question composer (read-only anchor, `TripPatternPicker`, name-length
    station choice) and the answer sheet with `AnswerExplanationVisual` and locked
    answer;
  - curse cast flow with computed checks;
  - authoring screens order (§1.2), review queues, publish dialog, the
    sandbox room flow;
  - the lobby offline-pack card and readiness;
  - "not yet sent / not delivered" states;
  - post-run review with answer computations.
- **04_design_system.md**: canonical inventory (add the rev-2 components in
  §9), map style tokens (team colours, elimination mask, question overlay
  palette, hatching for possiblyFalse), light/dark map styles, accessibility
  of map content (list alternatives: station list, constraint list, rules
  page).
- **05_tech_stack.md**:
  - framework confirmation (recommended Svelte + Capacitor 9; §7.1 notes the
    RN fallback hosting);
  - spikes S1/S2 for GL JS in the chosen web surface;
  - native location/background modules and geofences;
  - realtime topics and audience-aware serializers (§3.4);
  - the outbox and idempotency for asks, answers, casts and annotations;
  - server clock offset for fix freshness;
  - Temporal polyfill;
  - i18n catalogs and the lint rule (§10);
  - the `map-pipeline` service on Railway (osmium, GDAL, DuckDB-spatial,
    tippecanoe; no PostGIS) and its nightly Transitous catalog sync (`catalog-sync`);
  - object storage + CDN with range requests (Railway Buckets, 05);
  - the answer engine and `GeoCompute` modules in the server;
  - offline storage (OPFS/IndexedDB/native files);
  - EXIF stripping;
  - observability for map builds and answer mismatches.
