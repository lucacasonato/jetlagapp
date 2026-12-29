// The MapLibre style: a Protomaps basemap in the palette of the design tokens
// (02 §2.8), then the game's overlay layers. The style has no `glyphs` URL and
// no sprite: MapLibre draws text from the page's fonts, and the surface adds
// the marker images itself. That keeps the style small, offline-safe and free
// of files to ship, at the cost of drawing glyphs on first use (see the notes
// in `surface.ts`).

import type { Source as PmSource } from "pmtiles";
import type {
  GeoJSONSourceSpecification,
  LayerSpecification,
  StyleSpecification,
} from "maplibre-gl";
import { layers as basemapLayers } from "@protomaps/basemaps";
import { themes } from "@jetlag/tokens";
import { type MapLayerId, overlayLayers, SOURCES } from "./layers.ts";
import { openMapTilesLayers } from "./openmaptiles.ts";
import {
  basemapFlavor,
  type MapFonts,
  mapPalette,
  type MapTheme,
} from "./palette.ts";

/** Where the basemap tiles are. */
export interface BasemapSource {
  /**
   * Location of the PMTiles archive: a URL, or the key of `source`. It names
   * the archive in the style, so it must be the same on every call.
   */
  readonly url: string;
  /** Where to read the archive from when not over HTTP (a pack on disk, bytes). */
  readonly source?: PmSource | undefined;
  /** Highest zoom the archive has tiles for. */
  readonly maxZoom: number;
  /**
   * The tiles' schema. `protomaps` (the default): a PMTiles archive of the
   * Protomaps basemap, our own. `openmaptiles`: `url` is the TileJSON of a
   * hosted provider of OpenMapTiles vector tiles, such as OpenFreeMap
   * (02 §2.2 "Basemap fallback").
   */
  readonly schema?: "protomaps" | "openmaptiles" | undefined;
}

/**
 * The basemap of a hosted provider (`config.json` `basemapFallbackUrl`): a
 * PMTiles archive of the Protomaps basemap when the URL ends in `.pmtiles`
 * (a self-hosted planet), otherwise the TileJSON of OpenMapTiles tiles.
 */
export function hostedBasemap(url: string): BasemapSource {
  const path = url.split(/[?#]/)[0] ?? url;
  return path.endsWith(".pmtiles")
    ? { url, maxZoom: 15, schema: "protomaps" }
    : { url, maxZoom: 14, schema: "openmaptiles" };
}

/** A credit the map shows (the shape of a bundle's attribution entries). */
export interface BasemapCredit {
  readonly id: string;
  readonly kind: "osm" | "basemap";
  readonly text: string;
  readonly url?: string | undefined;
  readonly license?: string | undefined;
}

/**
 * The credits of a hosted basemap (02 §2.7), by who serves it. The map always
 * shows the OpenStreetMap entry, so that entry names the provider as well.
 * Credits are data, as in a map bundle, and not translated.
 */
export function hostedCredits(url: string): BasemapCredit[] {
  const host = URL.canParse(url) ? new URL(url).hostname : "";
  const provider: BasemapCredit =
    host === "openfreemap.org" || host.endsWith(".openfreemap.org")
      ? {
        id: "openfreemap",
        kind: "basemap",
        text: "OpenFreeMap © OpenMapTiles",
        url: "https://openfreemap.org",
      }
      : hostedBasemap(url).schema === "protomaps"
      ? {
        id: "protomaps",
        kind: "basemap",
        text: "Protomaps",
        url: "https://protomaps.com",
      }
      : { id: "basemap", kind: "basemap", text: host };
  const short = provider.id === "openfreemap" ? "OpenFreeMap" : provider.text;
  return [
    {
      id: "osm",
      kind: "osm",
      text: `© OpenStreetMap contributors · ${short}`,
      url: "https://www.openstreetmap.org/copyright",
      license: "ODbL-1.0",
    },
    provider,
  ];
}

export interface StyleOptions {
  readonly theme: MapTheme;
  /** Absent: no basemap, only the game's layers on the ground colour. */
  readonly basemap: BasemapSource | null;
  /** BCP 47 language of the place labels. */
  readonly lang: string;
  readonly visible: ReadonlySet<MapLayerId>;
}

/** The CSS family the map draws its labels with: the diagram face of the tokens. */
export function mapFontFamily(): string {
  const family = themes.light.font.diagram[0];
  if (family === undefined) throw new Error("the diagram font token is empty");
  return family;
}

export function mapFonts(): MapFonts & {
  readonly stacks: {
    readonly regular: readonly string[];
    readonly medium: readonly string[];
  };
} {
  const family = mapFontFamily();
  const regular = family;
  const medium = `${family} Medium`;
  const italic = `${family} Italic`;
  return {
    regular,
    medium,
    italic,
    // MapLibre sniffs the weight from the first name of a stack and draws
    // with the first family the page has, so the base family follows.
    stacks: { regular: [regular], medium: [medium, family] },
  };
}

/** Basemap layers that would compete with the authoritative game data. */
const DROPPED = new Set([
  "roads_shields",
  "roads_oneway",
  "pois",
  // Street and house numbers are noise next to station names.
  "roads_labels_minor",
  "address_label",
]);

function basemapStyleLayers(
  options: StyleOptions,
  fonts: ReturnType<typeof mapFonts>,
): LayerSpecification[] {
  const flavor = basemapFlavor(options.theme, fonts);
  const family = mapFontFamily();
  const generated = basemapLayers(SOURCES.basemap, flavor, {
    lang: options.lang,
  }) as LayerSpecification[];
  const kept = generated
    .filter((layer) => !DROPPED.has(layer.id))
    .map((layer): LayerSpecification => {
      if (layer.type !== "symbol" || layer.layout === undefined) return layer;
      // No sprite: drop the icons the basemap's symbol layers ask for.
      const layout: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(layer.layout)) {
        if (!key.startsWith("icon-")) layout[key] = value;
      }
      return { ...layer, layout } as LayerSpecification;
    });
  // Add the base family to every stack that names a weight of it.
  const text = JSON.stringify(kept)
    .replaceAll(
      `["${fonts.medium}"]`,
      `["${fonts.medium}","${family}"]`,
    )
    .replaceAll(
      `["${fonts.italic}"]`,
      `["${fonts.italic}","${family}"]`,
    );
  return JSON.parse(text) as LayerSpecification[];
}

function geojson(
  options: Partial<GeoJSONSourceSpecification> = {},
): GeoJSONSourceSpecification {
  return {
    type: "geojson",
    data: { type: "FeatureCollection", features: [] },
    ...options,
  };
}

export function buildStyle(options: StyleOptions): StyleSpecification {
  const palette = mapPalette(options.theme);
  const fonts = mapFonts();
  const background: LayerSpecification = {
    id: "background",
    type: "background",
    paint: { "background-color": palette.base.land },
  };
  const base = options.basemap === null
    ? [background]
    : options.basemap.schema === "openmaptiles"
    ? openMapTilesLayers(
      SOURCES.basemap,
      basemapFlavor(options.theme, fonts),
      {
        lang: options.lang,
        fonts: {
          regular: fonts.stacks.regular,
          medium: fonts.stacks.medium,
          italic: [fonts.italic, mapFontFamily()],
        },
      },
    )
    : basemapStyleLayers(options, fonts);
  const overlays = overlayLayers({
    palette,
    fonts: fonts.stacks,
    dark: options.theme === "dark",
  }, options.visible);
  const sources: StyleSpecification["sources"] = {
    [SOURCES.border]: geojson(),
    [SOURCES.mask]: geojson(),
    [SOURCES.exclusions]: geojson(),
    [SOURCES.divisions]: geojson(),
    [SOURCES.transit]: geojson(),
    [SOURCES.metro]: geojson(),
    // Points that change rarely and are many: coarser tiles are enough.
    // Feature state (the hover and selected ring) keys on the feature's id.
    [SOURCES.stations]: geojson({ buffer: 16, tolerance: 0, promoteId: "id" }),
    [SOURCES.pois]: geojson({ buffer: 16, tolerance: 0, promoteId: "id" }),
    [SOURCES.zones]: geojson(),
    [SOURCES.zoneLabels]: geojson(),
    [SOURCES.halos]: geojson(),
    [SOURCES.eliminated]: geojson(),
    [SOURCES.candidates]: geojson(),
    [SOURCES.qAreas]: geojson(),
    [SOURCES.qLines]: geojson(),
    [SOURCES.qPoints]: geojson(),
    [SOURCES.qLabels]: geojson(),
    [SOURCES.annAreas]: geojson(),
    [SOURCES.annLines]: geojson({ tolerance: 0.2 }),
    [SOURCES.annPoints]: geojson({ buffer: 32, tolerance: 0 }),
    [SOURCES.annDraft]: geojson({ tolerance: 0 }),
    [SOURCES.edAreas]: geojson({ tolerance: 0.2 }),
    [SOURCES.edEdges]: geojson({ tolerance: 0.2 }),
    [SOURCES.edHandles]: geojson({ buffer: 32, tolerance: 0 }),
    [SOURCES.edStations]: geojson({ buffer: 16, tolerance: 0 }),
    [SOURCES.players]: geojson({ buffer: 16, tolerance: 0 }),
  };
  if (options.basemap?.schema === "openmaptiles") {
    sources[SOURCES.basemap] = {
      type: "vector",
      url: options.basemap.url,
      maxzoom: options.basemap.maxZoom,
    };
  } else if (options.basemap !== null) {
    sources[SOURCES.basemap] = {
      type: "vector",
      url: `pmtiles://${options.basemap.url}`,
      maxzoom: options.basemap.maxZoom,
    };
  }
  return {
    version: 8,
    name: `jetlag-${options.theme}`,
    sources,
    layers: [...base, ...overlays],
  };
}

/** The first overlay layer: where basemap layers end. */
export const FIRST_OVERLAY_LAYER = "overlay-mask";
