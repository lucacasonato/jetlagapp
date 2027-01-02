// The Maps tab (03 §2.3 M1) and a map's page (M2): the author's maps, a new
// map, and a map's versions with deprecating one (02 §1.12). The views get
// models and callbacks (V2-17). The editor is `map-editor.ts`.
import {
  type MapVersionView,
  type PlayerMapView,
  zMapVersion,
  zPlayerMap,
} from "@jetlag/api";
import { type Api, ApiProblemError } from "@jetlag/client";
import type { MsgRef } from "@jetlag/ui";
import { postMapNotice, takeMapNotice } from "./map-notice.ts";
import { userText } from "./user-text.ts";

export type MapsApi = Pick<Api, "maps">;

export const mapPath = (id: string): string =>
  `/maps/${encodeURIComponent(id)}`;
export const editorPath = (id: string): string => `${mapPath(id)}/edit`;

/** A map with a published version is archived, not deleted (02 §1.12). */
export type MapRemoval = "deleted" | "archived";

/** What the author is told after a map went. */
export function removedNotice(outcome: MapRemoval, title: string): MsgRef {
  return {
    key: outcome === "archived"
      ? "maps.remove.notice.archived"
      : "maps.remove.notice.deleted",
    params: { map: userText(title) },
  };
}

/** Why a map could not be deleted: a running build gets its own words. */
export function removeProblemOf(error: unknown): MsgRef {
  return error instanceof ApiProblemError &&
      error.code === "map.build_running"
    ? { key: "error.map.build_running" }
    : { key: "maps.remove.failed" };
}

export type MapsListModel =
  | { readonly kind: "loading" }
  | { readonly kind: "failed" }
  | {
    readonly kind: "ready";
    readonly maps: readonly PlayerMapView[];
    readonly creating: boolean;
    readonly createFailed: MsgRef | undefined;
    /** The map being deleted or archived. */
    readonly removing: string | undefined;
    readonly removeFailed: MsgRef | undefined;
    /** A note left by the last delete, or by the map page. */
    readonly notice: MsgRef | undefined;
  };

/** Reads the author's maps and makes new ones. */
export class MapsListController {
  readonly #api: MapsApi;
  readonly #navigate: (path: string) => void;
  readonly #listeners = new Set<() => void>();
  #model: MapsListModel = { kind: "loading" };

  constructor(deps: { api: MapsApi; navigate: (path: string) => void }) {
    this.#api = deps.api;
    this.#navigate = deps.navigate;
  }

  get model(): MapsListModel {
    return this.#model;
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #set(model: MapsListModel): void {
    this.#model = model;
    for (const listener of [...this.#listeners]) listener();
  }

  async load(): Promise<void> {
    try {
      const page = await this.#api.maps.list({ limit: 100 });
      const maps = page.items.map((m) => zPlayerMap.parse(m))
        .filter((m) => m.mine)
        .sort((a, b) => Temporal.Instant.compare(b.updatedAt, a.updatedAt));
      this.#set({
        kind: "ready",
        maps,
        creating: false,
        createFailed: undefined,
        removing: undefined,
        removeFailed: undefined,
        notice: takeMapNotice(),
      });
    } catch {
      if (this.#model.kind !== "ready") this.#set({ kind: "failed" });
    }
  }

  /**
   * Deletes a map, or archives it when it has a published version. The server
   * decides which and refuses while a build of the map runs. Only the owner
   * can, and the list only holds their maps.
   */
  async remove(mapId: string): Promise<void> {
    const model = this.#model;
    if (model.kind !== "ready" || model.removing !== undefined) return;
    const title = model.maps.find((m) => m.id === mapId)?.title ?? "";
    this.#set({ ...model, removing: mapId, removeFailed: undefined });
    try {
      const { outcome } = await this.#api.maps.delete({ mapId });
      const now = this.#model;
      if (now.kind !== "ready") return;
      this.#set({
        ...now,
        maps: now.maps.filter((m) => m.id !== mapId),
        removing: undefined,
        notice: removedNotice(outcome, title),
      });
    } catch (error) {
      const now = this.#model;
      if (now.kind !== "ready") return;
      this.#set({
        ...now,
        removing: undefined,
        removeFailed: removeProblemOf(error),
      });
    }
  }

  dismiss(): void {
    const model = this.#model;
    if (model.kind === "ready") {
      this.#set({ ...model, notice: undefined, removeFailed: undefined });
    }
  }

  /** Makes a map with an empty draft and opens its editor. */
  async create(title: string): Promise<void> {
    const model = this.#model;
    if (model.kind !== "ready" || model.creating || title.trim() === "") return;
    this.#set({ ...model, creating: true, createFailed: undefined });
    try {
      const map = await this.#api.maps.create({
        title: title.trim(),
        visibility: "private",
      });
      this.#navigate(editorPath(map.id));
    } catch (error) {
      const now = this.#model;
      if (now.kind !== "ready") return;
      this.#set({
        ...now,
        creating: false,
        createFailed: error instanceof ApiProblemError &&
            error.code === "auth.entitlement_required"
          ? { key: "maps.home.create.locked" }
          : { key: "maps.home.create.failed" },
      });
    }
  }
}

export type MapDetailModel =
  | { readonly kind: "loading" }
  | { readonly kind: "notFound" }
  /** The map was deleted or archived from this page: the screen leaves it. */
  | { readonly kind: "removed" }
  | { readonly kind: "failed" }
  | {
    readonly kind: "ready";
    readonly map: PlayerMapView;
    readonly versions: readonly MapVersionView[];
    /** The version being deprecated. */
    readonly busy: string | undefined;
    readonly problem: MsgRef | undefined;
    /** Deleting or archiving is on its way. */
    readonly removing: boolean;
  };

/** A map's page: what it is, its versions, sharing. */
export class MapDetailController {
  readonly #api: MapsApi;
  readonly #mapId: string;
  readonly #listeners = new Set<() => void>();
  #model: MapDetailModel = { kind: "loading" };

  constructor(deps: { api: MapsApi; mapId: string }) {
    this.#api = deps.api;
    this.#mapId = deps.mapId;
  }

  get model(): MapDetailModel {
    return this.#model;
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #set(model: MapDetailModel): void {
    this.#model = model;
    for (const listener of [...this.#listeners]) listener();
  }

  async load(): Promise<void> {
    try {
      const [map, versions] = await Promise.all([
        this.#api.maps.get({ mapId: this.#mapId }),
        this.#api.maps.versions.list({ mapId: this.#mapId, limit: 100 }),
      ]);
      this.#set({
        kind: "ready",
        map: zPlayerMap.parse(map),
        versions: versions.items.map((v) => zMapVersion.parse(v)),
        busy: undefined,
        problem: undefined,
        removing: false,
      });
    } catch (error) {
      this.#set({
        kind: error instanceof ApiProblemError && error.code === "map.not_found"
          ? "notFound"
          : "failed",
      });
    }
  }

  /** Marks a version as wrong (02 §1.12): lobbies get a stronger banner. */
  async deprecate(versionId: string): Promise<void> {
    const model = this.#model;
    if (model.kind !== "ready" || model.busy !== undefined) return;
    this.#set({ ...model, busy: versionId, problem: undefined });
    try {
      const updated = zMapVersion.parse(
        await this.#api.maps.versions.deprecate({
          mapId: this.#mapId,
          versionId,
        }),
      );
      const now = this.#model;
      if (now.kind !== "ready") return;
      this.#set({
        ...now,
        busy: undefined,
        versions: now.versions.map((v) => (v.id === updated.id ? updated : v)),
      });
    } catch {
      const now = this.#model;
      if (now.kind === "ready") {
        this.#set({
          ...now,
          busy: undefined,
          problem: { key: "maps.detail.problem" },
        });
      }
    }
  }

  async setVisibility(visibility: PlayerMapView["visibility"]): Promise<void> {
    const model = this.#model;
    if (model.kind !== "ready" || model.map.visibility === visibility) return;
    this.#set({
      ...model,
      map: { ...model.map, visibility },
      problem: undefined,
    });
    try {
      await this.#api.maps.update({ mapId: this.#mapId, visibility });
    } catch {
      const now = this.#model;
      if (now.kind === "ready") {
        this.#set({
          ...now,
          map: model.map,
          problem: { key: "maps.detail.problem" },
        });
      }
    }
  }

  /**
   * Deletes the map, or archives it when it has a published version. Games and
   * rooms that use a version keep it. A failure keeps the page and says why.
   */
  async remove(): Promise<void> {
    const model = this.#model;
    if (model.kind !== "ready" || model.removing) return;
    this.#set({ ...model, removing: true, problem: undefined });
    try {
      const { outcome } = await this.#api.maps.delete({ mapId: this.#mapId });
      postMapNotice(removedNotice(outcome, model.map.title));
      this.#set({ kind: "removed" });
    } catch (error) {
      const now = this.#model;
      if (now.kind === "ready") {
        this.#set({
          ...now,
          removing: false,
          problem: removeProblemOf(error),
        });
      }
    }
  }
}
