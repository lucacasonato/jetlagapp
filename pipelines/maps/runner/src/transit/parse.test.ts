import { assert, assertEquals, assertRejects } from "@std/assert";
import { fileURLToPath } from "node:url";
import { MINI_GTFS } from "../testing.ts";
import { csvRecords, csvRows, parseRecord } from "./csv.ts";
import { dayNumber, dayString, readGtfs, weekdayOf } from "./gtfs.ts";
import { gtfsMode, osmStopModes } from "./modes.ts";
import { nameSimilarity, normalizeName } from "./names.ts";
import { parseOpl } from "./osm.ts";
import { simplify, trimToBBox } from "./geo.ts";
import { fixtureOsm, gtfsOptions } from "./testing.ts";
import { ZipArchive, ZipError } from "./zip.ts";

const bytes = (text: string) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      // Two chunks, cut in the middle, to exercise the buffering.
      const all = new TextEncoder().encode(text);
      const cut = Math.floor(all.length / 2);
      controller.enqueue(all.subarray(0, cut));
      controller.enqueue(all.subarray(cut));
      controller.close();
    },
  });

async function collect<T>(it: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const x of it) out.push(x);
  return out;
}

Deno.test("csv: quotes, embedded commas and newlines, CRLF and BOM", async () => {
  assertEquals(parseRecord('a,"b,c","d ""e"""'), ["a", "b,c", 'd "e"']);
  const text = '﻿id,name\r\n1,"Line one\nline two"\r\n2,plain\r\n\r\n3,last';
  assertEquals(await collect(csvRecords(bytes(text))), [
    ["id", "name"],
    ["1", "Line one\nline two"],
    ["2", "plain"],
    ["3", "last"],
  ]);
  const rows: string[][] = [];
  for await (const row of csvRows(bytes("a, b ,c\n1, x ,\n"))) {
    rows.push([row("a"), row("b"), row("c"), row("missing")]);
  }
  assertEquals(rows, [["1", "x", "", ""]]);
});

/** A zip with stored (uncompressed) entries, as the smallest writer that is still valid. */
function storedZip(files: Record<string, string>): Uint8Array {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const n = enc.encode(name);
    const d = enc.encode(text);
    const local = new Uint8Array(30 + n.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint32(18, d.length, true);
    lv.setUint32(22, d.length, true);
    lv.setUint16(26, n.length, true);
    local.set(n, 30);
    const entry = new Uint8Array(46 + n.length);
    const ev = new DataView(entry.buffer);
    ev.setUint32(0, 0x02014b50, true);
    ev.setUint16(4, 20, true);
    ev.setUint16(6, 20, true);
    ev.setUint32(20, d.length, true);
    ev.setUint32(24, d.length, true);
    ev.setUint16(28, n.length, true);
    ev.setUint32(42, offset, true);
    entry.set(n, 46);
    central.push(entry);
    parts.push(local, d);
    offset += local.length + d.length;
  }
  const size = central.reduce((s, e) => s + e.length, 0);
  const end = new Uint8Array(22);
  const v = new DataView(end.buffer);
  v.setUint32(0, 0x06054b50, true);
  v.setUint16(8, central.length, true);
  v.setUint16(10, central.length, true);
  v.setUint32(12, size, true);
  v.setUint32(16, offset, true);
  return new Uint8Array([...parts, ...central, end].flatMap((p) => [...p]));
}

Deno.test("zip: deflated and stored entries are streamed, names are matched by base name", async () => {
  const zip = await ZipArchive.open(fileURLToPath(MINI_GTFS));
  assert(zip.has("stops.txt") && zip.has("stop_times.txt"));
  const text = await new Response(await zip.stream("agency.txt")).text();
  assert(text.startsWith("agency_id,agency_name"));

  const path = await Deno.makeTempFile({ suffix: ".zip" });
  try {
    await Deno.writeFile(path, storedZip({ "feed/Stops.TXT": "a,b\n1,2\n" }));
    const stored = await ZipArchive.open(path);
    assertEquals(
      await new Response(await stored.stream("stops.txt")).text(),
      "a,b\n1,2\n",
    );
    await Deno.writeTextFile(path, "not a zip file at all, just text");
    await assertRejects(() => ZipArchive.open(path), ZipError);
  } finally {
    await Deno.remove(path);
  }
});

Deno.test("dates: day numbers, weekdays and strings agree with the calendar", () => {
  assertEquals(dayNumber(1970, 1, 1), 0);
  assertEquals(dayString(dayNumber(2026, 12, 25)), "2026-12-25");
  assertEquals(dayString(dayNumber(2028, 2, 29)), "2028-02-29");
  // 2026-12-25 is a Friday, 2027-01-03 a Sunday.
  assertEquals(weekdayOf(dayNumber(2026, 12, 25)), 4);
  assertEquals(weekdayOf(dayNumber(2027, 1, 3)), 6);
  assertEquals(weekdayOf(-1), 2); // 1969-12-31 was a Wednesday
});

Deno.test("gtfs: stops, patterns, service days and shapes of the fixture feed", async () => {
  const data = await readGtfs(fileURLToPath(MINI_GTFS), gtfsOptions());
  assertEquals(data.timezone, "Europe/Monaco");
  assertEquals(data.agencyNames, ["Fixture Transit Co"]);
  // A quoted comma in a stop name survives.
  assertEquals(data.stops.get("S1a")!.name, "Fixture Central, Platform 1");
  // Far Away is outside the border, so nothing is served there.
  assertEquals(data.stops.get("S4")!.inBox, false);
  assertEquals(data.stops.get("S4")!.served, 0);
  // Harbour Road is only passed by the tram: the bus serves it.
  assertEquals(data.stops.get("S2")!.served, 16);
  assertEquals(data.routes.size, 3);
  // The night bus has a single stop in the border, so it has no pattern.
  assertEquals(data.patterns.length, 5);
  assertEquals(data.patterns.map((p) => p.tripCount), [2, 1, 1, 1, 1]);
  assertEquals(data.patterns[0]!.flags, "101");
  assertEquals(data.shapes.get("SH1")!.length, 5);
  // WK runs Monday to Friday except the 25th; WE adds that Friday.
  assertEquals(data.services.get("WK")!.weekdayMask, 0b0011111);
  assertEquals(data.services.get("WE")!.weekdayMask, 0b1110000);
  assertEquals(dayString(data.services.get("WE")!.first), "2026-12-05");
});

Deno.test("gtfs: the mode filter, route and agency filters, and drop-shapes", async () => {
  const path = fileURLToPath(MINI_GTFS);
  const bus = await readGtfs(path, gtfsOptions({ modes: new Set(["bus"]) }));
  assertEquals([...bus.routes.keys()].sort(), ["R2", "R3"]);
  assertEquals(bus.stops.get("S1a")!.served, 0);

  const without = await readGtfs(
    path,
    gtfsOptions({ excludeRoutes: new Set(["R2"]) }),
  );
  assertEquals([...without.routes.keys()].sort(), ["R1", "R3"]);

  const nobody = await readGtfs(
    path,
    gtfsOptions({ agencies: new Set(["other"]) }),
  );
  assertEquals(nobody.routes.size, 0);
  const dropped = await readGtfs(
    path,
    gtfsOptions({ dropAgencyNames: new Set(["Fixture Transit Co"]) }),
  );
  assertEquals(dropped.routes.size, 0);

  const noShapes = await readGtfs(path, gtfsOptions({ dropShapes: true }));
  assertEquals(noShapes.shapes.size, 0);
});

Deno.test("modes: GTFS route types and OSM tags", () => {
  assertEquals(
    [0, 1, 2, 3, 4, 7, 12, 109, 401, 405, 715, 900, 1000, 1400, 1700].map(
      gtfsMode,
    ),
    [
      "tram",
      "metro",
      "rail",
      "bus",
      "ferry",
      "funicular",
      "monorail",
      "rail",
      "metro",
      "monorail",
      "bus",
      "tram",
      "ferry",
      "funicular",
      null,
    ],
  );
  assertEquals(osmStopModes({ railway: "station", station: "subway" }), [
    "metro",
  ]);
  assertEquals(osmStopModes({ railway: "station" }), ["rail"]);
  assertEquals(osmStopModes({ highway: "bus_stop" }), ["bus"]);
  assertEquals(
    osmStopModes({ public_transport: "station", bus: "yes", tram: "yes" }),
    ["tram", "bus"],
  );
  assertEquals(osmStopModes({ amenity: "cafe" }), []);
});

Deno.test("names: platform suffixes and generic words are ignored, real differences are not", () => {
  assertEquals(
    normalizeName("Zürich Hauptbahnhof (Bstg A)"),
    "zurich hauptbahnhof",
  );
  assertEquals(normalizeName("Gare de Lyon Voie 4"), "de lyon");
  assertEquals(normalizeName("Fixture Central, Platform 1"), "fixture central");
  assertEquals(normalizeName("Bern Bahnhof"), "bern");
  assertEquals(normalizeName("CHAPELLE ST-ROMAN"), "chapelle saint roman");
  assertEquals(nameSimilarity("Chapelle Saint-Roman", "CHAPELLE ST-ROMAN"), 1);
  assertEquals(normalizeName("Quai Alt"), "quai alt");
  assertEquals(nameSimilarity("Hill Top", "hill top (Gleis 3)"), 1);
  assertEquals(nameSimilarity("", "Anything"), 1);
  assert(nameSimilarity("Quay", "Quai Alt") < 0.8);
  assert(nameSimilarity("Bahnhofstrasse", "Bahnhofstrasze") >= 0.8);
});

Deno.test("geo: simplify keeps what matters, trim keeps the part near the border", () => {
  const line: [number, number][] = [[0, 0], [0.001, 0.00001], [0.002, 0], [
    0.002,
    0.002,
  ]];
  assertEquals(simplify(line, 5), [[0, 0], [0.002, 0], [0.002, 0.002]]);
  const path: [number, number][] = [[0, 0], [1, 1], [2, 2], [3, 3], [9, 9]];
  assertEquals(trimToBBox(path, [1.5, 1.5, 2.5, 2.5]), [[1, 1], [2, 2], [
    3,
    3,
  ]]);
  assertEquals(trimToBBox(path, [20, 20, 30, 30]), []);
});

Deno.test("osm: OPL escapes, ways and relations; the fixture's stops, stop area and route", async () => {
  const data = parseOpl([
    "n1 v1 dV x7.5 y43.5 Tname=A%20%B%2c%,note=x%3d%y",
    "n2 v1 dV x7.6 y43.6",
    "n3 v1 dV",
    "w5 v1 dV Nn1,n2 Thighway=residential",
    "r7 v1 dV Ttype=route Mn1@stop,w5@,r9@x",
  ]);
  assertEquals(data.nodes.get(1)!.tags, { name: "A B,", note: "x=y" });
  assertEquals(data.nodes.has(3), false);
  assertEquals(data.ways.get(5)!.refs, [1, 2]);
  assertEquals(data.relations.get(7)!.members, [
    { type: "n", ref: 1, role: "stop" },
    { type: "w", ref: 5, role: "" },
    { type: "r", ref: 9, role: "x" },
  ]);

  const osm = await fixtureOsm();
  // The far-away station is outside the border. The platform is only a route member.
  assertEquals(osm.candidates.map((c) => c.ref).sort(), [
    "osm:n1",
    "osm:n20",
    "osm:n21",
    "osm:n22",
  ]);
  assertEquals(osm.groups, [["osm:n21", "osm:n22"]]);
  assertEquals(osm.lines.map((l) => [l.ref, l.name, l.mode, l.color]), [[
    "osm:r31",
    "R1",
    "rail",
    0xaa0000,
  ]]);
  assertEquals(osm.patterns.length, 1);
  assertEquals(osm.patterns[0]!.stops, ["osm:n1", "osm:n22", "osm:n21"]);
  assertEquals(osm.patterns[0]!.headsign, "Fixture Marina");
  assert(osm.patterns[0]!.shape.length >= 2);
});
