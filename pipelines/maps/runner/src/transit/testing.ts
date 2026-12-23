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

const node = (id: number, x: number, y: number, tags = "") =>
  `n${id} v1 dV c0 t2026-12-20T10:00:00Z i0 u T${tags} x${x} y${y}`;
const rel = (id: number, tags: string, members: string) =>
  `r${id} v1 dV c0 t2026-12-20T10:00:00Z i0 u T${tags} M${members}`;
const way = (id: number, tags: string, refs: number[]) =>
  `w${id} v1 dV c0 t2026-12-20T10:00:00Z i0 u T${tags} N${
    refs.map((r) => `n${r}`).join(",")
  }`;

/**
 * OSM objects (OPL) of a subway line M1 (two directions on one track, three stations), a light rail
 * line L1, a tram line T1 and a train line R1. Only M1 and L1 are metro lines.
 */
export const METRO_OPL = [
  node(1, 7.41, 43.71, "railway=station,station=subway,name=One"),
  node(2, 7.43, 43.73, "railway=station,station=subway,name=Two"),
  node(3, 7.45, 43.75, "railway=station,station=subway,name=Three"),
  node(4, 7.431, 43.73, "railway=station,station=light_rail,name=Four"),
  node(5, 7.461, 43.74, "railway=station,station=light_rail,name=Five"),
  node(6, 7.42, 43.78, "railway=tram_stop,name=Six"),
  node(7, 7.47, 43.78, "railway=tram_stop,name=Seven"),
  node(10, 7.41, 43.71),
  node(11, 7.42, 43.72),
  node(12, 7.43, 43.73),
  node(13, 7.45, 43.75),
  node(14, 7.431, 43.73),
  node(15, 7.461, 43.74),
  way(20, "railway=subway", [10, 11, 12, 13]),
  way(21, "railway=light_rail", [14, 15]),
  rel(
    30,
    "type=route,route=subway,ref=M1,name=M1%20%out,network=Test",
    "n1@stop,n2@stop,n3@stop,w20@",
  ),
  rel(
    31,
    "type=route,route=subway,ref=M1,name=M1%20%back,network=Test",
    "n3@stop,n2@stop,n1@stop,w20@",
  ),
  rel(32, "type=route_master,route_master=subway,ref=M1", "r30@,r31@"),
  rel(
    33,
    "type=route,route=light_rail,ref=L1,name=L1,network=Test",
    "n4@stop,n5@stop,w21@",
  ),
  rel(
    34,
    "type=route,route=tram,ref=T1,name=T1,network=Test",
    "n6@stop,n7@stop",
  ),
].join("\n") + "\n";
