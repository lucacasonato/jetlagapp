import { createHash } from "node:crypto";
import {
  artifactKey,
  degToE6,
  type LayerFileKey,
  MapManifest,
  type MapVersionId,
  parseArtifactKey,
} from "@jetlag/geo/format";
import {
  type BBoxDeg,
  BUILD_STEPS,
  type BuildEventBody,
  type BuildInputs,
  type BuildRequest,
  type BuildStep,
  type BuildSummary,
  MIRROR_REGION,
} from "@jetlag/maps-protocol";
import {
  encodeBundle,
  encodeManifest,
  type FileOverride,
  gzip,
  makeBundle,
  makeSnapshot,
  type PresentFile,
  versionIdOf,
} from "./bundle.ts";
import type { RunnerConfig } from "./config.ts";
import { BuildFailure, StepFailure } from "./errors.ts";
import {
  bundleFeatures,
  candidatesFile,
  encodeCandidates,
  queueSize,
} from "./features/output.ts";
import { pad, runFeatureStep, withLandCoverage } from "./features/step.ts";
import type { Logger } from "./log.ts";
import {
  fetchPieces,
  mirrorFileName,
  type MirrorSelection,
  selectFromMirror,
} from "./mirror/source.ts";
import {
  basemapSource,
  bboxAreaKm2,
  download,
  type ExtractRef,
  resolveExtract,
} from "./sources.ts";
import { type ObjectStore, StoreError } from "./store.ts";
import { runPack } from "./pack.ts";
import {
  buildPhysicalLayers,
  fetchLandCut,
  type PhysicalResult,
} from "./physical/mod.ts";
import { fetchDemSources } from "./physical/dem.ts";
import { buildStationIndex, type StationIndex } from "./station-index/mod.ts";
import { resolveBasemapBuild } from "./basemap.ts";
import { ToolError, type Tools } from "./tools.ts";
import { buildFacts } from "./validate/facts.ts";
import { writeMetroLayer } from "./transit/metro.ts";
import { stationServices } from "./transit/services.ts";
import { loadFeeds } from "./transit/feeds.ts";
import {
  deriveTransit,
  readSources,
  type TransitLayer,
} from "./transit/layer.ts";
import { clipAreaOf } from "./area.ts";
import { expandBbox } from "./physical/geometry.ts";
import { COAST_FRAME_M, STREET_BUFFER_M } from "./physical/constants.ts";

/** The basemap extract covers the border's box plus this margin (02 §2.6). */
const BASEMAP_BUFFER_M = 2_000;

/**
 * Relations the cuts of the extract keep whole when they touch the box:
 * lakes and parks (multipolygons) and divisions (boundaries) must assemble.
 */
const CUT_RELATION_TYPES = ["multipolygon", "boundary"] as const;

/**
 * The near cut covers the border's box plus this margin: more than the
 * streets need (`STREET_BUFFER_M`), and more than the categories' `pad`.
 */
const NEAR_BUFFER_M = 2_000;

/** The box of the coast frame (02 §2.3): the physical layers read it whole. */
export function frameBoxOf(bbox: BBoxDeg): BBoxDeg {
  return expandBbox(bbox, COAST_FRAME_M);
}

/**
 * The box of the near cut: everything but the water reads only this. It
 * contains the streets' box and the categories' box, whatever the latitude.
 */
export function nearBoxOf(bbox: BBoxDeg): BBoxDeg {
  const boxes = [
    expandBbox(bbox, NEAR_BUFFER_M),
    expandBbox(bbox, STREET_BUFFER_M),
    pad(bbox),
  ];
  return [
    Math.min(...boxes.map((b) => b[0])),
    Math.min(...boxes.map((b) => b[1])),
    Math.max(...boxes.map((b) => b[2])),
    Math.max(...boxes.map((b) => b[3])),
  ];
}

/** The tool that writes the cuts, as pinned in the Dockerfile. Bump it with osmium. */
const CUT_TOOL = "osmium-tool=1.18.0-1";

/** Names the two cuts of a border box: the boxes, the relations kept, the tool. */
export function cutIdOf(bbox: BBoxDeg): string {
  return createHash("sha256")
    .update(JSON.stringify({
      frame: frameBoxOf(bbox),
      near: nearBoxOf(bbox),
      relations: CUT_RELATION_TYPES,
      tool: CUT_TOOL,
    }))
    .digest("hex").slice(0, 32);
}

interface CutSidecar {
  /** Of the region's extract, which the cuts do not carry reliably. */
  replicationTimestamp: string;
  frameBytes: number;
  nearBytes: number;
}

/**
 * Puts the cached cuts of the region at `frame` and `near`. Null when they
 * are not cached (or a download came short), and the region is needed.
 */
async function fetchCachedCut(
  store: ObjectStore,
  key: string,
  frame: string,
  near: string,
): Promise<(CutSidecar & { bytes: number }) | null> {
  const bytes = await store.get(`${key}.json`);
  if (!bytes) return null;
  const sidecar = JSON.parse(new TextDecoder().decode(bytes)) as CutSidecar;
  for (
    const [name, path, size] of [
      ["frame", frame, sidecar.frameBytes],
      ["near", near, sidecar.nearBytes],
    ] as const
  ) {
    if (
      !await store.downloadTo(`${key}/${name}.osm.pbf`, path) ||
      (await Deno.stat(path)).size !== size
    ) return null;
  }
  return { ...sidecar, bytes: sidecar.frameBytes + sidecar.nearBytes };
}

/** Caches the cuts; the sidecar goes last and marks them complete. */
async function storeCut(
  store: ObjectStore,
  key: string,
  frame: string,
  near: string,
  replicationTimestamp: Temporal.Instant,
): Promise<void> {
  await store.putFile(
    `${key}/frame.osm.pbf`,
    frame,
    "application/octet-stream",
  );
  await store.putFile(`${key}/near.osm.pbf`, near, "application/octet-stream");
  const sidecar: CutSidecar = {
    replicationTimestamp: replicationTimestamp.toString(),
    frameBytes: (await Deno.stat(frame)).size,
    nearBytes: (await Deno.stat(near)).size,
  };
  await store.putBytes(
    `${key}.json`,
    new TextEncoder().encode(JSON.stringify(sidecar)),
    "application/json",
  );
}

/** The tool that cuts the basemap, as pinned in the Dockerfile. Bump it with pmtiles. */
const BASEMAP_TOOL = "go-pmtiles=1.31.2";

/** Cache key of a basemap build cut to a box. */
export function basemapCutKey(
  build: string,
  bbox: BBoxDeg,
  maxZoom: number,
): string {
  const id = createHash("sha256")
    .update(JSON.stringify({ bbox, maxZoom, tool: BASEMAP_TOOL }))
    .digest("hex").slice(0, 32);
  return `sources/basemap-cut/${build}/${id}.pmtiles`;
}

/** The basemap cut to the box at `output`: from the bucket, or cut and kept there. */
async function cachedBasemap(
  store: ObjectStore,
  tools: Tools,
  source: string,
  build: string,
  output: string,
  bbox: BBoxDeg,
  maxZoom: number,
): Promise<void> {
  const key = basemapCutKey(build, bbox, maxZoom);
  if (await store.downloadTo(key, output)) return;
  await tools.basemapExtract(source, output, bbox, maxZoom);
  await store.putFile(key, output, "application/octet-stream");
}

export interface BuildDeps {
  store: ObjectStore;
  tools: Tools;
  config: Pick<
    RunnerConfig,
    | "geofabrikBase"
    | "basemapBase"
    | "basemapBuildsUrl"
    | "landBase"
    | "demBase"
    | "limits"
    | "workDir"
  >;
  now: () => Temporal.Instant;
  logger: Logger;
  fetchFn?: typeof fetch;
  /**
   * Run the feature step and the physical layers at the same time. Only
   * when the container has the memory for two osmium processes
   * (`canRunLayersInParallel`).
   */
  parallelLayers?: boolean;
}

/** What a build reports while it runs. Sequence numbers and ids are added by the caller. */
export type Emit = (body: BuildEventBody) => void;

/** `maps/pm/...` is `{bucket}/{key}`; the store is bound to the bucket. */
export function objectKey(path: string): string {
  const slash = path.indexOf("/");
  return path.slice(slash + 1);
}

const PROGRESS_INTERVAL_MS = 500;

async function hashFile(path: string): Promise<string> {
  const hash = createHash("sha256");
  const file = await Deno.open(path, { read: true });
  for await (const chunk of file.readable) hash.update(chunk);
  return hash.digest("hex");
}

/** Turns what a step throws into a `StepFailure` with a failure code. */
function asStepFailure(step: BuildStep, error: unknown): StepFailure {
  if (error instanceof StepFailure) return error;
  if (error instanceof BuildFailure) return new StepFailure(step, error);
  if (error instanceof ToolError) {
    return new StepFailure(
      step,
      new BuildFailure("tool.failed", { tool: error.tool }, { cause: error }),
    );
  }
  if (error instanceof StoreError) {
    return new StepFailure(
      step,
      new BuildFailure("store.failed", { status: error.status ?? 0 }, {
        cause: error,
      }),
    );
  }
  return new StepFailure(
    step,
    new BuildFailure("internal", {}, { cause: error }),
  );
}

/**
 * Finds a finished build of this version: its manifest is the last object
 * written by `publish`, so it being there (with every file it lists) means the
 * artifacts are done (02 §2.4: unchanged work is reused). The pack step may
 * still have to run.
 */
export async function findFinishedBuild(
  store: ObjectStore,
  mapVersionId: MapVersionId,
): Promise<
  {
    path: string;
    sha256: string;
    bytes: number;
    manifest: MapManifest;
    candidates?: { path: string; sha256: string };
  } | null
> {
  const prefix = `pm/${mapVersionId}/`;
  const objects = await store.list(prefix);
  for (const object of objects) {
    if (!object.key.endsWith(".manifest.json")) continue;
    const path = `maps/${object.key}`;
    const parsed = parseArtifactKey(path);
    if (!parsed) continue;
    const bytes = await store.get(object.key);
    if (!bytes) continue;
    const manifest = MapManifest.safeParse(
      JSON.parse(new TextDecoder().decode(bytes)),
    );
    if (!manifest.success) continue;
    let complete = true;
    for (const file of manifest.data.files) {
      if (file.status !== "present") continue;
      if (!await store.head(objectKey(file.path))) complete = false;
    }
    if (complete) {
      const found = objects.find((o) => o.key.endsWith(".candidates.json.gz"));
      const key = found && parseArtifactKey("maps/" + found.key);
      return {
        ...(found === undefined || !key ? {} : {
          candidates: { path: "maps/" + found.key, sha256: key.sha256 },
        }),
        path,
        sha256: parsed.sha256,
        bytes: bytes.byteLength,
        manifest: manifest.data,
      };
    }
  }
  return null;
}

const physicalPath = (
  mapVersionId: MapVersionId,
  artifact: PhysicalResult["artifacts"][number],
) => artifactKey(mapVersionId, artifact.sha256, artifact.ext);

/** What the physical layers add to the manifest. */
function fileOverrides(
  mapVersionId: MapVersionId,
  physical: PhysicalResult,
): Record<string, FileOverride> {
  const files: Record<string, FileOverride> = {};
  for (const a of physical.artifacts) {
    files[a.id] = {
      status: "present",
      path: physicalPath(mapVersionId, a),
      sha256: a.sha256,
      bytes: a.bytes,
    };
  }
  for (const a of physical.absent) {
    files[a.id] = { status: "absent", reason: a.reason };
  }
  return files;
}

function summaryOf(
  mapVersionId: MapVersionId,
  manifestPath: string,
  manifestSha256: string,
  manifest: MapManifest,
  cached: boolean,
  packed: Pick<BuildSummary, "pack" | "delta">,
  candidates?: { path: string; sha256: string },
): BuildSummary {
  const basemap = manifest.files.find((f) => f.role === "basemap");
  return {
    mapVersionId,
    manifestPath,
    manifestSha256,
    cached,
    stationCount: manifest.stats.stationCount,
    gameDataBytes: manifest.sizes.gameDataBytes,
    basemapBytes: basemap?.status === "present" ? basemap.bytes : 0,
    ...(candidates === undefined ? {} : { candidates }),
    ...packed,
  };
}

/**
 * One map build (02 §2.4): resolve the OSM extract, fetch or reuse it from
 * the cache in S3, fetch the selected transit feeds, clip the extract to the
 * border, run the layer steps (the transit layer for now), write the bundle,
 * cut the basemap extract and publish everything under
 * `maps/pm/{mapVersionId}/`, manifest last.
 */
export async function runBuild(
  request: BuildRequest,
  deps: BuildDeps,
  emit: Emit,
): Promise<BuildSummary> {
  const { store, tools, config, now, logger } = deps;
  const inputs: BuildInputs = request.inputs;
  const count = BUILD_STEPS.length;
  const work = `${config.workDir}/${request.inputHash}`;
  await Deno.mkdir(work, { recursive: true });

  const progress = (step: BuildStep, body: {
    code: string;
    bytes?: number | undefined;
    totalBytes?: number | undefined;
    count?: number | undefined;
  }) => emit({ type: "step.progress", step, ...body });

  async function step<T>(
    name: BuildStep,
    fn: () => Promise<{ value: T; cached?: boolean }>,
  ): Promise<T> {
    const started = now();
    emit({
      type: "step.started",
      step: name,
      index: BUILD_STEPS.indexOf(name) + 1,
      count,
    });
    let result: { value: T; cached?: boolean };
    try {
      result = await fn();
    } catch (error) {
      throw asStepFailure(name, error);
    }
    emit({
      type: "step.finished",
      step: name,
      cached: result.cached ?? false,
      duration: now().since(started).toString(),
    });
    return result.value;
  }

  /** Marks the steps between `from` and `until` (both excluded) as served from the cache. */
  function skipSteps(from: BuildStep, until: BuildStep): void {
    for (
      const name of BUILD_STEPS.slice(
        BUILD_STEPS.indexOf(from) + 1,
        BUILD_STEPS.indexOf(until),
      )
    ) {
      emit({
        type: "step.started",
        step: name,
        index: BUILD_STEPS.indexOf(name) + 1,
        count,
      });
      emit({
        type: "step.finished",
        step: name,
        cached: true,
        duration: Temporal.Duration.from({ seconds: 0 }).toString(),
      });
    }
  }

  try {
    // 1. Which extract, and is the map small enough?
    let mirror: MirrorSelection | undefined;
    const extract: ExtractRef = await step("snapshot", async () => {
      const area = bboxAreaKm2(inputs.border.bbox);
      if (area > config.limits.maxBboxAreaKm2) {
        throw new BuildFailure("map.too_large", {
          what: "border",
          areaKm2: Math.round(area),
          limitKm2: config.limits.maxBboxAreaKm2,
        });
      }
      if (inputs.region === MIRROR_REGION) {
        // Our copy of the planet: the pieces the coast frame touches.
        const selection = await selectFromMirror(
          store,
          frameBoxOf(inputs.border.bbox),
        );
        if (selection.bytes > config.limits.maxExtractBytes) {
          throw new BuildFailure("map.too_large", {
            what: "extract",
            limitBytes: config.limits.maxExtractBytes,
          });
        }
        mirror = selection;
        logger.info("osm.mirror", {
          sequence: selection.sequence,
          pieces: selection.pieces.length,
          bytes: selection.bytes,
        });
        return {
          value: {
            region: MIRROR_REGION,
            date: selection.timestamp.toZonedDateTimeISO("UTC").toPlainDate()
              .toString(),
            url: "",
            fileName: mirrorFileName(selection.sequence),
          },
        };
      }
      return {
        value: await resolveExtract(config, inputs, deps.fetchFn, logger),
      };
    });

    // Sources that need only the border's box and the extract date: the land
    // polygons and the DEM tiles. Started early, awaited where they are used;
    // a failed build must not leave them unhandled.
    const physicalDir = `${work}/physical`;
    let prefetch: {
      land: Promise<string>;
      dem: Promise<string[]>;
    } | undefined;
    const startPrefetch = () => {
      if (prefetch) return prefetch;
      const bbox = inputs.border.bbox;
      const made = Deno.mkdir(physicalDir, { recursive: true });
      prefetch = {
        land: made.then(() =>
          fetchLandCut({
            store,
            tools,
            config,
            extractDate: extract.date,
            frame: frameBoxOf(bbox),
            path: `${physicalDir}/land.fgb`,
            now,
            fetchFn: deps.fetchFn,
          })
        ),
        dem: made.then(() =>
          fetchDemSources({
            base: config.demBase,
            bbox,
            store,
            dir: physicalDir,
            fetchFn: deps.fetchFn,
          })
        ),
      };
      for (const p of Object.values(prefetch)) p.catch(() => {});
      return prefetch;
    };
    let sourceStored: Promise<void> | undefined;

    // 2. The extract, from the S3 cache or from Geofabrik. A map whose
    //    border was built before needs only its cuts (step 3), not the region.
    const source = `${work}/source.osm.pbf`;
    const sourceKey = `sources/osm/${extract.region}/${extract.fileName}`;
    const frame = `${work}/frame.osm.pbf`;
    const near = `${work}/near.osm.pbf`;
    const cutKey = `sources/osm-cut/${extract.region}/${extract.fileName}/${
      cutIdOf(inputs.border.bbox)
    }`;
    const { snapshot, mapVersionId, feeds, cutCached, timestamp } = await step(
      "extract",
      async () => {
        const cut = await fetchCachedCut(store, cutKey, frame, near);
        // A new border is a new build: what needs only the border's box is
        // fetched while the region downloads and is cut.
        if (!cut) startPrefetch();
        if (cut) {
          progress("extract", {
            code: "extract.cut_cache_hit",
            bytes: cut.bytes,
          });
        }
        if (!cut && mirror) {
          progress("extract", {
            code: "extract.download",
            bytes: 0,
            totalBytes: mirror.bytes,
          });
          await fetchPieces(store, mirror, `${work}/pieces`, source);
          progress("extract", {
            code: "extract.download",
            bytes: mirror.bytes,
            totalBytes: mirror.bytes,
          });
        }
        const sidecarBytes = cut || mirror
          ? null
          : await store.get(`${sourceKey}.json`);
        let cached = cut !== null || mirror !== undefined;
        if (sidecarBytes) {
          const sidecar = JSON.parse(
            new TextDecoder().decode(sidecarBytes),
          ) as {
            bytes: number;
          };
          progress("extract", {
            code: "extract.cache_hit",
            bytes: sidecar.bytes,
          });
          cached = await store.downloadTo(sourceKey, source) &&
            (await Deno.stat(source)).size === sidecar.bytes;
        }
        if (!cached) {
          let last = -Infinity;
          const got = await download(extract.url, source, {
            maxBytes: config.limits.maxExtractBytes,
            fetchFn: deps.fetchFn,
            logger,
            onProgress: (bytes, total) => {
              const t = performance.now();
              if (t - last < PROGRESS_INTERVAL_MS) return;
              last = t;
              progress("extract", {
                code: "extract.download",
                bytes,
                ...(total === undefined ? {} : { totalBytes: total }),
              });
            },
          });
          progress("extract", {
            code: "extract.cache_store",
            bytes: got.bytes,
          });
          // Kept in the bucket while the extract is cut; the clip waits for it.
          sourceStored = (async () => {
            await store.putFile(sourceKey, source, "application/octet-stream");
            await store.putBytes(
              `${sourceKey}.json`,
              new TextEncoder().encode(JSON.stringify({
                sha256: got.sha256,
                bytes: got.bytes,
                region: extract.region,
                date: extract.date,
                fetchedAt: now().toString(),
              })),
              "application/json",
            );
          })();
          sourceStored.catch(() => {});
        }
        // The feeds are part of the source snapshot, so they come before the version id.
        const feeds = await loadFeeds(inputs.transit.feeds, {
          store,
          now,
          fetchFn: deps.fetchFn,
          maxBytes: config.limits.maxFeedBytes,
          workDir: work,
          catalogCommit: inputs.transit.catalogCommit,
          progress: (code, extra) => progress("extract", { code, ...extra }),
        });
        const timestamp = cut
          ? Temporal.Instant.from(cut.replicationTimestamp)
          : mirror
          ? mirror.timestamp
          : await tools.replicationTimestamp(source);
        // The build the basemap is cut from is part of the snapshot, so it is
        // fixed before the version id is. A pinned build that Protomaps no
        // longer serves is replaced by the newest one.
        const basemapBuild = await resolveBasemapBuild(
          config,
          inputs.basemapBuild,
          deps.fetchFn,
        );
        if (basemapBuild.replaced) {
          logger.info("basemap.build_replaced", {
            pinned: inputs.basemapBuild,
            build: basemapBuild.build,
          });
          progress("extract", { code: "extract.basemap_build_replaced" });
        }
        const snapshot = makeSnapshot(
          timestamp,
          basemapBuild.build,
          inputs.signals,
          feeds.map((f) => f.ref),
          mirror?.sequence,
        );
        return {
          value: {
            snapshot,
            feeds,
            mapVersionId: await versionIdOf(inputs, snapshot),
            cutCached: cut !== null,
            timestamp,
          },
          cached,
        };
      },
    );

    /** 8. Pack: the offline pack manifest, and the delta from the previous version. */
    const packStep = (
      manifest: MapManifest,
      manifestFile: PresentFile,
      localFiles: ReadonlyMap<string, string>,
    ) =>
      step("pack", async () => {
        const result = await runPack({
          store,
          work,
          mapVersionId,
          manifest,
          manifestFile,
          localFiles,
          previousVersion: request.previousVersion,
          progress: (code, count) =>
            progress("pack", {
              code,
              ...(count === undefined ? {} : { count }),
            }),
        });
        return { value: result, cached: result.cached };
      });
    const packSummary = (
      result: Awaited<ReturnType<typeof runPack>>,
    ): Pick<BuildSummary, "pack" | "delta"> => ({
      pack: {
        path: result.pack.path,
        sha256: result.pack.sha256,
        gameDataBytes: result.pack.manifest.sizes.gameDataBytes,
        totalBytes: result.pack.manifest.sizes.totalBytes,
      },
      ...(result.delta
        ? {
          delta: {
            path: result.delta.path,
            sha256: result.delta.sha256,
            from: result.delta.from,
            downloadBytes: result.delta.downloadBytes,
          },
        }
        : {}),
    });

    const finished = await findFinishedBuild(store, mapVersionId);
    if (finished) {
      skipSteps("extract", "pack");
      // A build that stopped after publishing has no pack yet, or no delta.
      const packed = await packStep(
        finished.manifest,
        { path: finished.path, sha256: finished.sha256, bytes: finished.bytes },
        new Map(),
      );
      logger.info("build.reused", { inputHash: request.inputHash });
      return summaryOf(
        mapVersionId,
        finished.path,
        finished.sha256,
        finished.manifest,
        true,
        packSummary(packed),
        finished.candidates,
      );
    }

    // 3. Cut the extract to the map, once, before any heavy work: to the coast
    //    frame for the water, to the border's surroundings for everything
    //    else, and to the border for the transit layer. The two cuts are
    //    cached by region file and border box.
    const clipped = `${work}/clip.osm.pbf`;
    await step("clip", async () => {
      const bbox = inputs.border.bbox;
      if (!cutCached) {
        // One read of the region, to the frame; the near box is cut from that.
        await tools.extract(
          source,
          frame,
          frameBoxOf(bbox),
          "smart",
          CUT_RELATION_TYPES,
        );
        await tools.extract(
          frame,
          near,
          nearBoxOf(bbox),
          "smart",
          CUT_RELATION_TYPES,
        );
        // The region is not read again, and it is the largest file of the build.
        await sourceStored;
        await Deno.remove(source);
        await storeCut(store, cutKey, frame, near, timestamp);
      }
      await tools.clip(near, clipped, bbox);
      return { value: undefined, cached: cutCached };
    });

    // The basemap extract only reads the network: it runs while the layers
    // are built, and the basemap step waits for it. The cut is kept in the
    // bucket by build and box, so a rebuild of the border reads it from there.
    const basemapPath = `${work}/basemap.pmtiles`;
    const basemapTask = cachedBasemap(
      store,
      tools,
      basemapSource(config, snapshot.basemapBuild),
      snapshot.basemapBuild,
      basemapPath,
      // The pack covers the box of the border plus a margin (02 §2.6), whatever
      // the border's shape: the basemap is for display and for offline use.
      expandBbox(inputs.border.bbox, BASEMAP_BUFFER_M),
      inputs.basemapMaxZoom,
    );
    // Awaited in the basemap step; a failed build must not leave it unhandled.
    basemapTask.catch(() => {});
    // A rebuild of a border whose cuts were cached starts these only now.
    const early = startPrefetch();

    // 4. Layers: the transit layer (MAP-03), the feature step (MAP-04a) and
    //    the physical layers: coastline, water, borders, streets, DEM (MAP-04b).
    const { layer, features, physical, stationIndex, metro } = await step(
      "layers",
      async () => {
        const opl = inputs.transit.osm.enabled
          ? await tools.exportTransit(clipped, work)
          : null;
        const { sources, attribution } = await readSources(
          inputs,
          feeds,
          opl,
          (code, extra) => progress("layers", { code, ...extra }),
        );
        const layer: TransitLayer = {
          ...deriveTransit(inputs, sources),
          attribution,
          feeds: feeds.map((f) => f.ref),
        };
        progress("layers", {
          code: "layers.stations",
          count: layer.stations.length,
        });
        progress("layers", {
          code: "layers.lines",
          count: layer.network.lines.length,
        });
        progress("layers", {
          code: "layers.patterns",
          count: layer.network.patterns.length,
        });
        progress("layers", {
          code: "layers.review_queue",
          count: layer.reviewQueue.length,
        });
        progress("layers", {
          code: "layers.orphaned_decisions",
          count: layer.orphans.length,
        });
        // Boundaries and large parks are whole in the near cut.
        const featureTask = async () => {
          const result = await runFeatureStep({
            inputs,
            source: near,
            work,
            store,
            tools: tools.features,
            progress: (code, count) =>
              progress("layers", {
                code: `layers.${code}`,
                ...(count === undefined ? {} : { count }),
              }),
          });
          progress("layers", {
            code: "layers.features.review_queue",
            count: queueSize(result),
          });
          // The metro lines are the line geometry of the patterns.
          const metro = await writeMetroLayer(
            layer.network,
            clipAreaOf(inputs),
            work,
            tools.features,
          );
          progress("layers", {
            code: "layers.metro_line",
            count: metro?.features ?? 0,
          });
          return { result, metro };
        };
        // Sea and lakes need the whole frame: lakes cross the border.
        const physicalTask = (
          features: Promise<Awaited<ReturnType<typeof featureTask>>>,
        ) => {
          // A failed feature step is reported by the caller; physical may
          // fail before it awaits these.
          const border = features.then((f) => f.result.adminBorderSources);
          const coverage = features.then((f) => f.result.adminCoverageSources);
          border.catch(() => {});
          coverage.catch(() => {});
          return buildPhysicalLayers({
            inputs,
            source: frame,
            near,
            parallel: deps.parallelLayers ?? false,
            extractDate: extract.date,
            sourceId: cutKey,
            work,
            store,
            tools,
            config,
            now,
            fetchFn: deps.fetchFn,
            land: early.land,
            demSources: early.dem,
            adminBorderSources: border,
            adminCoverageSources: coverage,
            progress: (code, count) =>
              progress(
                "layers",
                count === undefined ? { code } : { code, count },
              ),
          });
        };
        // The two write to separate files; physical waits for the divisions
        // only where it needs them. One after the other when memory is short.
        let featured: Awaited<ReturnType<typeof featureTask>>;
        let physical: PhysicalResult;
        if (deps.parallelLayers) {
          const features = featureTask();
          const settled = await Promise.allSettled([
            features,
            physicalTask(features),
          ]);
          for (const s of settled) if (s.status === "rejected") throw s.reason;
          featured = (settled[0] as PromiseFulfilledResult<typeof featured>)
            .value;
          physical = (settled[1] as PromiseFulfilledResult<PhysicalResult>)
            .value;
        } else {
          featured = await featureTask();
          physical = await physicalTask(Promise.resolve(featured));
        }
        const { result, metro } = featured;
        // The per-station feature index measures to every layer file just built.
        const layerFiles: Partial<Record<LayerFileKey, string>> = {};
        for (const out of result.layers) layerFiles[out.layer] = out.path;
        if (metro) layerFiles.metro_line = metro.path;
        for (const a of physical.artifacts) {
          if (a.role.role === "layer") layerFiles[a.role.layer] = a.path;
        }
        const demFile = physical.artifacts.find((a) => a.role.role === "dem");
        const stationIndex: StationIndex = await buildStationIndex({
          stations: layer.stations.map((s) => ({
            lonE6: degToE6(s.lon),
            latE6: degToE6(s.lat),
          })),
          layerFiles,
          demArchive: demFile ? await Deno.readFile(demFile.path) : null,
          readLayer: (path) => tools.readLayer(path),
          progress: (code, count) =>
            progress(
              "layers",
              count === undefined ? { code } : { code, count },
            ),
        });
        return {
          value: {
            layer,
            // The division coverage is measured over land, so it waits for the land polygons.
            features: withLandCoverage(result, physical.adminCoverage),
            physical,
            stationIndex,
            metro,
          },
        };
      },
    );

    // 5. Bundle, layer files and the candidates file.
    const bundle = makeBundle(
      inputs,
      snapshot,
      mapVersionId,
      bundleFeatures(features),
      layer,
      physical,
      stationIndex,
      buildFacts(inputs, features, physical, queueSize(features), metro),
    );
    const bundleFile = await step("bundle", async () => ({
      value: await encodeBundle(bundle),
    }));
    const layerFiles: {
      layer: LayerFileKey;
      localPath: string;
      file: PresentFile;
    }[] = [];
    for (const out of metro ? [...features.layers, metro] : features.layers) {
      const sha256 = await hashFile(out.path);
      layerFiles.push({
        layer: out.layer,
        localPath: out.path,
        file: {
          sha256,
          bytes: (await Deno.stat(out.path)).size,
          path: artifactKey(mapVersionId, sha256, "fgb"),
        },
      });
    }
    // For the curation tools. Not in the manifest: players never load it.
    const candidates = await encodeCandidates(
      candidatesFile(features, mapVersionId, {
        review: {
          transit: layer.reviewQueue,
          coastline: physical.review.coastline,
          bodyOfWater: physical.review.bodyOfWater,
        },
        stations: layer.stations,
        services: stationServices(layer.network, layer.stations.length),
        transitOrphans: layer.orphans,
        physicalOrphans: physical.orphans,
        snapshot,
        signals: inputs.signals,
      }),
      gzip,
    );

    // 6. Basemap extract, started before the layers.
    const basemap = await step("basemap", async () => {
      progress("basemap", { code: "basemap.extract" });
      await basemapTask;
      const sha256 = await hashFile(basemapPath);
      const bytes = (await Deno.stat(basemapPath)).size;
      const file: PresentFile = {
        sha256,
        bytes,
        path: `maps/pm/${mapVersionId}/${sha256}.pmtiles`,
      };
      return { value: file };
    });

    // 7. Artifacts first, manifest last.
    const published = await step("publish", async () => {
      const manifest = await encodeManifest({
        mapVersionId,
        snapshot,
        bundle,
        bundleFile,
        basemapFile: basemap,
        basemapMaxZoom: inputs.basemapMaxZoom,
        layerFiles: Object.fromEntries(
          layerFiles.map((l) => [l.layer, l.file]),
        ),
        files: {
          ...fileOverrides(mapVersionId, physical),
          ...(metro ? {} : {
            "layer:metro_line": {
              status: "absent" as const,
              reason: "no metro line on this map",
            },
          }),
        },
      });
      let done = 0;
      const put = async (
        file: PresentFile,
        write: (key: string) => Promise<void>,
      ) => {
        const key = objectKey(file.path);
        // Content-addressed: a key that exists holds these bytes already.
        if ((await store.head(key))?.size !== file.bytes) await write(key);
        progress("publish", { code: "publish.file", count: ++done });
      };
      await put(
        bundleFile,
        (key) => store.putBytes(key, bundleFile.data, "application/gzip"),
      );
      for (const { file, localPath } of layerFiles) {
        await put(
          file,
          (key) => store.putFile(key, localPath, "application/octet-stream"),
        );
      }
      await put(
        candidates,
        (key) => store.putBytes(key, candidates.data, "application/gzip"),
      );
      for (const artifact of physical.artifacts) {
        await put(
          {
            path: physicalPath(mapVersionId, artifact),
            sha256: artifact.sha256,
            bytes: artifact.bytes,
          },
          (key) => store.putFile(key, artifact.path, artifact.contentType),
        );
      }
      await put(
        basemap,
        (key) => store.putFile(key, basemapPath, "application/octet-stream"),
      );
      await put(
        manifest,
        (key) => store.putBytes(key, manifest.data, "application/json"),
      );
      return { value: manifest };
    });

    // 8. The pack lists what was just published.
    const packed = await packStep(
      published.manifest,
      published,
      new Map([
        ["basemap", basemapPath],
        ...physical.artifacts.map((a): [string, string] => [a.id, a.path]),
      ]),
    );
    return summaryOf(
      mapVersionId,
      published.path,
      published.sha256,
      published.manifest,
      false,
      packSummary(packed),
      { path: candidates.path, sha256: candidates.sha256 },
    );
  } finally {
    await Deno.remove(work, { recursive: true }).catch(() => {});
  }
}
