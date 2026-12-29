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

export type MapsApi = Pick<Api, "maps">;

export const mapPath = (id: string): string =>
  `/maps/${encodeURIComponent(id)}`;
export const editorPath = (id: string): string => `${mapPath(id)}/edit`;

export type MapsListModel =
  | { readonly kind: "loading" }
  | { readonly kind: "failed" }
  | {
    readonly kind: "ready";
    readonly maps: readonly PlayerMapView[];
    readonly creating: boolean;
    readonly createFailed: MsgRef | undefined;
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
      });
    } catch {
      if (this.#model.kind !== "ready") this.#set({ kind: "failed" });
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
  | { readonly kind: "failed" }
  | {
    readonly kind: "ready";
    readonly map: PlayerMapView;
    readonly versions: readonly MapVersionView[];
    /** The version being deprecated. */
    readonly busy: string | undefined;
    readonly problem: MsgRef | undefined;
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
}
