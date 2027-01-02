import { assert, assertEquals, assertRejects } from "@std/assert";
import {
  MirrorCurrent,
  mirrorKeys,
  PiecesManifest,
  selectPieces,
  widenBox,
} from "@jetlag/maps-protocol";
import { MemoryStore } from "../store.ts";
import { cutPieces } from "./cut.ts";
import { filterSha256 } from "./filter.ts";
import { ReplicationClient, sequencePath } from "./replication.ts";
import { childrenOf, splitStep, tileBox } from "./tiles.ts";
import type { MirrorHeader, MirrorTools } from "./tools.ts";
import { acquireLock, LockedError, runMirrorUpdate } from "./update.ts";
import { pruneKeys, sequenceOfKey } from "./versions.ts";

/**
 * Files of the fake tools are JSON: a header and points (each stands for an
 * object). Diffs add points; a box extract keeps the points in the box.
 */
interface FakeFile {
  header: Partial<MirrorHeader>;
  points: [number, number][];
}
const read = async (p: string) =>
  JSON.parse(await Deno.readTextFile(p)) as FakeFile;
const write = (p: string, f: FakeFile) =>
  Deno.writeTextFile(p, JSON.stringify(f));

function fakeTools(calls: string[]): MirrorTools {
  return {
    async header(pbf) {
      const h = (await read(pbf)).header;
      return {
        ...(h.timestamp ? { timestamp: h.timestamp } : {}),
        ...(h.sequence !== undefined ? { sequence: h.sequence } : {}),
      };
    },
    async applyChanges(input, changes, output, header) {
      calls.push(`apply ${changes.length} -> ${header.sequence}`);
      const f = await read(input);
      for (const c of changes) {
        const seq = Number(/(\d+)\.osc\.gz$/.exec(c)![1]);
        f.points.push([seq % 360 - 180 + 0.5, 1.5]);
      }
      await write(output, { header, points: f.points });
    },
    async tagsFilter(input, output, _e, header) {
      calls.push("filter");
      await write(output, { header, points: (await read(input)).points });
    },
    async extractBoxes(input, outputs, _r, header) {
      calls.push(`extract ${outputs.length}`);
      const points = (await read(input)).points;
      for (const o of outputs) {
        const [w, s, e, n] = o.box;
        await write(o.path, {
          header,
          points: points.filter(([x, y]) =>
            x >= w && x <= e && y >= s && y <= n
          ),
        });
      }
    },
    async isEmpty(pbf) {
      return (await read(pbf)).points.length === 0;
    },
  };
}

const AT = (seq: number) =>
  Temporal.Instant.from("2026-12-01T00:00:00Z").add({
    hours: 24 * (seq - 5000),
  });

/** A replication directory with states 5000..latest and their diffs. */
async function replicationDir(dir: string, latest: number): Promise<string> {
  const base = `${dir}/replication`;
  const state = (s: number) =>
    `sequenceNumber=${s}\ntimestamp=${
      AT(s).toString().replaceAll(":", "\\:")
    }\n`;
  for (let s = 5000; s <= latest; s++) {
    const p = `${base}/${sequencePath(s)}`;
    await Deno.mkdir(p.slice(0, p.lastIndexOf("/")), { recursive: true });
    await Deno.writeTextFile(`${p}.state.txt`, state(s));
    await Deno.writeTextFile(`${p}.osc.gz`, "diff");
  }
  await Deno.writeTextFile(`${base}/state.txt`, state(latest));
  return base;
}

/** A planet directory in the AWS layout, with an md5. */
async function planetDir(dir: string, at: Temporal.Instant): Promise<string> {
  const base = `${dir}/aws`;
  const p = `${base}/planet/pbf/2026`;
  await Deno.mkdir(p, { recursive: true });
  // Points in Europe and one in Japan: the cut has work to do.
  const points: [number, number][] = [];
  for (let i = 0; i < 40; i++) points.push([7 + i * 0.01, 43.7 + i * 0.01]);
  points.push([139.7, 35.7]);
  await write(`${p}/planet-261201.osm.pbf`, {
    header: { timestamp: at.toString() },
    points,
  });
  await write(`${p}/planet-261124.osm.pbf`, { header: {}, points: [] });
  const { md5File } = await import("./planet.ts");
  await Deno.writeTextFile(
    `${p}/planet-261201.osm.pbf.md5`,
    `${await md5File(`${p}/planet-261201.osm.pbf`)}  planet-261201.osm.pbf\n`,
  );
  return base;
}

async function setup(latest: number) {
  const dir = await Deno.makeTempDir();
  const replication = await replicationDir(dir, latest);
  // The planet is from between states 5000 and 5001.
  const planetBase = await planetDir(dir, AT(5000).add({ hours: 3 }));
  const calls: string[] = [];
  const store = new MemoryStore();
  let clock = Temporal.Instant.from("2027-01-01T04:00:00Z");
  const options = {
    dir: `${dir}/osm`,
    planetBase,
    replicationBase: replication,
    maxPieceBytes: 600,
    maxZoom: 12,
    keep: 2,
    batch: 3,
    uploadPlanet: true,
  };
  const deps = () => ({
    store,
    tools: fakeTools(calls),
    replication: new ReplicationClient({ base: replication }),
    now: () => (clock = clock.add({ seconds: 1 })),
    log: () => {},
  });
  return { dir, replication, calls, store, options, deps };
}

Deno.test("bootstrap, catch-up in batches, filter, cut and publish", async () => {
  const t = await setup(5007);
  try {
    const result = await runMirrorUpdate(t.options, t.deps());
    // The planet is after state 5000: diffs 5001..5007, three per apply.
    assertEquals(result.applied, [5001, 5002, 5003, 5004, 5005, 5006, 5007]);
    assertEquals(t.calls.filter((c) => c.startsWith("apply")), [
      "apply 3 -> 5003",
      "apply 3 -> 5006",
      "apply 1 -> 5007",
    ]);
    assertEquals(result.sequence, 5007);
    const current = MirrorCurrent.parse(
      JSON.parse(
        new TextDecoder().decode((await t.store.get(mirrorKeys.current))!),
      ),
    );
    assertEquals(current.sequence, 5007);
    assertEquals(current.timestamp, AT(5007).toString());
    assertEquals(current.planet?.key, mirrorKeys.planet(5007));
    const manifest = PiecesManifest.parse(
      JSON.parse(
        new TextDecoder().decode((await t.store.get(current.manifest.key))!),
      ),
    );
    assertEquals(manifest.filterSha256, filterSha256());
    assertEquals(manifest.pieces.length, current.pieceCount);
    assert(manifest.pieces.length >= 2);
    for (const p of manifest.pieces) {
      assert(p.bytes <= 600 || p.id.startsWith("12/"), p.id);
      assert(t.store.objects.has(p.key), p.key);
    }
    // Every point is in exactly one piece (the fake has no relations).
    const counts = manifest.pieces.map((p) =>
      (JSON.parse(
        new TextDecoder().decode(t.store.objects.get(p.key)!),
      ) as FakeFile).points.length
    );
    assertEquals(counts.reduce((a, b) => a + b, 0), 41 + 7);
    // The local state is where the planet is.
    assertEquals(
      JSON.parse(await Deno.readTextFile(`${t.options.dir}/state.json`)),
      { sequence: 5007, timestamp: AT(5007).toString() },
    );

    // A second run with nothing new publishes nothing.
    t.calls.length = 0;
    const again = await runMirrorUpdate(t.options, t.deps());
    assertEquals(again.published, false);
    assertEquals(t.calls, []);

    // Two days later: two diffs, a new version, the oldest pruned.
    await replicationDir(t.dir, 5009);
    const next = await runMirrorUpdate(t.options, t.deps());
    assertEquals(next.applied, [5008, 5009]);
    await replicationDir(t.dir, 5010);
    const third = await runMirrorUpdate(t.options, t.deps());
    assert(third.pruned > 0);
    const left = new Set(
      [...t.store.objects.keys()].map(sequenceOfKey).filter((s) =>
        s !== undefined
      ),
    );
    assertEquals([...left].sort(), [5009, 5010]);
  } finally {
    await Deno.remove(t.dir, { recursive: true });
  }
});

Deno.test("a lost volume is restored from the bucket's planet", async () => {
  const t = await setup(5003);
  try {
    await runMirrorUpdate(t.options, t.deps());
    await Deno.remove(t.options.dir, { recursive: true });
    await replicationDir(t.dir, 5004);
    // The AWS planet is gone too: only the bucket can restore it.
    await Deno.remove(`${t.options.planetBase}`, { recursive: true });
    const result = await runMirrorUpdate(t.options, t.deps());
    assertEquals(result.applied, [5004]);
  } finally {
    await Deno.remove(t.dir, { recursive: true });
  }
});

Deno.test("a planet whose md5 is wrong is refused", async () => {
  const t = await setup(5002);
  try {
    const p =
      `${t.options.planetBase}/planet/pbf/2026/planet-261201.osm.pbf.md5`;
    await Deno.writeTextFile(p, `${"0".repeat(32)}  planet-261201.osm.pbf\n`);
    await assertRejects(
      () => runMirrorUpdate(t.options, t.deps()),
      Error,
      "md5",
    );
  } finally {
    await Deno.remove(t.dir, { recursive: true });
  }
});

Deno.test("the lock lets one run at a time and takes over a stale one", async () => {
  const dir = await Deno.makeTempDir();
  try {
    let now = Temporal.Instant.from("2027-01-01T00:00:00Z");
    const release = await acquireLock(`${dir}/lock`, () => now);
    await assertRejects(
      () => acquireLock(`${dir}/lock`, () => now),
      LockedError,
    );
    now = now.add({ hours: 21 });
    const second = await acquireLock(`${dir}/lock`, () => now);
    await second();
    await release();
    await (await acquireLock(`${dir}/lock`, () => now))();
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("pruning keeps the newest versions and never the current one", () => {
  const keys = [5001, 5002, 5003, 5004].flatMap((s) => [
    mirrorKeys.planet(s),
    mirrorKeys.filtered(s),
    mirrorKeys.manifest(s),
    mirrorKeys.piece(s, "3/4/2"),
  ]).concat([mirrorKeys.current, "osm/pieces/notaseq/x", "sources/osm/x"]);
  const gone = pruneKeys(keys, 5004, 2);
  assertEquals(
    [...new Set(gone.map(sequenceOfKey))].sort(),
    [5001, 5002],
  );
  assert(!gone.includes(mirrorKeys.current));
  // A current that is not the newest (a run is writing a newer one).
  const gone2 = pruneKeys(keys, 5002, 2);
  assertEquals(gone2, []);
  assertEquals(
    [...new Set(pruneKeys(keys, 5003, 1).map(sequenceOfKey))].sort(),
    [5001, 5002],
  );
});

Deno.test("tiles: boxes reach the poles, children cover the parent", () => {
  assertEquals(tileBox({ z: 0, x: 0, y: 0 }), [-180, -90, 180, 90]);
  const [w, s, e, n] = tileBox({ z: 1, x: 1, y: 0 });
  assertEquals([w, s, e, n], [0, 0, 180, 90]);
  const kids = childrenOf({ z: 3, x: 4, y: 2 }, 3);
  assertEquals(kids.length, 64);
  assertEquals(kids[0], { z: 6, x: 32, y: 16 });
  assertEquals(splitStep(0, 10), 1);
  assertEquals(splitStep(6, 10), 1);
  assertEquals(splitStep(10, 10), 0);
});

Deno.test("a border reads only the pieces its frame touches", () => {
  const tiles = [{ z: 6, x: 56, y: 25 }]; // Japan
  for (let x = 131; x <= 135; x++) {
    for (let y = 91; y <= 95; y++) tiles.push({ z: 8, x, y });
  }
  const pieces = tiles.map((t) => ({
    id: `${t.z}/${t.x}/${t.y}`,
    bbox: tileBox(t),
    key: `k${t.x}`,
    bytes: 1,
    sha256: "0".repeat(64),
  }));
  // Monaco (in 8/133/93) and its 50 km frame, which reaches into the tiles
  // west (7.03 E) and north (44.09 N) of it.
  const frame = widenBox([7.409, 43.724, 7.44, 43.752], 50_000);
  assertEquals(selectPieces({ pieces }, frame).map((p) => p.id).sort(), [
    "8/132/92",
    "8/132/93",
    "8/133/92",
    "8/133/93",
  ]);
  assertEquals(
    selectPieces({ pieces }, [139.5, 33, 140, 34]).map((p) => p.id),
    [
      "6/56/25",
    ],
  );
});

Deno.test("cutPieces stops at the size limit or the last zoom", async () => {
  const dir = await Deno.makeTempDir();
  try {
    const input = `${dir}/in.osm.pbf`;
    const points: [number, number][] = [];
    for (let i = 0; i < 200; i++) points.push([7.4, 43.7]); // one spot
    await write(input, { header: {}, points });
    const calls: string[] = [];
    const header = {
      sequence: 1,
      timestamp: "2027-01-01T00:00:00Z",
      baseUrl: "",
    };
    const leaves = await cutPieces(
      input,
      `${dir}/pieces`,
      { maxBytes: 100, maxZoom: 7, boxesPerPass: 2 },
      fakeTools(calls),
      header,
    );
    // Everything is on one spot: one leaf at the last zoom, over the limit.
    assertEquals(leaves.map((l) => l.tile.z), [7]);
    // Seven levels of four boxes, two boxes per pass.
    assertEquals(calls, Array(14).fill("extract 2"));
    // A small input is one piece: the input itself.
    await write(input, { header: {}, points: [[1, 1]] });
    const one = await cutPieces(
      input,
      `${dir}/p2`,
      { maxBytes: 1e6, maxZoom: 7 },
      fakeTools([]),
      header,
    );
    assertEquals(one.map((l) => [l.tile.z, l.path]), [[0, input]]);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});
