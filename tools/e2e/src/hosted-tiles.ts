// The map editor draws a hosted world map before a draft has a build
// (02 §2.2, `config.json` `basemapFallbackUrl`, OpenFreeMap by default). The
// suites never reach it: this answers its TileJSON and its tiles in the
// browser, every tile empty, and counts what was asked.
import type { Page } from "@playwright/test";

export const HOSTED_TILES = "https://tiles.openfreemap.org";

/** The OpenMapTiles layers the editor's style draws. */
const LAYERS = [
  "water",
  "waterway",
  "landcover",
  "landuse",
  "park",
  "building",
  "transportation",
  "transportation_name",
  "boundary",
  "place",
  "water_name",
];

export interface HostedTiles {
  /** Paths asked for: `/planet`, then `/stub/z/x/y.pbf`. */
  readonly asked: string[];
}

export async function stubHostedTiles(page: Page): Promise<HostedTiles> {
  const asked: string[] = [];
  await page.route(`${HOSTED_TILES}/**`, (route) => {
    const url = new URL(route.request().url());
    asked.push(url.pathname);
    const cors = { "access-control-allow-origin": "*" };
    if (url.pathname === "/planet") {
      return route.fulfill({
        contentType: "application/json",
        headers: cors,
        body: JSON.stringify({
          tilejson: "3.0.0",
          tiles: [`${HOSTED_TILES}/stub/{z}/{x}/{y}.pbf`],
          minzoom: 0,
          maxzoom: 14,
          vector_layers: LAYERS.map((id) => ({ id, fields: {} })),
        }),
      });
    }
    return route.fulfill({
      contentType: "application/x-protobuf",
      headers: cors,
      body: "",
    });
  });
  return { asked };
}
