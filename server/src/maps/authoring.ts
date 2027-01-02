// Builds of a draft, publishing and sandbox rooms (02 §1.12). The pipeline
// builds; this decides when a build may become a version and keeps the rows.
import type { DatabaseSync } from "node:sqlite";
import {
  type BuildEvent,
  type BuildInputs,
  type BuildSummary,
  computeInputHash,
} from "@jetlag/maps-protocol";
import type { MapVersionId } from "@jetlag/geo/format";
import { ROOM_NAME_MAX, type RoomSettings, zRoomSettings } from "@jetlag/api";
import type { MapBuildEvent } from "@jetlag/api/realtime";
import { RoomError } from "../rooms/service.ts";
import type { Clock } from "@jetlag/time";
import type { BlobStore } from "../drivers/blob.ts";
import { instantFromDb, instantToDb } from "../db/time.ts";
import { transaction } from "../db/transaction.ts";
import { type Logger, safeErrorMessage } from "../log.ts";
import { buildInputsOf, withBuildRegion } from "./draft-doc.ts";
import type { DraftStore } from "./drafts.ts";
import { MapError } from "./errors.ts";
import {
  diffVersions,
  factsOf,
  loadVersion,
  type MapDiff,
  type VersionFacts,
} from "./facts.ts";
import type { MapLibrary, MapRemoval, VersionRecord } from "./library.ts";
import type { MapBuilds } from "./builds.ts";
import type { Json } from "./patch.ts";
import { borderRings, type BuildRegion } from "./regions.ts";
import type { RegionSource } from "./mirror-regions.ts";

/** One step of a build, as the author's editor is told (`map.build.progress`). */
export interface BuildProgress {
  mapId: string;
  /** The id of the builds routes. */
  buildId: string;
  seq: number;
  at: Temporal.Instant;
  event: MapBuildEvent;
}

/** The progress of a build as the wire carries it: no job ids, no result. */
export function progressEventOf(event: BuildEvent): MapBuildEvent {
  switch (event.type) {
    case "job.queued":
    case "job.succeeded":
      return { type: event.type };
    case "step.started":
      return {
        type: event.type,
        step: event.step,
        index: event.index,
        count: event.count,
      };
    case "step.progress":
      return {
        type: event.type,
        step: event.step,
        code: event.code,
        ...(event.bytes === undefined ? {} : { bytes: event.bytes }),
        ...(event.totalBytes === undefined
          ? {}
          : { totalBytes: event.totalBytes }),
        ...(event.count === undefined ? {} : { count: event.count }),
      };
    case "step.finished":
      return {
        type: event.type,
        step: event.step,
        cached: event.cached,
        duration: event.duration,
      };
    case "job.failed":
      return {
        type: event.type,
        step: event.step,
        code: event.code,
        params: event.params,
      };
  }
}

/** What sandbox rooms need from the room service (SRV-06). */
export interface SandboxRooms {
  create(
    userId: string,
    settings: RoomSettings,
    options: { sandbox: boolean },
  ): { id: string };
  update(
    userId: string,
    roomId: string,
    patch: { mapVersionId: string },
  ): unknown;
}

/** A sandbox room and its preview last this long (02 §1.12). */
export const SANDBOX_TTL: Temporal.Duration = Temporal.Duration.from({
  hours: 7 * 24,
});

export interface BuildView {
  id: string;
  mapId: string;
  draftRevision: number;
  matchesDraft: boolean;
  state: "running" | "succeeded" | "failed" | "lost";
  createdAt: Temporal.Instant;
  finishedAt: Temporal.Instant | null;
  events: BuildEvent[];
  failure: {
    step: string;
    code: string;
    params: Record<string, string | number | boolean>;
  } | null;
  result: {
    versionId: string;
    facts: VersionFacts;
    diff: MapDiff | null;
    previousVersionId: string | null;
  } | null;
}

export interface SandboxRecord {
  roomId: string;
  mapId: string;
  versionId: string;
  createdAt: Temporal.Instant;
  expiresAt: Temporal.Instant;
}

interface BuildRow {
  id: string;
  pipeline_build_id: string;
  map_id: string;
  draft_revision: number;
  input_hash: string;
  inputs_json: string;
  previous_version_id: string | null;
  state: BuildView["state"];
  summary_json: string | null;
  failure_json: string | null;
  facts_json: string | null;
  diff_json: string | null;
  created_at: string;
  finished_at: string | null;
}

export interface AuthoringOptions {
  db: DatabaseSync;
  clock: Clock;
  logger?: Logger;
  library: MapLibrary;
  drafts: DraftStore;
  builds: MapBuilds;
  /** The `maps` bucket, to read the bundle of a finished build. */
  store: BlobStore;
  /** Creates sandbox rooms. */
  rooms: SandboxRooms;
  /**
   * Tells the account that started a build how it goes. Best effort: the
   * builds route is where an editor reads the state.
   */
  progress?: (userId: string, progress: BuildProgress) => void;
  /**
   * Picks the region from the border at build time (02 §2.2): the
   * draft's own `region` is ignored when it can. Without it (tests, a stack
   * offline) the draft's region is used as it is.
   */
  regions?: RegionSource;
  /** The largest extract the pipeline takes, for the review step's warning. */
  extractCapBytes?: number;
  newId?: () => string;
}

/** The region a draft would build from, as the review step shows it. */
export interface DraftRegion extends BuildRegion {
  /** Over the pipeline's extract cap: the build would fail `map.too_large`. */
  readonly overCap: boolean;
  readonly capBytes: number;
}

export class MapAuthoring {
  readonly #db: DatabaseSync;
  readonly #clock: Clock;
  readonly #logger: Logger | undefined;
  readonly #library: MapLibrary;
  readonly #drafts: DraftStore;
  readonly #builds: MapBuilds;
  readonly #store: BlobStore;
  readonly #rooms: SandboxRooms;
  readonly #progress: AuthoringOptions["progress"];
  readonly #regions: RegionSource | undefined;
  readonly #capBytes: number;
  readonly #newId: (prefix: string) => string;

  constructor(options: AuthoringOptions) {
    this.#db = options.db;
    this.#clock = options.clock;
    this.#logger = options.logger;
    this.#library = options.library;
    this.#drafts = options.drafts;
    this.#builds = options.builds;
    this.#store = options.store;
    this.#rooms = options.rooms;
    this.#progress = options.progress;
    this.#regions = options.regions;
    this.#capBytes = options.extractCapBytes ?? 2_048 * 1024 * 1024;
    if (this.#progress !== undefined) {
      options.builds.onEvent((record, event) =>
        this.#relay(record.buildId, event)
      );
    }
    const newId = options.newId;
    this.#newId = (prefix) =>
      newId === undefined
        ? `${prefix}_${crypto.randomUUID()}`
        : `${prefix}_${newId()}`;
  }

  // ---- Builds ----

  /** Sends one pipeline event to the author of each build that follows the job. */
  #relay(pipelineBuildId: string, event: BuildEvent): void {
    const rows = this.#db.prepare(
      "SELECT id, map_id, requested_by FROM map_builds WHERE pipeline_build_id = ?",
    ).all(pipelineBuildId) as {
      id: string;
      map_id: string;
      requested_by: string;
    }[];
    for (const row of rows) {
      this.#tell(row.requested_by, row.map_id, row.id, event);
    }
  }

  #tell(
    userId: string,
    mapId: string,
    buildId: string,
    event: BuildEvent,
  ): void {
    this.#progress?.(userId, {
      mapId,
      buildId,
      seq: event.seq,
      at: Temporal.Instant.from(event.at),
      event: progressEventOf(event),
    });
  }

  /**
   * Builds the current draft. The same inputs return the build that is
   * running or succeeded. The pipeline reuses what it built before (02 §2.4),
   * so building again after a small edit is cheap.
   */
  async startBuild(userId: string, mapId: string): Promise<BuildView> {
    this.#library.owned(userId, mapId);
    const draft = this.#drafts.document(mapId);
    if (draft === null) throw new MapError("map.not_found");
    // The region comes from the border, whatever the draft says (an old
    // draft's hand-typed region, or none).
    const region = await this.#regionOf(draft.document);
    const parsed = buildInputsOf(
      region === undefined
        ? draft.document
        : { ...draft.document as Record<string, Json>, region: region.path },
    );
    if (!parsed.ok) {
      throw new MapError("map.draft_incomplete", {}, parsed.errors);
    }
    const previous = this.#library.lastPublished(mapId)?.id ?? null;
    let record;
    try {
      record = await this.#builds.start(
        parsed.inputs,
        previous === null ? undefined : (previous as MapVersionId),
      );
    } catch (error) {
      this.#logger?.warn("map.build.start_failed", {
        mapId,
        errorName: error instanceof Error ? error.name : "unknown",
      });
      throw new MapError("server.unavailable");
    }
    const now = instantToDb(this.#clock.now());
    const known = this.#db.prepare(
      `SELECT * FROM map_builds
       WHERE map_id = ? AND input_hash = ? AND state IN ('running', 'succeeded')
         AND previous_version_id IS ?
       ORDER BY created_at DESC LIMIT 1`,
    ).get(mapId, record.inputHash, previous) as BuildRow | undefined;
    let id: string;
    if (known !== undefined) {
      id = known.id;
      this.#db.prepare(
        `UPDATE map_builds SET draft_revision = ?, pipeline_build_id = ?
         WHERE id = ?`,
      ).run(draft.revision, record.buildId, id);
    } else {
      id = this.#newId("mbd");
      this.#db.prepare(
        `INSERT INTO map_builds
           (id, pipeline_build_id, map_id, draft_revision, input_hash,
            inputs_json, previous_version_id, state, requested_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'running', ?, ?)`,
      ).run(
        id,
        record.buildId,
        mapId,
        draft.revision,
        record.inputHash,
        JSON.stringify(parsed.inputs),
        previous,
        userId,
        now,
      );
    }
    // The pipeline may have sent events before the row existed: the author
    // gets what was recorded so far, and the rest as it comes.
    for (const event of record.events) this.#tell(userId, mapId, id, event);
    return await this.getBuild(userId, mapId, id, 0);
  }

  /**
   * The Geofabrik region the draft's border would build from, with its size
   * and whether that is over the pipeline's cap. `null` without a border, or
   * when no extract holds it.
   */
  async draftRegion(
    userId: string,
    mapId: string,
  ): Promise<DraftRegion | null> {
    this.#library.owned(userId, mapId);
    const draft = this.#drafts.document(mapId);
    if (draft === null) throw new MapError("map.not_found");
    const region = await this.#regionOf(draft.document);
    if (region === undefined) return null;
    return {
      ...region,
      capBytes: this.#capBytes,
      overCap: region.bytes !== undefined && region.bytes > this.#capBytes,
    };
  }

  async #regionOf(doc: unknown): Promise<BuildRegion | undefined> {
    if (this.#regions === undefined) return undefined;
    const rings = borderRings(doc);
    if (rings.length === 0) return undefined;
    try {
      return await this.#regions.regionFor(rings);
    } catch (error) {
      this.#logger?.warn("map.region.index_failed", {
        errorName: error instanceof Error ? error.name : "unknown",
        errorMessage: safeErrorMessage(error),
      });
      throw new MapError("server.unavailable");
    }
  }

  /** The state of a build. A finished one is read from the store once. */
  async getBuild(
    userId: string,
    mapId: string,
    buildId: string,
    after: number,
  ): Promise<BuildView> {
    this.#library.owned(userId, mapId);
    let row = this.#buildRow(mapId, buildId);
    const events = await this.#sync(row);
    row = this.#buildRow(mapId, buildId);
    return await this.#view(row, events.filter((e) => e.seq > after));
  }

  /**
   * Moves a running build forward: re-attaches it after a restart, and
   * records its end. Returns the events the pipeline has sent.
   */
  async #sync(row: BuildRow): Promise<BuildEvent[]> {
    let record = this.#builds.get(row.pipeline_build_id);
    if (row.state !== "running") return record?.events ?? [];
    if (record === undefined) {
      // The api restarted while the build ran. The pipeline still has the
      // job: it is followed again as it is, never run again (a failed job
      // stays failed).
      try {
        record = await this.#builds.resume(
          JSON.parse(row.inputs_json) as BuildInputs,
          (row.previous_version_id ?? undefined) as MapVersionId | undefined,
        );
      } catch {
        throw new MapError("server.unavailable");
      }
      this.#db.prepare(
        "UPDATE map_builds SET pipeline_build_id = ? WHERE id = ?",
      ).run(record.buildId, row.id);
    }
    if (record.state === "running") return record.events;
    const finishedAt = instantToDb(this.#clock.now());
    if (record.state === "succeeded" && record.result !== undefined) {
      const summary = record.result;
      const loaded = await loadVersion(
        this.#store,
        summary.manifestPath,
        summary.manifestSha256,
      );
      const facts = factsOf(loaded, summary);
      const diff = await this.#diff(row, loaded.bundle);
      this.#db.prepare(
        `UPDATE map_builds SET state = 'succeeded', summary_json = ?,
           facts_json = ?, diff_json = ?, finished_at = ?
         WHERE id = ? AND state = 'running'`,
      ).run(
        JSON.stringify(summary),
        JSON.stringify(facts),
        diff === null ? null : JSON.stringify(diff),
        finishedAt,
        row.id,
      );
    } else {
      const failed = record.events.findLast((e) => e.type === "job.failed");
      this.#db.prepare(
        `UPDATE map_builds SET state = ?, failure_json = ?, finished_at = ?
         WHERE id = ? AND state = 'running'`,
      ).run(
        record.state === "lost" ? "lost" : "failed",
        failed?.type === "job.failed"
          ? JSON.stringify({
            step: failed.step,
            code: failed.code,
            params: failed.params,
          })
          : null,
        finishedAt,
        row.id,
      );
    }
    return record.events;
  }

  /** The diff against the version this build replaces. */
  async #diff(
    row: BuildRow,
    bundle: Awaited<ReturnType<typeof loadVersion>>["bundle"],
  ): Promise<MapDiff | null> {
    const inputs = JSON.parse(row.inputs_json);
    if (row.previous_version_id === null) {
      return diffVersions(null, { bundle, inputs });
    }
    const previous = this.#library.version(row.previous_version_id);
    if (
      previous === null || previous.manifestPath === null ||
      previous.manifestSha256 === null
    ) return null;
    try {
      const old = await loadVersion(
        this.#store,
        previous.manifestPath,
        previous.manifestSha256,
      );
      return diffVersions(
        { id: previous.id, bundle: old.bundle, inputs: previous.definition },
        { bundle, inputs },
      );
    } catch (error) {
      // The dialog works without the diff. The report is what blocks.
      this.#logger?.warn("map.diff.unavailable", {
        mapId: row.map_id,
        errorName: error instanceof Error ? error.name : "unknown",
      });
      return null;
    }
  }

  async #view(row: BuildRow, events: BuildEvent[]): Promise<BuildView> {
    const draft = this.#drafts.document(row.map_id);
    let matchesDraft = false;
    if (draft !== null) {
      const parsed = buildInputsOf(
        this.#regions === undefined
          ? draft.document
          : withBuildRegion(draft.document, row.inputs_json),
      );
      matchesDraft = parsed.ok &&
        await computeInputHash(parsed.inputs) === row.input_hash;
    }
    const facts = row.facts_json === null
      ? null
      : JSON.parse(row.facts_json) as VersionFacts;
    const summary = row.summary_json === null
      ? null
      : JSON.parse(row.summary_json) as BuildSummary;
    return {
      id: row.id,
      mapId: row.map_id,
      draftRevision: row.draft_revision,
      matchesDraft,
      state: row.state,
      createdAt: instantFromDb(row.created_at),
      finishedAt: row.finished_at === null
        ? null
        : instantFromDb(row.finished_at),
      events,
      failure: row.failure_json === null ? null : JSON.parse(row.failure_json),
      result: facts === null || summary === null ? null : {
        versionId: summary.mapVersionId,
        facts,
        diff: row.diff_json === null ? null : JSON.parse(row.diff_json),
        previousVersionId: row.previous_version_id,
      },
    };
  }

  /**
   * Where the files of a succeeded build are, for the editor's map: its
   * stations, lines and basemap before anything is published. The build
   * need not match the draft: the editor shows the last one it has.
   */
  async buildFiles(
    userId: string,
    mapId: string,
    buildId: string,
  ): Promise<{ manifestPath: string; manifestSha256: string }> {
    this.#library.owned(userId, mapId);
    await this.#sync(this.#buildRow(mapId, buildId));
    const row = this.#buildRow(mapId, buildId);
    if (row.state !== "succeeded" || row.summary_json === null) {
      throw new MapError("map.build_not_ready");
    }
    const summary = JSON.parse(row.summary_json) as BuildSummary;
    return {
      manifestPath: summary.manifestPath,
      manifestSha256: summary.manifestSha256,
    };
  }

  #buildRow(mapId: string, buildId: string): BuildRow {
    const row = this.#db.prepare(
      "SELECT * FROM map_builds WHERE id = ? AND map_id = ?",
    ).get(buildId, mapId) as BuildRow | undefined;
    if (row === undefined) throw new MapError("map.build_not_found");
    return row;
  }

  /** A succeeded build of the current draft, or the reason it cannot be used. */
  async #usable(
    userId: string,
    mapId: string,
    buildId: string,
  ): Promise<{ row: BuildRow; facts: VersionFacts; summary: BuildSummary }> {
    this.#library.owned(userId, mapId);
    const row = this.#buildRow(mapId, buildId);
    await this.#sync(row);
    const fresh = this.#buildRow(mapId, buildId);
    if (
      fresh.state !== "succeeded" || fresh.facts_json === null ||
      fresh.summary_json === null
    ) {
      throw new MapError("map.build_not_ready");
    }
    const draft = this.#drafts.document(mapId);
    const parsed = draft === null ? null : buildInputsOf(
      this.#regions === undefined
        ? draft.document
        : withBuildRegion(draft.document, fresh.inputs_json),
    );
    if (
      parsed === null || !parsed.ok ||
      await computeInputHash(parsed.inputs) !== fresh.input_hash ||
      (this.#library.lastPublished(mapId)?.id ?? null) !==
        fresh.previous_version_id
    ) {
      throw new MapError("map.build_stale");
    }
    return {
      row: fresh,
      facts: JSON.parse(fresh.facts_json),
      summary: JSON.parse(fresh.summary_json),
    };
  }

  // ---- Publishing ----

  /**
   * Turns a succeeded build of the current draft into the next version
   * (02 §1.12). Errors in the report block it, every warning needs an
   * acknowledgement, and the changelog is the author's note.
   */
  async publish(
    userId: string,
    mapId: string,
    input: {
      buildId: string;
      changelog: string;
      acknowledgedWarnings: readonly number[];
    },
  ): Promise<VersionRecord> {
    const { row, facts, summary } = await this.#usable(
      userId,
      mapId,
      input.buildId,
    );
    const { report } = facts;
    if (report.blocksPublishing) {
      throw new MapError("map.validation_blocked", { errors: report.errors });
    }
    const acknowledged = new Set(input.acknowledgedWarnings);
    const missing =
      report.entries.filter((entry, index) =>
        entry.severity === "warning" && !acknowledged.has(index)
      ).length;
    if (missing > 0) {
      throw new MapError("map.warnings_unacknowledged", { count: missing });
    }

    const versionId = summary.mapVersionId;
    const existing = this.#library.version(versionId);
    if (
      existing !== null &&
      !(existing.mapId === mapId && existing.lifecycle === "preview")
    ) {
      throw new MapError("map.version_exists");
    }
    const now = instantToDb(this.#clock.now());
    transaction(this.#db, () => {
      const last = this.#db.prepare(
        `SELECT COALESCE(MAX(version), 0) AS n FROM player_map_versions
         WHERE map_id = ? AND lifecycle <> 'preview'`,
      ).get(mapId) as { n: number };
      this.#db.prepare(
        `UPDATE player_map_versions SET lifecycle = 'superseded'
         WHERE map_id = ? AND lifecycle = 'current'`,
      ).run(mapId);
      const number = last.n + 1;
      const columns = [
        number,
        row.inputs_json,
        JSON.stringify(facts.sourceSnapshot),
        row.finished_at,
        input.changelog,
        now,
        userId,
        row.previous_version_id,
        summary.manifestPath,
        summary.manifestSha256,
        row.summary_json,
        row.facts_json,
        row.diff_json,
      ];
      if (existing === null) {
        this.#db.prepare(
          `INSERT INTO player_map_versions
             (version, definition_json, source_snapshot_json, built_at,
              changelog, published_at, published_by, previous_version_id,
              manifest_path, manifest_sha256, summary_json, facts_json,
              diff_json, id, map_id, status, lifecycle)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ready', 'current')`,
        ).run(...columns, versionId, mapId);
      } else {
        // The preview of these exact inputs becomes the version.
        this.#db.prepare(
          `UPDATE player_map_versions SET version = ?, definition_json = ?,
             source_snapshot_json = ?, built_at = ?, changelog = ?,
             published_at = ?, published_by = ?, previous_version_id = ?,
             manifest_path = ?, manifest_sha256 = ?, summary_json = ?,
             facts_json = ?, diff_json = ?, lifecycle = 'current',
             expires_at = NULL
           WHERE id = ?`,
        ).run(...columns, versionId);
      }
      this.#db.prepare(
        "UPDATE player_maps SET updated_at = ? WHERE id = ?",
      ).run(now, mapId);
    });
    this.#logger?.info("map.published", {
      mapId,
      versionId,
      warnings: report.warnings,
    });
    return this.#library.version(versionId)!;
  }

  // ---- Sandbox rooms ----

  /**
   * Opens a sandbox room on the preview of a build of the current draft, or,
   * with `roomId`, moves an existing sandbox room of this map to it ("Rebuild
   * preview"). The room is deleted after seven days.
   * TODO(SRV-06): joining by link, simulated pins and the `sandbox: true`
   * events are the room's. This only creates the room row and its pin.
   */
  async createSandbox(
    userId: string,
    mapId: string,
    input: { buildId: string; roomId?: string | undefined },
  ): Promise<SandboxRecord> {
    const { row, facts, summary } = await this.#usable(
      userId,
      mapId,
      input.buildId,
    );
    if (input.roomId !== undefined) {
      this.#sandboxRow(mapId, input.roomId, userId);
    }
    const versionId = summary.mapVersionId;
    const clock = this.#clock.now();
    const now = instantToDb(clock);
    let roomId = input.roomId ?? "";
    transaction(this.#db, () => {
      const existing = this.#library.version(versionId);
      if (existing === null) {
        const number = this.#db.prepare(
          `SELECT MIN(MIN(version), 0) - 1 AS n FROM player_map_versions
           WHERE map_id = ?`,
        ).get(mapId) as { n: number | null };
        this.#db.prepare(
          `INSERT INTO player_map_versions
             (id, map_id, version, definition_json, status, lifecycle,
              source_snapshot_json, built_at, expires_at, previous_version_id,
              manifest_path, manifest_sha256, summary_json, facts_json,
              diff_json)
           VALUES (?, ?, ?, ?, 'ready', 'preview', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          versionId,
          mapId,
          number.n ?? -1,
          row.inputs_json,
          JSON.stringify(facts.sourceSnapshot),
          row.finished_at,
          instantToDb(clock.add(SANDBOX_TTL)),
          row.previous_version_id,
          summary.manifestPath,
          summary.manifestSha256,
          row.summary_json,
          row.facts_json,
          row.diff_json,
        );
      } else if (existing.mapId !== mapId) {
        // The same inputs are published by another map, as with a fork that
        // was not changed. The sandbox can use that version if the author
        // may see it.
        if (this.#library.viewableVersion(userId, versionId) === null) {
          throw new MapError("map.version_exists");
        }
      }
      if (input.roomId === undefined) {
        const inputs = JSON.parse(row.inputs_json) as BuildInputs;
        const settings = this.#settingsOf(userId, mapId, inputs, versionId);
        const created = this.#room(() =>
          this.#rooms.create(userId, settings, { sandbox: true })
        );
        roomId = created.id;
        this.#db.prepare(
          `INSERT INTO map_sandboxes
             (room_id, map_id, owner_user_id, created_at, expires_at)
           VALUES (?, ?, ?, ?, ?)`,
        ).run(roomId, mapId, userId, now, instantToDb(clock.add(SANDBOX_TTL)));
      } else {
        this.#room(() =>
          this.#rooms.update(userId, roomId, { mapVersionId: versionId })
        );
      }
      // Previews that no room uses any more.
      this.#db.prepare(
        `DELETE FROM player_map_versions
         WHERE map_id = ? AND lifecycle = 'preview' AND id <> ?
           AND NOT EXISTS (SELECT 1 FROM rooms r
                           WHERE r.map_version_id = player_map_versions.id)`,
      ).run(mapId, versionId);
    });
    return this.#sandbox(roomId)!;
  }

  /** The settings of a new sandbox room: the map's own size and zone. */
  #settingsOf(
    userId: string,
    mapId: string,
    inputs: BuildInputs,
    versionId: string,
  ): RoomSettings {
    const map = this.#library.find(mapId);
    const user = this.#db.prepare(
      "SELECT default_units FROM users WHERE id = ?",
    ).get(userId) as { default_units: RoomSettings["units"] } | undefined;
    return zRoomSettings.parse({
      name: `Sandbox: ${map?.title ?? ""}`.trim().slice(0, ROOM_NAME_MAX),
      mapVersionId: versionId,
      size: map?.recommendedSize ?? "M",
      units: user?.default_units ?? "metric",
      timeZone: inputs.primaryTimeZone,
    });
  }

  /** The room service refuses with its own errors. A sandbox can only fail on the pin. */
  #room<T>(run: () => T): T {
    try {
      return run();
    } catch (error) {
      if (error instanceof RoomError) {
        throw new MapError("map.version_unusable");
      }
      throw error;
    }
  }

  sandboxes(userId: string, mapId: string): SandboxRecord[] {
    this.#library.owned(userId, mapId);
    const rows = this.#db.prepare(
      `SELECT s.room_id FROM map_sandboxes s JOIN rooms r ON r.id = s.room_id
       WHERE s.map_id = ? AND s.owner_user_id = ? AND r.status <> 'archived'
         AND s.expires_at > ?
       ORDER BY s.created_at, s.room_id`,
    ).all(mapId, userId, instantToDb(this.#clock.now())) as unknown as {
      room_id: string;
    }[];
    return rows.map((r) => this.#sandbox(r.room_id)!);
  }

  deleteSandbox(userId: string, mapId: string, roomId: string): void {
    this.#library.owned(userId, mapId);
    this.#sandboxRow(mapId, roomId, userId);
    this.#dropRoom(roomId);
  }

  /** Whether a room is a sandbox. The room side asks this. */
  isSandbox(roomId: string): boolean {
    return this.#library.isSandbox(roomId);
  }

  /**
   * Deletes a map, or archives it when it has a published version
   * (`MapLibrary.remove`), with its sandbox rooms. Refused while a build of it
   * runs: the pipeline has no way to cancel a job, and a job is shared by
   * everyone who builds the same inputs, so the author waits for it to end.
   */
  async deleteMap(userId: string, mapId: string): Promise<MapRemoval> {
    this.#library.owned(userId, mapId);
    // A build that ended while nobody looked is recorded first.
    for (const id of this.#library.runningBuilds(mapId)) {
      try {
        await this.#sync(this.#buildRow(mapId, id));
      } catch {
        // The pipeline does not answer: the build counts as running.
      }
    }
    if (this.#library.runningBuilds(mapId).length > 0) {
      throw new MapError("map.build_running");
    }
    return transaction(this.#db, () => {
      const rooms = this.#db.prepare(
        "SELECT room_id FROM map_sandboxes WHERE map_id = ?",
      ).all(mapId) as unknown as { room_id: string }[];
      for (const { room_id } of rooms) this.#dropRoom(room_id);
      return this.#library.remove(userId, mapId);
    });
  }

  /** Deletes expired sandbox rooms and collects old versions. */
  sweep(): { sandboxes: number; versions: number } {
    const expired = this.#db.prepare(
      `SELECT s.room_id FROM map_sandboxes s JOIN rooms r ON r.id = s.room_id
       WHERE s.expires_at <= ? AND r.status <> 'archived'`,
    ).all(instantToDb(this.#clock.now())) as unknown as { room_id: string }[];
    for (const { room_id } of expired) this.#dropRoom(room_id);
    const versions = this.#library.collect().length;
    return { sandboxes: expired.length, versions };
  }

  /**
   * Removes a sandbox room. A room that already started a game is archived
   * instead.
   * TODO(SRV-06): delete the game's events and snapshots too.
   */
  #dropRoom(roomId: string): void {
    transaction(this.#db, () => {
      const started = this.#db.prepare(
        "SELECT 1 FROM games WHERE id = ?",
      ).get(roomId) !== undefined;
      if (started) {
        this.#db.prepare("UPDATE rooms SET status = 'archived' WHERE id = ?")
          .run(roomId);
        return;
      }
      for (
        const table of [
          "invites",
          "room_members",
          "teams",
          "map_sandboxes",
        ] as const
      ) {
        this.#db.prepare(`DELETE FROM ${table} WHERE room_id = ?`).run(roomId);
      }
      this.#db.prepare("DELETE FROM rooms WHERE id = ?").run(roomId);
    });
  }

  #sandboxRow(mapId: string, roomId: string, userId: string): void {
    const row = this.#db.prepare(
      `SELECT 1 FROM map_sandboxes s JOIN rooms r ON r.id = s.room_id
       WHERE s.room_id = ? AND s.map_id = ? AND s.owner_user_id = ?
         AND r.status <> 'archived'`,
    ).get(roomId, mapId, userId);
    if (row === undefined) throw new MapError("map.not_found");
  }

  #sandbox(roomId: string): SandboxRecord | null {
    const row = this.#db.prepare(
      `SELECT s.room_id, s.map_id, s.created_at, s.expires_at,
              r.map_version_id
       FROM map_sandboxes s JOIN rooms r ON r.id = s.room_id
       WHERE s.room_id = ?`,
    ).get(roomId) as unknown as
      | {
        room_id: string;
        map_id: string;
        created_at: string;
        expires_at: string;
        map_version_id: string;
      }
      | undefined;
    return row === undefined ? null : {
      roomId: row.room_id,
      mapId: row.map_id,
      versionId: row.map_version_id,
      createdAt: instantFromDb(row.created_at),
      expiresAt: instantFromDb(row.expires_at),
    };
  }
}
