// Helpers for the transit tests: the fixture feed and the fixture OSM objects as sources.
import { fileURLToPath as fromFileUrl } from "node:url";
import { type BuildInputs, TransitInputs } from "@jetlag/maps-protocol";
import { FIXTURE_OPL, MINI_GTFS, TEST_INPUTS } from "../testing.ts";
import { type GtfsOptions, readGtfs } from "./gtfs.ts";
import { gtfsSource } from "./gtfs-source.ts";
import { osmSource, readOpl } from "./osm.ts";
import type { SourceData } from "./types.ts";

export const FEED_ID = "fixture/mini";
export const BBOX = TEST_INPUTS.border.bbox;

export const gtfsOptions = (patch: Partial<GtfsOptions> = {}): GtfsOptions => ({
  bbox: BBOX,
  modes: new Set(TransitInputs.parse({}).modes),
  excludeRoutes: new Set(),
  agencies: undefined,
  dropAgencyNames: new Set(),
  dropShapes: false,
  ...patch,
});

export async function fixtureGtfs(
  patch: Partial<GtfsOptions> = {},
): Promise<SourceData> {
  const data = await readGtfs(fromFileUrl(MINI_GTFS), gtfsOptions(patch));
  return gtfsSource(FEED_ID, data, {
    bbox: BBOX,
    fallbackTimeZone: TEST_INPUTS.primaryTimeZone,
  });
}

export async function fixtureOsm(): Promise<SourceData> {
  const data = await readOpl(fromFileUrl(FIXTURE_OPL));
  return osmSource(data, {
    bbox: BBOX,
    modes: new Set(TransitInputs.parse({}).modes),
  });
}

/** The fixture inputs with `transit` patched. */
export function inputsWith(
  transit: Record<string, unknown> = {},
): BuildInputs {
  return { ...TEST_INPUTS, transit: TransitInputs.parse(transit) };
}

export const ref = (stop: string) => `gtfs:${FEED_ID}:${stop}`;
