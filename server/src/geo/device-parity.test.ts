// The hider's device and the server compute the same answer (02 §4.7, 05
// §2.5.3). Both are given the same map version files, the same fixes and the
// same question, through their own loaders: the server reads the files from
// its object store (`GeoMaps`), the device from the offline pack
// (`loadMapPack`). The results are compared whole, trace included.
import { assert, assertEquals } from "@std/assert";
import { parseMapManifest } from "@jetlag/geo/format";
import type {
  GeoAnswerInput,
  GeoFix,
  GeoPort,
  QuestionDefId,
} from "@jetlag/rules";
import { fsReader } from "../../../packages/fixtures/node/real-map.ts";
import { GOLDEN_CASES } from "../../../packages/geo/test/golden/expectations.ts";
import type {
  AnswerInput as GoldenInput,
  GoldenCase,
  PointE7,
  SeekerFix,
} from "../../../packages/geo/test/golden/types.ts";
import {
  ask,
  fix,
  hiderQuestions,
  monacoPackSource,
} from "../../../packages/client/src/geo/cases.ts";
import {
  loadMapPack,
  mapPackOf,
} from "../../../packages/client/src/geo/pack.ts";
import { MemoryBlobStore } from "../drivers/blob.ts";
import { GeoEngine } from "./engine.ts";
import { GeoMaps } from "./maps.ts";
import { MemoryReplayLog } from "./replay.ts";
import { buildGoldenMap, goldenExtras, publishBundle } from "./testing.ts";

// The wire form of a result: Temporal values compare by their strings.
const text = (value: unknown) => JSON.stringify(value);

const NOW = Temporal.Instant.from("2026-12-22T18:11:03Z");

async function serverPort(
  store: MemoryBlobStore,
  mapVersionId: string,
  extras: ConstructorParameters<typeof GeoMaps>[0]["extras"],
  hiderStation: () => string | null,
): Promise<GeoPort> {
  const maps = new GeoMaps({
    store,
    ...(extras === undefined ? {} : { extras }),
  });
  const engine = new GeoEngine({ maps, replay: new MemoryReplayLog() });
  const geo = await engine.forGame({
    gameId: "gam_1",
    mapVersionId,
    seekers: () => [],
    now: () => NOW,
    hiderStation,
    hider: () => null,
  });
  return geo.port;
}

Deno.test("Monaco: the device's answers and traces are the server's", async () => {
  const source = await monacoPackSource(fsReader("monaco"));
  const manifest = parseMapManifest(
    JSON.parse(new TextDecoder().decode(source.manifest)),
  );
  // The server's object store holds the version as the pipeline published it.
  const store = new MemoryBlobStore();
  await store.put(
    `maps/pm/${manifest.mapVersionId}/${source.manifestSha256}.manifest.json`,
    source.manifest,
  );
  for (const file of manifest.files) {
    if (file.status !== "present" || file.role === "basemap") continue;
    await store.put(file.path, (await source.read(file.path))!);
  }
  const server = await serverPort(
    store,
    manifest.mapVersionId,
    undefined,
    () => null,
  );
  const pack = await loadMapPack(source);
  const device = pack.geoPort({
    seekers: () => [],
    now: () => NOW,
    hiderStation: () => null,
  });

  const inputs: { id: string; input: GeoAnswerInput }[] = [
    ...hiderQuestions(),
    // Fix rules: 60 s and 50 m are the limits, inclusive.
    ...[
      ["at the age limit", fix("fontvieille", 60, 50)],
      ["too old", fix("fontvieille", 61)],
      ["too inaccurate", fix("fontvieille", 5, 51)],
      ["none", null],
    ].map(([id, hider]) => ({
      id: id as string,
      input: ask("radar.r3", "casino", hider as GeoFix | null),
    })),
    // A fix whose accuracy circle crosses the decision boundary.
    {
      id: "borderline",
      input: ask("radar.r3", "casino", {
        ...fix("fontvieille"),
        accuracyM: 50,
      }),
    },
  ];
  assert(inputs.length > 10);
  let answers = 0;
  for (const { id, input } of inputs) {
    const fromDevice = device.computeAnswer(input);
    const fromServer = server.computeAnswer(input);
    assertEquals(text(fromDevice), text(fromServer), id);
    if (fromDevice.status === "answer") answers++;
  }
  assert(answers >= hiderQuestions().length);
});

// ---- The golden cases -------------------------------------------------------

const golden = await buildGoldenMap();

const deg = (p: PointE7) => ({ lon: p[0] / 1e7, lat: p[1] / 1e7 });

function stationFix(index: number, at: Temporal.Instant): GeoFix {
  const sum = (a: readonly number[]) =>
    a.slice(0, index + 1).reduce((x, y) => x + y, 0);
  return {
    lon: sum(golden.bundle.stations.lonE6) / 1e6,
    lat: sum(golden.bundle.stations.latE6) / 1e6,
    accuracyM: 5,
    fixAt: at,
  };
}

/** The golden case's input as the rules hand it to the port. */
function portInput(input: GoldenInput): GeoAnswerInput {
  const at = Temporal.Instant.from(input.now);
  const seeker = (s: SeekerFix): GeoFix => ({
    ...deg(s.at),
    accuracyM: s.accuracyM,
    fixAt: at,
  });
  const hider: GeoFix | null = input.hider === null ? null : {
    ...deg(input.hider.at),
    accuracyM: input.hider.accuracyM,
    fixAt: at.subtract(Temporal.Duration.from(input.hider.age)),
  };
  const base = {
    question: input.question as QuestionDefId,
    units: input.units,
    now: at,
    hider,
  };
  if ("start" in input) {
    return {
      ...base,
      anchor: seeker(input.end),
      thermometer: { start: seeker(input.start), end: seeker(input.end) },
    };
  }
  if (input.question === "matching.station_name_length") {
    const i = golden.bundle.stations.id.indexOf(input.seekerStation);
    return { ...base, anchor: stationFix(i, at) };
  }
  if (input.question === "matching.transit_line") {
    return {
      ...base,
      anchor: stationFix(0, at),
      routePattern: String(input.pattern),
    };
  }
  return {
    ...base,
    anchor: seeker(input.anchor),
    ...(input.question === "radar.choose"
      ? {
        customRadius: {
          value: input.distance.value,
          unit: input.distance.unit,
        } as GeoAnswerInput["customRadius"],
      }
      : {}),
  };
}

const hiderStationOf = (c: GoldenCase): string | null =>
  "hiderStation" in c.input ? c.input.hiderStation : null;

Deno.test("golden cases: every answer and trace is the same on the device and the server", async () => {
  const store = new MemoryBlobStore();
  await publishBundle(store, golden.bundle);
  const extras = goldenExtras(golden);
  const pack = mapPackOf({ bundle: golden.bundle, extras });
  let station: string | null = null;
  const server = await serverPort(
    store,
    golden.bundle.mapVersionId,
    () => Promise.resolve(extras),
    () => station,
  );
  const device = pack.geoPort({
    seekers: () => [],
    now: () => NOW,
    hiderStation: () => station,
  });
  let n = 0;
  let answers = 0;
  for (const c of GOLDEN_CASES) {
    station = hiderStationOf(c);
    const input = portInput(c.input);
    const fromDevice = device.computeAnswer(input);
    assertEquals(text(fromDevice), text(server.computeAnswer(input)), c.id);
    n++;
    if (fromDevice.status === "answer") answers++;
  }
  assert(n > 100, "the golden set is large");
  assert(answers > 100, "most cases have an answer and a trace to compare");
});
