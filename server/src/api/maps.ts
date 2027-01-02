// Handlers for the map routes (02 §1.12). The rules live in `server/src/maps`.
// These turn its refusals into problems and its records into the wire shapes.
import { contract } from "@jetlag/api";
import type { BuildEvent } from "@jetlag/maps-protocol";
import type { ApiContext, UserPrincipal } from "./context.ts";
import { implementApi } from "./implement.ts";
import { problem } from "./problems.ts";
import {
  type BuildView,
  type DraftLock,
  type DraftView,
  type Editor,
  type EditResult,
  type MapAuthoring,
  MapError,
  type MapRecord,
  type Maps,
  PlaceSearchUnavailable,
  type SandboxRecord,
  type VersionRecord,
} from "../maps/mod.ts";

const os = implementApi(contract);

/** The signed-in user. The policy has already checked them. */
function userOf(context: ApiContext): UserPrincipal {
  const { principal } = context;
  if (principal?.kind !== "user") throw problem("server.internal");
  return principal;
}

function mapsOf(context: ApiContext): Maps {
  const maps = context.services.maps;
  if (maps === undefined) throw problem("server.unavailable");
  return maps;
}

/** Builds, publishing and sandboxes need the pipeline and the maps bucket. */
function authoringOf(context: ApiContext): MapAuthoring {
  const authoring = mapsOf(context).authoring;
  if (authoring === undefined) throw problem("server.unavailable");
  return authoring;
}

function editorOf(context: ApiContext): Editor {
  const user = userOf(context);
  return { userId: user.userId, sessionId: user.sessionId };
}

/** Turns the refusals of the map services into problems. */
async function mapped<T>(run: () => T | Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof MapError) {
      throw problem(error.code, {
        ...(Object.keys(error.params).length === 0
          ? {}
          : { params: error.params }),
        ...(error.errors === undefined ? {} : { errors: error.errors }),
      });
    }
    throw error;
  }
}

/**
 * The version the viewer may read: the owner of the map, anyone for a shared
 * map, and a member of a room that pins it whatever the sharing says now.
 */
async function readableVersion(
  context: ApiContext,
  input: { versionId: string; roomId?: string | undefined },
): Promise<VersionRecord> {
  const maps = mapsOf(context);
  const { userId } = userOf(context);
  let asRoomMember = false;
  if (input.roomId !== undefined) {
    const role = await context.services.access.roomRole?.(
      userId,
      input.roomId,
    );
    asRoomMember = role !== undefined && role !== null &&
      maps.library.pinnedBy(input.roomId) === input.versionId;
  }
  const version = maps.library.viewableVersion(userId, input.versionId, {
    asRoomMember,
  });
  if (version === null) throw new MapError("map.version_not_found");
  return version;
}

// ---- Wire shapes ----

function mapView(maps: Maps, viewerId: string, map: MapRecord) {
  const mine = map.ownerId === viewerId;
  return {
    id: map.id,
    ownerId: map.ownerId,
    mine,
    title: map.title,
    description: map.description,
    visibility: map.visibility,
    recommendedSize: map.recommendedSize,
    forkedFrom: map.forkedFromVersionId === null
      ? null
      : { versionId: map.forkedFromVersionId },
    createdAt: map.createdAt,
    updatedAt: map.updatedAt,
    latestVersion: maps.library.latest(map.id),
    draftRevision: mine ? maps.drafts.document(map.id)?.revision ?? 0 : null,
  };
}

const EMPTY_REPORT = {
  entries: [],
  errors: 0,
  warnings: 0,
  infos: 0,
  blocksPublishing: false,
};

function versionView(v: VersionRecord) {
  const report = v.facts?.report ?? EMPTY_REPORT;
  return {
    id: v.id,
    mapId: v.mapId,
    number: v.number,
    lifecycle: v.lifecycle,
    publishedAt: v.publishedAt,
    publishedBy: v.publishedBy,
    changelog: v.changelog,
    previousVersionId: v.previousVersionId,
    expiresAt: v.expiresAt,
    stats: v.facts?.stats ?? { stationCount: 0, areaM2: 0, featureCounts: {} },
    gameDataBytes: v.facts?.gameDataBytes ?? 0,
    validation: {
      errors: report.errors,
      warnings: report.warnings,
      infos: report.infos,
    },
  };
}

function versionDetail(maps: Maps, v: VersionRecord) {
  return {
    ...versionView(v),
    report: v.facts?.report ?? EMPTY_REPORT,
    questionAvailability: v.facts?.questionAvailability ?? {},
    diff: v.diff,
    newerVersion: maps.library.newer(v),
  };
}

function lockView(lock: DraftLock) {
  return lock;
}

function draftView(draft: DraftView) {
  return {
    mapId: draft.mapId,
    revision: draft.revision,
    updatedAt: draft.updatedAt,
    document: draft.document,
    canUndo: draft.canUndo,
    canRedo: draft.canRedo,
    lock: draft.lock === null ? null : lockView(draft.lock),
  };
}

function editView(result: EditResult) {
  return { ...result, lock: lockView(result.lock) };
}

function eventView(event: BuildEvent) {
  return {
    seq: event.seq,
    at: Temporal.Instant.from(event.at),
    type: event.type,
    ...("step" in event ? { step: event.step } : {}),
    ...("index" in event ? { index: event.index } : {}),
    ...("count" in event && event.count !== undefined
      ? { count: event.count }
      : {}),
    ...("code" in event ? { code: event.code } : {}),
    ...("cached" in event ? { cached: event.cached } : {}),
    ...("bytes" in event && event.bytes !== undefined
      ? { bytes: event.bytes }
      : {}),
    ...("totalBytes" in event && event.totalBytes !== undefined
      ? { totalBytes: event.totalBytes }
      : {}),
  };
}

function buildView(build: BuildView) {
  return {
    id: build.id,
    mapId: build.mapId,
    draftRevision: build.draftRevision,
    matchesDraft: build.matchesDraft,
    state: build.state,
    createdAt: build.createdAt,
    finishedAt: build.finishedAt,
    events: build.events.map(eventView),
    failure: build.failure,
    result: build.result === null ? null : {
      versionId: build.result.versionId,
      report: build.result.facts.report,
      diff: build.result.diff,
      stats: build.result.facts.stats,
      gameDataBytes: build.result.facts.gameDataBytes,
      previousVersionId: build.result.previousVersionId,
    },
  };
}

function sandboxView(s: SandboxRecord) {
  return s;
}

export const mapsRouter = {
  maps: {
    list: os.maps.list.handler(({ context, input }) => {
      const maps = mapsOf(context);
      const { userId } = userOf(context);
      const page = maps.library.list(userId, input);
      return {
        items: page.items.map((m) => mapView(maps, userId, m)),
        nextCursor: page.nextCursor,
      };
    }),
    create: os.maps.create.handler(({ context, input }) =>
      mapped(() => {
        const maps = mapsOf(context);
        const { userId } = userOf(context);
        return mapView(maps, userId, maps.library.create(userId, input));
      })
    ),
    get: os.maps.get.handler(({ context, input }) =>
      mapped(() => {
        const maps = mapsOf(context);
        const { userId } = userOf(context);
        const map = maps.library.viewable(userId, input.mapId);
        if (map === null) throw new MapError("map.not_found");
        return mapView(maps, userId, map);
      })
    ),
    update: os.maps.update.handler(({ context, input }) =>
      mapped(() => {
        const maps = mapsOf(context);
        const { userId } = userOf(context);
        const { mapId, ...changes } = input;
        return mapView(
          maps,
          userId,
          maps.library.update(userId, mapId, changes),
        );
      })
    ),
    delete: os.maps.delete.handler(({ context, input }) =>
      mapped(async () => {
        const maps = mapsOf(context);
        const { userId } = userOf(context);
        const outcome = maps.authoring === undefined
          ? maps.library.remove(userId, input.mapId)
          : await maps.authoring.deleteMap(userId, input.mapId);
        return { mapId: input.mapId, outcome };
      })
    ),
    gallery: os.maps.gallery.handler(({ context, input }) => {
      const maps = mapsOf(context);
      const { userId } = userOf(context);
      const page = maps.library.gallery(input.q, input);
      return {
        items: page.items.map((m) => mapView(maps, userId, m)),
        nextCursor: page.nextCursor,
      };
    }),
    placeZone: os.maps.placeZone.handler(async ({ context, input }) => {
      const places = mapsOf(context).places;
      if (places === undefined) throw problem("server.unavailable");
      try {
        return { zone: await places.zoneAt(input.lon, input.lat) };
      } catch (error) {
        if (error instanceof PlaceSearchUnavailable) {
          throw problem("server.unavailable");
        }
        throw error;
      }
    }),
    places: os.maps.places.handler(async ({ context, input }) => {
      const places = mapsOf(context).places;
      if (places === undefined) throw problem("server.unavailable");
      try {
        return { items: await places.search(input.q, input.lang ?? "en") };
      } catch (error) {
        if (error instanceof PlaceSearchUnavailable) {
          throw problem("server.unavailable");
        }
        throw error;
      }
    }),
    draft: {
      get: os.maps.draft.get.handler(({ context, input }) =>
        mapped(() => {
          const maps = mapsOf(context);
          const user = userOf(context);
          maps.library.owned(user.userId, input.mapId);
          const draft = maps.drafts.get(input.mapId, user.sessionId);
          if (draft === null) throw new MapError("map.not_found");
          return draftView(draft);
        })
      ),
      edit: os.maps.draft.edit.handler(({ context, input }) =>
        mapped(() => {
          const maps = mapsOf(context);
          const editor = editorOf(context);
          maps.library.owned(editor.userId, input.mapId);
          return editView(maps.drafts.edit(
            input.mapId,
            editor,
            input.baseRevision,
            input.patch,
            input.label,
          ));
        })
      ),
      undo: os.maps.draft.undo.handler(({ context, input }) =>
        mapped(() => {
          const maps = mapsOf(context);
          const editor = editorOf(context);
          maps.library.owned(editor.userId, input.mapId);
          return editView(
            maps.drafts.undo(input.mapId, editor, input.baseRevision),
          );
        })
      ),
      redo: os.maps.draft.redo.handler(({ context, input }) =>
        mapped(() => {
          const maps = mapsOf(context);
          const editor = editorOf(context);
          maps.library.owned(editor.userId, input.mapId);
          return editView(
            maps.drafts.redo(input.mapId, editor, input.baseRevision),
          );
        })
      ),
      lock: os.maps.draft.lock.handler(({ context, input }) =>
        mapped(() => {
          const maps = mapsOf(context);
          const editor = editorOf(context);
          maps.library.owned(editor.userId, input.mapId);
          return lockView(
            maps.drafts.lock(input.mapId, editor, input.takeOver),
          );
        })
      ),
      region: os.maps.draft.region.handler(({ context, input }) =>
        mapped(async () => ({
          region: await authoringOf(context).draftRegion(
            userOf(context).userId,
            input.mapId,
          ),
        }))
      ),
    },
    builds: {
      start: os.maps.builds.start.handler(({ context, input }) =>
        mapped(async () =>
          buildView(
            await authoringOf(context).startBuild(
              userOf(context).userId,
              input.mapId,
            ),
          )
        )
      ),
      get: os.maps.builds.get.handler(({ context, input }) =>
        mapped(async () =>
          buildView(
            await authoringOf(context).getBuild(
              userOf(context).userId,
              input.mapId,
              input.buildId,
              input.after,
            ),
          )
        )
      ),
      access: os.maps.builds.access.handler(({ context, input }) =>
        mapped(async () => {
          const access = mapsOf(context).access;
          if (access === undefined) throw new MapError("server.unavailable");
          const files = await authoringOf(context).buildFiles(
            userOf(context).userId,
            input.mapId,
            input.buildId,
          );
          return await access.access(
            files,
            input.part === undefined ? {} : { part: input.part },
          );
        })
      ),
    },
    publish: os.maps.publish.handler(({ context, input }) =>
      mapped(async () => {
        const maps = mapsOf(context);
        const version = await authoringOf(context).publish(
          userOf(context).userId,
          input.mapId,
          input,
        );
        return versionDetail(maps, version);
      })
    ),
    versions: {
      list: os.maps.versions.list.handler(({ context, input }) =>
        mapped(() => {
          const maps = mapsOf(context);
          const { userId } = userOf(context);
          if (maps.library.viewable(userId, input.mapId) === null) {
            throw new MapError("map.not_found");
          }
          const page = maps.library.versions(input.mapId, input);
          return {
            items: page.items.map(versionView),
            nextCursor: page.nextCursor,
          };
        })
      ),
      deprecate: os.maps.versions.deprecate.handler(({ context, input }) =>
        mapped(() =>
          versionView(
            mapsOf(context).library.deprecate(
              userOf(context).userId,
              input.mapId,
              input.versionId,
            ),
          )
        )
      ),
    },
    curation: {
      summary: os.maps.curation.summary.handler(({ context, input }) =>
        mapped(() =>
          mapsOf(context).curation.summary(
            userOf(context).userId,
            input.mapId,
            input.buildId,
          )
        )
      ),
      features: os.maps.curation.features.handler(({ context, input }) =>
        mapped(() => {
          const { mapId, ...query } = input;
          return mapsOf(context).curation.features(
            userOf(context).userId,
            mapId,
            query,
          );
        })
      ),
      newSince: os.maps.curation.newSince.handler(({ context, input }) =>
        mapped(() => {
          const { mapId, ...query } = input;
          return mapsOf(context).curation.newSince(
            userOf(context).userId,
            mapId,
            query,
          );
        })
      ),
      provenance: os.maps.curation.provenance.handler(({ context, input }) =>
        mapped(() =>
          mapsOf(context).curation.provenance(
            userOf(context).userId,
            input.mapId,
            input.category,
            input.ref,
            input.buildId,
          )
        )
      ),
      stations: os.maps.curation.stations.handler(({ context, input }) =>
        mapped(() => {
          const { mapId, ...query } = input;
          return mapsOf(context).curation.stations(
            userOf(context).userId,
            mapId,
            query,
          );
        })
      ),
      stationProvenance: os.maps.curation.stationProvenance.handler((
        { context, input },
      ) =>
        mapped(() =>
          mapsOf(context).curation.stationProvenance(
            userOf(context).userId,
            input.mapId,
            input.id,
            input.buildId,
          )
        )
      ),
      areas: os.maps.curation.areas.handler(({ context, input }) =>
        mapped(() => {
          const { mapId, ...query } = input;
          return mapsOf(context).curation.areas(
            userOf(context).userId,
            mapId,
            query,
          );
        })
      ),
      orphans: os.maps.curation.orphans.handler(({ context, input }) =>
        mapped(() =>
          mapsOf(context).curation.orphans(
            userOf(context).userId,
            input.mapId,
            input.buildId,
          )
        )
      ),
      decide: os.maps.curation.decide.handler(({ context, input }) =>
        mapped(() => {
          const { mapId, ...request } = input;
          return mapsOf(context).curation.decide(
            editorOf(context),
            mapId,
            request,
          );
        })
      ),
      categories: {
        list: os.maps.curation.categories.list.handler(({ context, input }) =>
          mapped(() =>
            mapsOf(context).curation.categories(
              userOf(context).userId,
              input.mapId,
              input.buildId,
            )
          )
        ),
        update: os.maps.curation.categories.update.handler((
          { context, input },
        ) =>
          mapped(() => {
            const { mapId, key, ...update } = input;
            return mapsOf(context).curation.updateCategory(
              editorOf(context),
              mapId,
              key,
              update,
            );
          })
        ),
      },
    },
    sandbox: {
      create: os.maps.sandbox.create.handler(({ context, input }) =>
        mapped(async () =>
          sandboxView(
            await authoringOf(context).createSandbox(
              userOf(context).userId,
              input.mapId,
              input,
            ),
          )
        )
      ),
      list: os.maps.sandbox.list.handler(({ context, input }) =>
        mapped(() => ({
          items: authoringOf(context).sandboxes(
            userOf(context).userId,
            input.mapId,
          ).map(sandboxView),
        }))
      ),
      delete: os.maps.sandbox.delete.handler(({ context, input }) =>
        mapped(() => {
          authoringOf(context).deleteSandbox(
            userOf(context).userId,
            input.mapId,
            input.roomId,
          );
          return { roomId: input.roomId };
        })
      ),
    },
  },
  mapVersions: {
    get: os.mapVersions.get.handler(({ context, input }) =>
      mapped(async () => {
        const version = await readableVersion(context, input);
        return versionDetail(mapsOf(context), version);
      })
    ),
    access: os.mapVersions.access.handler(({ context, input }) =>
      mapped(async () => {
        const access = mapsOf(context).access;
        if (access === undefined) throw new MapError("server.unavailable");
        const version = await readableVersion(context, input);
        return await access.access(
          version,
          input.part === undefined ? {} : { part: input.part },
        );
      })
    ),
    fork: os.mapVersions.fork.handler(({ context, input }) =>
      mapped(() => {
        const maps = mapsOf(context);
        const { userId } = userOf(context);
        return mapView(
          maps,
          userId,
          maps.library.fork(userId, input.versionId, input.title),
        );
      })
    ),
  },
};
