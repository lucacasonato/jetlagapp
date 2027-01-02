// A map pipeline for the e2e suites (05 §17.6). The real one downloads OSM
// extracts and basemaps, which tests must not do, so this answers every build
// with the Monaco fixture (`packages/fixtures/maps/monaco`), as the job
// protocol of `@jetlag/maps-protocol` says: `POST /v1/jobs` and the events
// stream. Each build is its own version: the fixture's files are published
// again under `mv_<inputHash>` in the api's blob store, with the bundle's
// version id changed to match, so two maps of a suite never share a version.
// It also writes a candidates file made from the bundle's stations, so the
// curation routes have something to read. It ignores the inputs otherwise.
import {
  type BuildEvent,
  BuildRequest,
  type BuildSummary,
  CANDIDATES_FORMAT,
  CANDIDATES_FORMAT_VERSION,
  type CandidatesFile,
  type MirrorCurrent,
  mirrorKeys,
  type PiecesManifest,
} from "../../../../pipelines/maps/protocol/src/mod.ts";
import { FsBlobStore } from "../../../../server/src/drivers/blob.ts";

const FIXTURE_DIR = new URL(
  "../../../../packages/fixtures/maps/monaco/",
  import.meta.url,
);
const FIXTURE_MANIFEST =
  "f95ad07d072c2949f5cb97a7ee2a04d75fe92112f8aae0b38adb212a2da086b8.manifest.json";

interface ManifestFile {
  id: string;
  status: string;
  path?: string;
  sha256?: string;
  bytes?: number;
  [key: string]: unknown;
}

interface Manifest {
  mapVersionId: string;
  files: ManifestFile[];
  stats: { stationCount: number };
  sizes: {
    gameDataBytes: number;
    basemapBytesByMaxZoom: Record<string, number>;
  };
  sourceSnapshot: { osmReplicationAt: string };
  [key: string]: unknown;
}

interface Job {
  request: BuildRequest;
  events: BuildEvent[];
}

async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    bytes as Uint8Array<ArrayBuffer>,
  );
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function pipe(
  bytes: Uint8Array,
  stream: CompressionStream | DecompressionStream,
): Promise<Uint8Array> {
  const out = new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(
    stream,
  );
  return new Uint8Array(await new Response(out).arrayBuffer());
}

const read = (name: string) => Deno.readFile(new URL(name, FIXTURE_DIR));
const basename = (path: string) => path.slice(path.lastIndexOf("/") + 1);

export interface FixturePipeline {
  url: string;
  /** Builds it has answered, for a spec that wants to know. */
  readonly builds: number;
  stop(): Promise<void>;
}

/** Publishes the fixture as `mv_<inputHash>` and returns the build's summary. */
async function publish(
  store: FsBlobStore,
  inputHash: string,
): Promise<BuildSummary> {
  const manifest = JSON.parse(
    new TextDecoder().decode(await read(FIXTURE_MANIFEST)),
  ) as Manifest;
  const versionId = `mv_${inputHash}`;
  const prefix = `maps/pm/${versionId}/`;
  let stations: CandidatesFile["stations"] = [];
  for (const file of manifest.files) {
    if (file.status !== "present" || file.path === undefined) continue;
    let bytes: Uint8Array = await read(basename(file.path));
    let name = basename(file.path);
    if (file.id === "bundle") {
      const bundle = JSON.parse(
        new TextDecoder().decode(
          await pipe(bytes, new DecompressionStream("gzip")),
        ),
      );
      bundle.mapVersionId = versionId;
      stations = stationsOf(bundle);
      bytes = await pipe(
        new TextEncoder().encode(JSON.stringify(bundle)),
        new CompressionStream("gzip"),
      );
      file.sha256 = await sha256(bytes);
      // The manifest's game data size is the sum of its files.
      manifest.sizes.gameDataBytes += bytes.byteLength - (file.bytes ?? 0);
      file.bytes = bytes.byteLength;
      name = `${file.sha256}.json.gz`;
    }
    file.path = `${prefix}${name}`;
    await store.put(file.path, bytes);
  }
  manifest.mapVersionId = versionId;
  const manifestBytes = new TextEncoder().encode(JSON.stringify(manifest));
  const manifestSha256 = await sha256(manifestBytes);
  const manifestPath = `${prefix}${manifestSha256}.manifest.json`;
  await store.put(manifestPath, manifestBytes);

  const candidates: CandidatesFile = {
    format: CANDIDATES_FORMAT,
    formatVersion: CANDIDATES_FORMAT_VERSION,
    mapVersionId: versionId,
    country: "MC",
    genericAdminDefaults: false,
    divisions: [],
    sourceSnapshot: {
      osmReplicationAt: manifest.sourceSnapshot.osmReplicationAt,
    },
    review: { transit: [], coastline: [], bodyOfWater: [] },
    stations,
    orphans: { features: [], transit: [] },
    categories: {},
  };
  const candidateBytes = await pipe(
    new TextEncoder().encode(JSON.stringify(candidates)),
    new CompressionStream("gzip"),
  );
  const candidateSha = await sha256(candidateBytes);
  const candidatePath = `${prefix}${candidateSha}.candidates.json.gz`;
  await store.put(candidatePath, candidateBytes);

  const basemapBytes = Object.values(manifest.sizes.basemapBytesByMaxZoom)
    .reduce((a, b) => Math.max(a, b), 0);
  return {
    mapVersionId: versionId as BuildSummary["mapVersionId"],
    manifestPath,
    manifestSha256,
    cached: false,
    stationCount: manifest.stats.stationCount,
    gameDataBytes: manifest.sizes.gameDataBytes,
    basemapBytes,
    candidates: { path: candidatePath, sha256: candidateSha },
  };
}

interface BundleStations {
  strings: string[];
  stations: { id: string[]; name: number[]; lonE6: number[]; latE6: number[] };
  lines: { id: string[] };
  patterns: { line: number[]; station: number[][] };
}

/** The bundle's stations as the curation tools read them: one member each. */
function stationsOf(bundle: BundleStations): CandidatesFile["stations"] {
  const lines = bundle.stations.id.map(() => new Set<string>());
  bundle.patterns.line.forEach((line, p) => {
    for (const s of bundle.patterns.station[p] ?? []) {
      lines[s]?.add(bundle.lines.id[line]!);
    }
  });
  // The bundle's coordinates are delta-encoded; the candidates file's are not.
  let lonE6 = 0;
  let latE6 = 0;
  return bundle.stations.id.map((id, i) => {
    lonE6 += bundle.stations.lonE6[i]!;
    latE6 += bundle.stations.latE6[i]!;
    return {
      id,
      name: bundle.strings[bundle.stations.name[i]!] ?? id,
      lonE6,
      latE6,
      members: [id],
      anchor: id,
      lines: [...lines[i]!].sort(),
    };
  });
}

/**
 * Puts a mirror of the OSM planet in the api's maps bucket (02 §2.2.1), so the
 * api picks regions from it, as in production: one piece, the whole world,
 * the size of the Monaco extract. Builds ignore it (they are the fixture).
 */
export async function seedFixtureMirror(blobDir: string): Promise<void> {
  const store = new FsBlobStore(blobDir);
  const sequence = 5224;
  const timestamp = "2026-12-22T00:00:00Z";
  const manifest: PiecesManifest = {
    format: 1,
    sequence,
    timestamp,
    createdAt: timestamp,
    filterSha256: "0".repeat(64),
    completeRelations: ["multipolygon", "boundary"],
    pieces: [{
      id: "0/0/0",
      bbox: [-180, -90, 180, 90],
      key: mirrorKeys.piece(sequence, "0/0/0"),
      bytes: 662_000,
      sha256: "0".repeat(64),
    }],
  };
  const bytes = new TextEncoder().encode(JSON.stringify(manifest));
  await store.put(`maps/${mirrorKeys.manifest(sequence)}`, bytes);
  const current: MirrorCurrent = {
    format: 1,
    sequence,
    timestamp,
    updatedAt: timestamp,
    filtered: { key: mirrorKeys.filtered(sequence), bytes: 662_000 },
    manifest: { key: mirrorKeys.manifest(sequence), bytes: bytes.byteLength },
    pieceCount: 1,
    piecesBytes: 662_000,
  };
  await store.put(
    `maps/${mirrorKeys.current}`,
    new TextEncoder().encode(JSON.stringify(current)),
  );
}

/**
 * Starts the pipeline on `port`. Files go to `blobDir`, the api's `BLOB_DIR`.
 * `token` is the bearer token the api sends.
 */
export function startFixturePipeline(
  options: { port: number; blobDir: string; token: string },
): FixturePipeline {
  const store = new FsBlobStore(options.blobDir);
  const jobs = new Map<string, Job>();
  let builds = 0;
  const now = () => Temporal.Now.instant().toString();

  async function run(job: Job): Promise<void> {
    const { buildId, inputHash } = job.request;
    const base = () => ({
      seq: job.events.length + 1,
      at: now(),
      buildId,
      inputHash,
      attempt: 1,
    });
    job.events.push({ ...base(), type: "job.queued" });
    job.events.push({
      ...base(),
      type: "step.started",
      step: "bundle",
      index: 1,
      count: 1,
    });
    const result = await publish(store, inputHash);
    job.events.push({
      ...base(),
      type: "step.finished",
      step: "bundle",
      cached: false,
      duration: "PT0S",
    });
    job.events.push({ ...base(), type: "job.succeeded", result });
    builds++;
  }

  const server = Deno.serve(
    { port: options.port, hostname: "127.0.0.1", onListen: () => {} },
    async (request) => {
      if (
        request.headers.get("authorization") !== `Bearer ${options.token}`
      ) return new Response(null, { status: 401 });
      const url = new URL(request.url);
      if (request.method === "POST" && url.pathname === "/v1/jobs") {
        const parsed = BuildRequest.safeParse(await request.json());
        if (!parsed.success) return new Response(null, { status: 422 });
        let job = jobs.get(parsed.data.inputHash);
        const created = job === undefined;
        if (job === undefined) {
          job = { request: parsed.data, events: [] };
          jobs.set(parsed.data.inputHash, job);
          await run(job);
        }
        return Response.json({
          status: {
            inputHash: job.request.inputHash,
            buildId: job.request.buildId,
            state: "succeeded",
            attempt: 1,
            lastSeq: job.events.length,
          },
          created,
        });
      }
      const events = /^\/v1\/jobs\/([0-9a-f]{64})\/events$/.exec(url.pathname);
      if (request.method === "GET" && events !== null) {
        const job = jobs.get(events[1]!);
        if (job === undefined) return new Response(null, { status: 404 });
        const after = Number(url.searchParams.get("after") ?? 0);
        const body = job.events.filter((e) => e.seq > after)
          .map((e) => `${JSON.stringify(e)}\n`).join("");
        return new Response(body, {
          headers: { "content-type": "application/x-ndjson" },
        });
      }
      if (url.pathname === "/readyz") return new Response("ok");
      return new Response(null, { status: 404 });
    },
  );
  return {
    url: `http://127.0.0.1:${options.port}`,
    get builds() {
      return builds;
    },
    stop: () => server.shutdown(),
  };
}
