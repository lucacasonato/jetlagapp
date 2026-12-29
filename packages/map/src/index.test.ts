import { describe, expect, test } from "vitest";
import { validateStyleMin } from "@maplibre/maplibre-gl-style-spec";
import { loadTemporal } from "@jetlag/time";
import { loadRealMapFromDisk } from "@jetlag/fixtures/node";
import {
  boundsAround,
  buildScene,
  buildStyle,
  circlePolygon,
  defaultVisible,
  hiderPrivate,
  hostedBasemap,
  imageNames,
  layerGroups,
  layerMessageKey,
  legendSections,
  mapFontFamily,
  type MapLayerId,
  mapPalette,
  type MapScene,
  type MapTheme,
  outsideMask,
  playerData,
  type PlayerInput,
  STATION_STATES,
  zoneData,
} from "./index.ts";
import {
  filtersFor,
  GL,
  TRANSIT_WIDTH_STOPS,
  transitLineLook,
  VISIBILITY_LAYERS,
} from "./layers.ts";
import { FIRST_OVERLAY_LAYER } from "./style.ts";

await loadTemporal();
const real = await loadRealMapFromDisk();
const scene: MapScene = buildScene(real.index, real.extras.layers);

const THEMES: readonly MapTheme[] = ["light", "dark", "sunlight"];

describe("scene from the Monaco map", () => {
  test("has the stations, lines and layers of the map version", () => {
    expect(scene.counts.stations).toBe(83);
    expect(scene.stations.features).toHaveLength(83);
    expect(scene.counts.divisions[1]).toBeGreaterThan(0);
    expect(scene.counts.divisions[4]).toBe(0);
    expect(scene.counts.pois.museum).toBe(10);
    expect(scene.lines.length).toBe(28);
    // Monaco has no metro layer, so metro lines come from patterns (none).
    expect(scene.counts.metroLines).toBe(0);
    const [w, s, e, n] = scene.bbox;
    expect(w).toBeLessThan(e);
    expect(s).toBeLessThan(n);
    expect(w).toBeGreaterThan(7);
    expect(w).toBeLessThan(8);
  });

  test("every feature has a coordinate inside the bbox margin", () => {
    const [w, s, e, n] = scene.bbox;
    for (const f of scene.stations.features) {
      const [lon, lat] = f.geometry.coordinates;
      expect(lon).toBeGreaterThan(w - 0.02);
      expect(lon).toBeLessThan(e + 0.02);
      expect(lat).toBeGreaterThan(s - 0.02);
      expect(lat).toBeLessThan(n + 0.02);
    }
  });
});

describe("layer groups", () => {
  const available = {
    players: ["self", "team", "seekers"],
    zones: ["own", "preview", "revealed"],
  } as const;

  test("list only layers that have something in them", () => {
    const groups = layerGroups(scene, available);
    const ids = groups.flatMap((g) => g.items.map((i) => i.id));
    expect(ids).toContain("stations");
    expect(ids).toContain("pois:museum");
    expect(ids).not.toContain("pois:aquarium");
    expect(ids).not.toContain("adminDivisions:4");
    expect(ids).not.toContain("metroLines");
    expect(groups.map((g) => g.id)).toEqual([
      "stations",
      "players",
      "zones",
      "transit",
      "pois",
      "adminDivisions",
      "boundaries",
    ]);
  });

  test("a seeker has no hider zone layers", () => {
    const groups = layerGroups(scene, {
      players: ["self"],
      zones: ["revealed"],
    });
    const ids = groups.flatMap((g) => g.items.map((i) => i.id));
    expect(ids).not.toContain("hider:zone");
    expect(ids).not.toContain("hider:candidates");
    expect(ids).toContain("revealed");
  });

  test("POIs and divisions start off", () => {
    const visible = defaultVisible(layerGroups(scene, available));
    expect(visible.has("stations")).toBe(true);
    expect(visible.has("players:self")).toBe(true);
    expect(visible.has("pois:museum")).toBe(false);
    expect(visible.has("adminDivisions:1")).toBe(false);
  });

  test("message keys follow the layer id", () => {
    expect(layerMessageKey("stations")).toBe("maps.layer.stations");
    expect(layerMessageKey("pois:museum")).toBe("maps.layer.pois.museum");
    expect(layerMessageKey("adminDivisions:2")).toBe(
      "maps.layer.adminDivisions.level2",
    );
    expect(layerMessageKey("hider:zone")).toBe("maps.layer.hider.zone");
  });
});

describe("style", () => {
  const everything = new Set<MapLayerId>(
    layerGroups(scene, {
      players: ["self", "team", "seekers"],
      zones: ["own", "preview", "revealed"],
    }).flatMap((g) => g.items.map((i) => i.id)),
  );
  const basemap = { url: "basemap.pmtiles", maxZoom: 15 };

  for (const theme of THEMES) {
    describe(theme, () => {
      const style = buildStyle({
        theme,
        basemap,
        lang: "en",
        visible: everything,
      });

      test("the style is valid for MapLibre", () => {
        // A bad expression (a zoom curve nested in arithmetic, say) leaves
        // the whole map blank at run time; the spec validator catches it.
        expect(validateStyleMin(style).map((e) => e.message)).toEqual([]);
      });

      test("layer ids are unique and sources exist", () => {
        const ids = style.layers.map((l) => l.id);
        expect(new Set(ids).size).toBe(ids.length);
        for (const layer of style.layers) {
          if ("source" in layer && layer.source !== undefined) {
            expect(style.sources[layer.source], layer.id).toBeDefined();
          }
        }
      });

      test("place and station icons show at every zoom; only labels drop", () => {
        for (const id of [GL.pois, GL.stations]) {
          const layer = style.layers.find((l) => l.id === id)!;
          expect(layer.minzoom, id).toBeUndefined();
          const layout = (layer as { layout: Record<string, unknown> }).layout;
          expect(layout["icon-allow-overlap"], id).toBe(true);
        }
        for (const id of [GL.poiLabels, GL.stationLabels]) {
          const layer = style.layers.find((l) => l.id === id)!;
          const layout = (layer as { layout: Record<string, unknown> }).layout;
          expect(layout["text-optional"], id).toBe(true);
        }
      });

      test("a line's swatch looks as the map draws the line", () => {
        const bus = transitLineLook("bus");
        expect(bus.cap).toBe("butt");
        expect(transitLineLook("rail").cap).toBe("round");
        // The line layer's widest stop is the swatch's width.
        const line = style.layers.find((l) =>
          l.id.endsWith("transit-lines") || l.id === "overlay-transit-lines"
        );
        const text = JSON.stringify(line ?? style.layers);
        expect(text).toContain(String(TRANSIT_WIDTH_STOPS.at(-1)![1]));
        expect(bus.width).toBeCloseTo(1.5 * TRANSIT_WIDTH_STOPS.at(-1)![1]);
        expect(bus.casingWidth).toBeCloseTo(
          bus.width + TRANSIT_WIDTH_STOPS.at(-1)![2],
        );
      });

      test("stations and places ring from feature state, under their icons", () => {
        const ids = style.layers.map((l) => l.id);
        expect(ids.indexOf(GL.stationHighlight)).toBeLessThan(
          ids.indexOf(GL.stations),
        );
        expect(ids.indexOf(GL.poiHighlight)).toBeLessThan(ids.indexOf(GL.pois));
        const ring = style.layers.find((l) => l.id === GL.stationHighlight)!;
        expect(JSON.stringify(ring)).toContain("feature-state");
        for (const source of ["stations", "pois"]) {
          const spec = style.sources[source] as { promoteId?: string };
          expect(spec.promoteId, source).toBe("id");
        }
      });

      test("overlays come after every basemap layer", () => {
        const ids = style.layers.map((l) => l.id);
        const first = ids.indexOf(FIRST_OVERLAY_LAYER);
        expect(first).toBeGreaterThan(0);
        for (const layer of style.layers.slice(0, first)) {
          expect("source" in layer ? layer.source : "basemap").toBe("basemap");
        }
        for (const layer of style.layers.slice(first)) {
          expect("source" in layer ? layer.source : "x").not.toBe("basemap");
        }
      });

      test("every image a layer names is drawn", () => {
        const names = new Set(imageNames());
        const text = JSON.stringify(style.layers);
        expect(text.match(/"icon-image":"[^"]*"/g)?.length).toBeGreaterThan(0);
        for (const m of text.matchAll(/"icon-image":"([^"]+)"/g)) {
          expect(names.has(m[1]!), m[1]).toBe(true);
        }
        // Computed names: station states, POI categories, cones.
        for (const state of STATION_STATES) {
          expect(names.has(`station:${state}`)).toBe(true);
        }
        expect(text).toContain('"icon-image":["concat","poi:"');
        expect(text).toContain('"fill-pattern":"hatch"');
        expect(names.has("hatch")).toBe(true);
      });

      test("toggles and filters name layers that exist", () => {
        const ids = new Set(style.layers.map((l) => l.id));
        for (const layers of Object.values(VISIBILITY_LAYERS)) {
          for (const id of layers ?? []) expect(ids.has(id), id).toBe(true);
        }
        for (const id of Object.keys(filtersFor(everything))) {
          expect(ids.has(id), id).toBe(true);
        }
        for (const id of Object.values(GL)) expect(ids.has(id), id).toBe(true);
      });

      test("the ground is the token colour", () => {
        const land = mapPalette(theme).base.land.toLowerCase();
        const background = style.layers.find((l) => l.id === "background");
        expect(background?.paint).toMatchObject({
          "background-color": expect.stringMatching(new RegExp(land, "i")),
        });
      });
    });
  }

  test("themes differ and a map without a basemap has only the ground", () => {
    const light = buildStyle({
      theme: "light",
      basemap,
      lang: "en",
      visible: everything,
    });
    const dark = buildStyle({
      theme: "dark",
      basemap,
      lang: "en",
      visible: everything,
    });
    expect(JSON.stringify(light)).not.toBe(JSON.stringify(dark));
    const bare = buildStyle({
      theme: "light",
      basemap: null,
      lang: "en",
      visible: everything,
    });
    expect(bare.sources["basemap"]).toBeUndefined();
    expect(bare.layers[0]?.id).toBe("background");
  });

  test("label fonts come from the diagram token and are CSS families", () => {
    const style = buildStyle({
      theme: "light",
      basemap,
      lang: "en",
      visible: everything,
    });
    const fonts = new Set<string>();
    for (const layer of style.layers) {
      const font = (layer.layout as Record<string, unknown> | undefined)?.[
        "text-font"
      ];
      if (Array.isArray(font) && font[0] !== "case") {
        for (const f of font) fonts.add(String(f));
      }
    }
    expect(fonts.size).toBeGreaterThan(0);
    for (const f of fonts) expect(f.startsWith(mapFontFamily())).toBe(true);
  });

  describe("a hosted provider's basemap (02 §2.2)", () => {
    test("a TileJSON URL is OpenMapTiles; a .pmtiles URL is our own schema", () => {
      expect(hostedBasemap("https://tiles.openfreemap.org/planet")).toEqual({
        url: "https://tiles.openfreemap.org/planet",
        maxZoom: 14,
        schema: "openmaptiles",
      });
      expect(hostedBasemap("https://maps.example.com/planet.pmtiles?v=2"))
        .toMatchObject({ schema: "protomaps", maxZoom: 15 });
    });

    for (const theme of THEMES) {
      test(`${theme}: OpenMapTiles layers in our flavour, valid, under the overlays`, () => {
        const style = buildStyle({
          theme,
          basemap: hostedBasemap("https://tiles.openfreemap.org/planet"),
          lang: "en",
          visible: everything,
        });
        expect(validateStyleMin(style).map((e) => e.message)).toEqual([]);
        // The TileJSON, read over HTTP, not through the pmtiles protocol.
        expect(style.sources["basemap"]).toEqual({
          type: "vector",
          url: "https://tiles.openfreemap.org/planet",
          maxzoom: 14,
        });
        const layers = style.layers.filter((l) =>
          "source" in l && l.source === "basemap"
        ) as { "source-layer"?: string }[];
        const used = new Set(layers.map((l) => l["source-layer"]));
        for (const name of ["water", "transportation", "boundary", "place"]) {
          expect(used.has(name), name).toBe(true);
        }
        const ids = style.layers.map((l) => l.id);
        expect(ids[0]).toBe("background");
        const first = ids.indexOf(FIRST_OVERLAY_LAYER);
        for (const layer of style.layers.slice(first)) {
          expect("source" in layer ? layer.source : "x").not.toBe("basemap");
        }
        // The colours are the theme's basemap tokens.
        const background = style.layers[0] as {
          paint: { "background-color": string };
        };
        expect(background.paint["background-color"]).toBe(
          mapPalette(theme).base.land,
        );
      });
    }
  });
});

describe("players", () => {
  const now = Temporal.Instant.from("2026-12-24T12:10:00Z");
  const player = (
    id: string,
    seconds: number,
    extra: Partial<PlayerInput> = {},
  ): PlayerInput => ({
    id,
    role: "seeker",
    group: "team",
    initial: "A",
    position: [7.42, 43.73],
    fixAt: now.subtract({ seconds }),
    ...extra,
  });
  const labels = (tier: string, age: Temporal.Duration) =>
    `${tier}:${age.total({ unit: "second" })}`;

  test("tier, icon, opacity and age text follow the age of the fix", () => {
    const data = playerData(
      [player("a", 5), player("b", 45), player("c", 120), player("d", 400)],
      { now, ageLabel: labels },
    );
    const by = Object.fromEntries(
      data.points.features.map((f) => [f.properties.id, f.properties]),
    );
    expect(by["a"]).toMatchObject({ tier: "fresh", ageLabel: "", opacity: 1 });
    expect(by["b"]).toMatchObject({
      tier: "aging",
      ageLabel: "aging:45",
      opacity: 0.85,
    });
    expect(by["c"]).toMatchObject({ tier: "stale", opacity: 1 });
    expect(by["c"]?.icon).toBe("player:seeker:stale:0");
    expect(by["d"]).toMatchObject({ tier: "lost", initial: "" });
    expect(by["d"]?.icon).toBe("player:seeker:lost:0");
  });

  test("own marker uses the self image", () => {
    const data = playerData([player("me", 1, { group: "self" })], {
      now,
      ageLabel: labels,
    });
    expect(data.points.features[0]?.properties.icon).toBe(
      "player:seeker:fresh:1",
    );
    expect(data.points.features[0]?.properties.layerId).toBe("players:self");
  });

  test("heading is dropped for old fixes, the accuracy halo for stale ones", () => {
    const data = playerData(
      [
        player("a", 5, { heading: 90, accuracyM: 30 }),
        player("b", 120, { heading: 90, accuracyM: 30 }),
        player("c", 5, { accuracyM: 3 }),
      ],
      { now, ageLabel: labels },
    );
    const heading = (id: string) =>
      data.points.features.find((f) => f.properties.id === id)?.properties
        .heading;
    expect(heading("a")).toBe(90);
    expect(heading("b")).toBe(-1);
    expect(data.halos.features.map((f) => f.properties.id)).toEqual(["a"]);
  });
});

describe("zones and geometry", () => {
  test("a hiding zone is a circle of the radius around the centre", () => {
    const ring = circlePolygon([7.42, 43.73], 500).coordinates[0]!;
    expect(ring[0]).toEqual(ring.at(-1));
    const [bw, bs, be, bn] = boundsAround([7.42, 43.73], 500);
    for (const [lon, lat] of ring) {
      expect(lon).toBeGreaterThanOrEqual(bw - 1e-9);
      expect(lon).toBeLessThanOrEqual(be + 1e-9);
      expect(lat).toBeGreaterThanOrEqual(bs - 1e-9);
      expect(lat).toBeLessThanOrEqual(bn + 1e-9);
    }
    // 500 m is about 0.0045 degrees of latitude.
    expect(ring.reduce((m, p) => Math.max(m, p[1]), -90) - 43.73)
      .toBeCloseTo(0.0045, 4);
  });

  test("zone data keeps the layer id of each variant", () => {
    const data = zoneData([
      hiderPrivate({
        id: "z1",
        variant: "own" as const,
        center: [7.42, 43.73],
        radiusM: 500,
      }),
      {
        id: "z2",
        variant: "revealed",
        center: [7.43, 43.74],
        radiusM: 500,
      },
    ], (z) => `r${z.radiusM}`);
    expect(data.areas.features.map((f) => f.properties.layerId)).toEqual([
      "hider:zone",
      "revealed",
    ]);
    expect(data.labels.features.map((f) => f.properties.label)).toEqual([
      "r500",
      "r500",
    ]);
  });

  test("the outside mask is the world with the border as a hole", () => {
    const mask = outsideMask(scene.border);
    const polygon = mask.features[0]!.geometry;
    expect(polygon.coordinates.length).toBeGreaterThanOrEqual(2);
    expect(polygon.coordinates[0]).toHaveLength(5);
  });
});

describe("legend", () => {
  test("explains only what is on the map", () => {
    const visible = new Set<MapLayerId>([
      "stations",
      "players:team",
      "players:self",
      "border",
      "transitLines",
      "pois:museum",
    ]);
    const sections = legendSections({
      scene,
      visible,
      stationStates: new Set(["eliminated"]),
      players: [
        { role: "seeker", group: "self", tier: "fresh" },
        { role: "seeker", group: "team", tier: "stale" },
      ],
      zones: ["own"],
    });
    const ids = sections.map((s) => s.id);
    expect(ids).toEqual(["stations", "players", "transit", "pois", "areas"]);
    const stations = sections.find((s) => s.id === "stations")!;
    expect(stations.entries.map((e) => e.id)).toEqual([
      "station:default",
      "station:eliminated",
    ]);
    const players = sections.find((s) => s.id === "players")!;
    expect(players.entries.map((e) => e.id)).toEqual([
      "self",
      "seeker",
      "tier:stale",
    ]);
    // Zones are not visible, so there is no zone section.
    expect(ids).not.toContain("zones");
  });
});
