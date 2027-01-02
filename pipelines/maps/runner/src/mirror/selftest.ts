// Self-test of the mirror with the real tools (`maps-pipeline selftest`):
// the fixture extracts stand in for the planet. It runs the mirror's update
// (bootstrap, filter, cut into several pieces, manifest), builds the fixture
// maps from the pieces and checks that they publish the same files as the
// builds from the extract. Offline.
import { type BuildInputs, makeBuildRequest } from "@jetlag/maps-protocol";
import { type BuildDeps, runBuild } from "../build.ts";
import { MemoryStore } from "../store.ts";
import { exec } from "../tools.ts";
import { compareBuilds } from "./compare.ts";
import { md5File } from "./planet.ts";
import { ReplicationClient, sequencePath } from "./replication.ts";
import { ProcessMirrorTools } from "./tools.ts";
import { runMirrorUpdate } from "./update.ts";

const SEQUENCE = 1000;

/**
 * Puts `pbf` in a directory laid out as the AWS planet bucket, with a
 * replication header, and a replication directory whose newest state is the
 * planet's: no diffs to apply.
 */
async function fakePlanet(
  pbf: string,
  timestamp: Temporal.Instant,
  dir: string,
): Promise<{ planetBase: string; replicationBase: string }> {
  const planetBase = `${dir}/planet-src`;
  const year = `${planetBase}/planet/pbf/2026`;
  await Deno.mkdir(year, { recursive: true });
  const planet = `${year}/planet-261222.osm.pbf`;
  await exec("osmium", [
    "cat",
    "--overwrite",
    `--output-header=osmosis_replication_timestamp=${timestamp}`,
    "-o",
    planet,
    pbf,
  ]);
  await Deno.writeTextFile(
    `${planet}.md5`,
    `${await md5File(planet)}  planet-261222.osm.pbf\n`,
  );
  const replicationBase = `${dir}/replication`;
  const state = `sequenceNumber=${SEQUENCE}\ntimestamp=${
    timestamp.toString().replaceAll(":", "\\:")
  }\n`;
  const path = sequencePath(SEQUENCE);
  await Deno.mkdir(`${replicationBase}/${path.slice(0, 7)}`, {
    recursive: true,
  });
  await Deno.writeTextFile(`${replicationBase}/state.txt`, state);
  await Deno.writeTextFile(`${replicationBase}/${path}.state.txt`, state);
  return { planetBase, replicationBase };
}

/** Builds `inputs` from its extract and from the mirror; throws on a difference. */
export async function assertMirrorChangesNothing(
  inputs: BuildInputs,
  extract: string,
  deps: Omit<BuildDeps, "store">,
  log: (line: string) => void,
): Promise<void> {
  const dir = await Deno.makeTempDir({
    dir: deps.config.workDir,
    prefix: "mirror-",
  });
  try {
    const fromExtract = new MemoryStore();
    const a = await runBuild(
      await makeBuildRequest("selftest-extract", inputs),
      { ...deps, store: fromExtract },
      () => {},
    );
    const timestamp = await deps.tools.replicationTimestamp(extract);
    const fake = await fakePlanet(extract, timestamp, dir);
    const mirror = new MemoryStore();
    const update = await runMirrorUpdate({
      dir: `${dir}/osm`,
      planetBase: fake.planetBase,
      replicationBase: fake.replicationBase,
      // Tiny pieces, so that the fixture is cut into several.
      maxPieceBytes: 256,
      maxZoom: 13,
      boxesPerPass: 2,
      keep: 2,
      batch: 7,
      uploadPlanet: true,
    }, {
      store: mirror,
      tools: new ProcessMirrorTools(),
      replication: new ReplicationClient({ base: fake.replicationBase }),
      now: deps.now,
      log: () => {},
    });
    if (update.pieces < 2) {
      throw new Error(`mirror self-test: ${update.pieces} piece(s)`);
    }
    // The same cached feeds (their fetch time is in the snapshot).
    for (const [key, bytes] of fromExtract.objects) {
      if (key.startsWith("sources/") && !key.startsWith("sources/osm")) {
        mirror.objects.set(key, bytes);
      }
    }
    const b = await runBuild(
      await makeBuildRequest("selftest-mirror", {
        ...inputs,
        region: "planet",
      }),
      { ...deps, store: mirror },
      () => {},
    );
    const diff = await compareBuilds(
      fromExtract,
      a.manifestPath,
      mirror,
      b.manifestPath,
    );
    if (
      diff.differ.length > 0 ||
      JSON.stringify(diff.snapshot) !== '["osmSequence"]'
    ) {
      throw new Error(
        `mirror self-test: ${inputs.region} differs: ${JSON.stringify(diff)}`,
      );
    }
    log(
      `mirror selftest ok: ${inputs.region} from ${update.pieces} pieces, ` +
        `${diff.same.length} files the same, ${diff.sameButVersion.length} ` +
        `the same but for the version id (${diff.sameButVersion.join(", ")})`,
    );
  } finally {
    await Deno.remove(dir, { recursive: true }).catch(() => {});
  }
}
