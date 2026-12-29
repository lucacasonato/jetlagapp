// The "Create room" screen (03 §4.2, L1): owns the draft, reads the maps the
// host can pick, and creates the room through the rooms API. The view gets a
// model and callbacks (V2-17). The lobby is the next screen: this controller
// stops at "room created" and hands over the room id.
import {
  ROOM_NAME_MAX,
  type RoomSize,
  zPlayerMap,
  zRoomCreate,
} from "@jetlag/api";
import {
  type Api,
  ApiProblemError,
  isApiProblem,
  NetworkError,
  systemLocalClock,
  systemRandom,
  uuidv7,
} from "@jetlag/client";
import type { DeckPresetId } from "@jetlag/rules";
import type { MsgRef } from "@jetlag/ui";
import { z } from "zod";
import type {
  MapTab,
  RoomCreateActions,
  RoomCreateModel,
  Which,
} from "../../views/room-create/types.ts";
import { ref } from "../screens.ts";
import {
  buildModel,
  choiceOf,
  type MapList,
  type RoomCreateState,
} from "./room-create-model.ts";
import {
  type FilterId,
  mapDeckInputOf,
  STANDARD_DECK,
  withCount,
  withMapFacts,
  withPreset,
  withShown,
} from "./room-deck.ts";
import {
  deckInputsOf,
  initialDraft,
  type MapChoice,
  type RoomDraft,
  sizeForStations,
  STEP_IDS,
  stepProblems,
  toRoomCreate,
  type Units,
} from "./room-draft.ts";
import { nextDay } from "./room-schedule.ts";
import { unlockPath } from "./unlock.ts";

/** The part of the API client this screen calls. */
export type RoomCreateApi = Pick<Api, "rooms" | "maps" | "mapVersions" | "me">;

export interface RoomCreateDeps {
  api: RoomCreateApi;
  navigate(path: string): void;
  /** The device's full locale (`en-GB`): the units without a preference. */
  locale: string;
  /** The account's units preference (Settings), when known. */
  units?: "metric" | "imperial" | undefined;
  deviceZone: string;
  /** `?mapId=` from the address: "Create room with this map". */
  initialMapId?: string | undefined;
  newId?: () => string;
}

const PAGE = 50;

/** Where the host lands once the room exists. The lobby opens its invite sheet. */
export function lobbyPath(roomId: string): string {
  return `/rooms/${encodeURIComponent(roomId)}?invite=1`;
}

/** The text for a failed create or read. */
export function failureOf(error: unknown): MsgRef {
  if (error instanceof NetworkError) return ref("rooms.create.error.offline");
  if (error instanceof ApiProblemError) {
    switch (error.code) {
      case "room.map_unavailable":
      case "room.expansion_locked":
      case "map.version_deprecated":
      case "map.version_unusable":
      case "rate_limit.exceeded":
        return ref(`error.${error.code}`);
      case "request.invalid":
        return ref("rooms.create.error.invalid");
      case "server.unavailable":
        return ref("rooms.create.error.unavailable");
      default:
        return ref("rooms.create.error.generic");
    }
  }
  return ref("rooms.create.error.generic");
}

export class RoomCreateController {
  readonly #deps: RoomCreateDeps;
  readonly #listeners = new Set<() => void>();
  readonly #newId: () => string;
  #state: RoomCreateState;
  #model: RoomCreateModel;
  #key: string | undefined;
  #mapsLoaded = { mine: false, public: false };
  #disposed = false;

  constructor(deps: RoomCreateDeps) {
    this.#deps = deps;
    this.#newId = deps.newId ?? (() => crypto.randomUUID());
    const empty: MapList = { items: [], loading: false, failed: false };
    // The schedule starts with one empty game day to fill in.
    const draft = initialDraft({
      locale: deps.locale,
      units: deps.units,
      timeZone: deps.deviceZone,
      expansionUnlocked: false,
    });
    this.#state = {
      draft: { ...draft, days: [{ id: this.#newId() }] },
      step: 0,
      wide: false,
      tab: "mine",
      mine: empty,
      gallery: empty,
      extra: [],
      submitting: false,
      failure: undefined,
      locked: false,
      deckOpen: false,
      deckFilters: [],
      attempted: false,
      deviceZone: deps.deviceZone,
    };
    this.#model = buildModel(this.#state);
  }

  get model(): RoomCreateModel {
    return this.#model;
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  dispose(): void {
    this.#disposed = true;
    this.#listeners.clear();
  }

  /** Reads what the screen needs. Call once, after `subscribe`. */
  async start(): Promise<void> {
    const entitlements = this.#entitlements();
    const mine = this.#loadMaps("mine");
    const initial = this.#deps.initialMapId;
    if (initial !== undefined) await this.#openMap(initial);
    await Promise.all([entitlements, mine]);
  }

  setWide(wide: boolean): void {
    if (wide !== this.#state.wide) this.#patch({ wide });
  }

  // -- reads -------------------------------------------------------------------

  async #entitlements(): Promise<void> {
    try {
      const { items } = await this.#deps.api.me.entitlements.list();
      const products = new Set<string>(items.map((grant) => grant.product));
      this.#patch({ locked: !products.has("base") });
      // A fresh draft starts with the expansion on when the host owns it.
      if (products.has("exp1") && !this.#touched.expansion) {
        this.#draft({ expansion: true }, false);
      }
    } catch {
      // Not knowing is not a lock. The create call says if it is one.
    }
  }

  readonly #touched = { expansion: false };

  async #loadMaps(tab: MapTab): Promise<void> {
    const key = tab === "mine" ? "mine" : "gallery";
    this.#patch({ [key]: { items: [], loading: true, failed: false } });
    try {
      const page = tab === "mine"
        ? await this.#deps.api.maps.list({ limit: PAGE })
        : await this.#deps.api.maps.gallery({ limit: PAGE });
      this.#mapsLoaded[tab] = true;
      // The client answers with the wire form: timestamps are strings.
      const items = page.items.map((item) => zPlayerMap.parse(item));
      this.#patch({ [key]: { items, loading: false, failed: false } });
    } catch {
      this.#patch({ [key]: { items: [], loading: false, failed: true } });
    }
  }

  async #openMap(mapId: string): Promise<void> {
    try {
      const map = zPlayerMap.parse(await this.#deps.api.maps.get({ mapId }));
      this.#patch({
        extra: [map],
        tab: map.mine ? "mine" : "public",
      });
      this.#choose(map.id);
    } catch {
      // The map is gone or private: the host picks another one.
    }
  }

  async #readStations(choice: MapChoice): Promise<void> {
    try {
      const detail = await this.#deps.api.mapVersions.get({
        versionId: choice.versionId,
      });
      const current = this.#state.draft.map;
      if (current?.versionId !== choice.versionId) return;
      const stationCount = detail.stats.stationCount;
      const deckInput = mapDeckInputOf(detail);
      const draft = this.#state.draft;
      // A version without facts says 0: unknown, not an empty map.
      const known = stationCount > 0;
      const map: MapChoice = {
        ...current,
        ...(known ? { stationCount } : {}),
        deckInput,
      };
      this.#draft(
        {
          map,
          // The map's facts decide the cards again (01 §5.6).
          deck: withMapFacts(deckInputsOf(draft), deckInput),
          ...(known && !draft.sizeTouched
            ? { size: sizeForStations(stationCount) }
            : {}),
        },
        false,
      );
    } catch {
      // The size hint is optional.
    }
  }

  // -- the draft ---------------------------------------------------------------

  /** Changes the draft. A change after a failed create is a new request. */
  #draft(change: Partial<RoomDraft>, resetKey = true): void {
    if (resetKey) this.#key = undefined;
    this.#patch({
      draft: { ...this.#state.draft, ...change },
      ...(resetKey ? { failure: undefined } : {}),
    });
  }

  #choose(mapId: string): void {
    const all = [
      ...this.#state.extra,
      ...this.#state.mine.items,
      ...this.#state.gallery.items,
    ];
    const map = all.find((candidate) => candidate.id === mapId);
    const choice = map === undefined ? undefined : choiceOf(map);
    if (choice === undefined) return;
    const draft = this.#state.draft;
    this.#draft({
      map: choice,
      deck: withMapFacts(deckInputsOf(draft), undefined),
      confirmDeprecated: false,
      ...(draft.nameTouched
        ? {}
        : { name: choice.title.slice(0, ROOM_NAME_MAX) }),
      ...(draft.sizeTouched || choice.recommendedSize === null
        ? {}
        : { size: choice.recommendedSize as RoomSize }),
    });
    void this.#readStations(choice);
  }

  #day(
    id: string,
    change: (day: RoomDraft["days"][number]) => RoomDraft["days"][number],
  ): void {
    this.#draft({
      days: this.#state.draft.days.map((day) =>
        day.id === id ? change(day) : day
      ),
    });
  }

  // -- steps -------------------------------------------------------------------

  #next(): void {
    const name = STEP_IDS[this.#state.step]!;
    if (stepProblems(this.#state.draft, name).length > 0) {
      this.#patch({ attempted: true });
      return;
    }
    this.#patch({
      step: Math.min(this.#state.step + 1, STEP_IDS.length - 1),
      attempted: false,
    });
  }

  async #create(): Promise<void> {
    const state = this.#state;
    if (state.submitting || state.locked) return;
    const open = STEP_IDS.findIndex((id) =>
      stepProblems(state.draft, id).length > 0
    );
    if (open >= 0) {
      this.#patch({
        attempted: true,
        ...(state.wide ? {} : { step: open }),
      });
      return;
    }
    this.#key ??= uuidv7(systemLocalClock, systemRandom);
    this.#patch({ submitting: true, failure: undefined });
    try {
      const room = await this.#deps.api.rooms.create(
        z.encode(zRoomCreate, toRoomCreate(state.draft)),
        { context: { idempotencyKey: this.#key } },
      );
      if (this.#disposed) return;
      this.#deps.navigate(lobbyPath(room.id));
    } catch (error) {
      if (isApiProblem(error, "auth.entitlement_required")) {
        this.#patch({ submitting: false, locked: true });
        return;
      }
      this.#patch({ submitting: false, failure: failureOf(error) });
    }
  }

  // -- the view's callbacks ----------------------------------------------------

  readonly actions: RoomCreateActions = {
    onMapTab: (tab) => {
      this.#patch({ tab });
      if (!this.#mapsLoaded[tab]) void this.#loadMaps(tab);
    },
    onSelectMap: (id) => this.#choose(id),
    onName: (name) => this.#draft({ name, nameTouched: true }),
    onConfirmDeprecated: (confirmDeprecated) =>
      this.#draft({ confirmDeprecated }),
    onSize: (size) => this.#draft({ size, sizeTouched: true }),
    onUnits: (units: Units) => this.#draft({ units }),
    onRotations: (rotations) => this.#draft({ rotations }),
    onExpansion: (expansion) => {
      this.#touched.expansion = true;
      this.#draft({ expansion });
    },
    onAnnounceEndGame: (announceEndGame) => this.#draft({ announceEndGame }),
    onInAppDice: (inAppDice) => this.#draft({ inAppDice }),
    onRequireOfflinePack: (requireOfflinePack) =>
      this.#draft({ requireOfflinePack }),
    onRetentionDays: (retentionDays) => this.#draft({ retentionDays }),
    // The wall times stay as typed; they now mean the other zone's clock.
    onZone: (timeZone) => this.#draft({ timeZone }),
    onPlayNow: (playNow) => {
      const { days } = this.#state.draft;
      this.#draft({
        playNow,
        days: !playNow && days.length === 0 ? [{ id: this.#newId() }] : days,
      });
    },
    onAddDay: () => {
      const { days } = this.#state.draft;
      this.#draft({
        days: [...days, nextDay(this.#newId(), days[days.length - 1])],
      });
    },
    onRemoveDay: (id) =>
      this.#draft({
        days: this.#state.draft.days.filter((day) => day.id !== id),
      }),
    onDayDate: (id, date) =>
      this.#day(
        id,
        (day) => ({
          ...day,
          date,
          startChoice: undefined,
          endChoice: undefined,
        }),
      ),
    onDayTime: (id, field, value) =>
      this.#day(
        id,
        (day) =>
          field === "start"
            ? { ...day, start: value, startChoice: undefined }
            : { ...day, end: value, endChoice: undefined },
      ),
    onDayChoice: (id, field, which: Which) =>
      this.#day(
        id,
        (day) =>
          field === "start"
            ? { ...day, startChoice: which }
            : { ...day, endChoice: which },
      ),
    onHardOut: (enabled) =>
      this.#draft({ hardOut: { ...this.#state.draft.hardOut, enabled } }),
    onHardOutDate: (date) =>
      this.#draft({
        hardOut: { ...this.#state.draft.hardOut, date, choice: undefined },
      }),
    onHardOutTime: (time) =>
      this.#draft({
        hardOut: { ...this.#state.draft.hardOut, time, choice: undefined },
      }),
    onHardOutChoice: (choice) =>
      this.#draft({ hardOut: { ...this.#state.draft.hardOut, choice } }),
    onDeckOpen: () => this.#patch({ deckOpen: true, deckFilters: [] }),
    deck: {
      onCount: (id, count) =>
        this.#draft({
          deck: withCount(deckInputsOf(this.#state.draft), id, count),
        }),
      onPreset: (id) =>
        this.#draft({
          deck: withPreset(
            deckInputsOf(this.#state.draft),
            id as DeckPresetId,
          ),
        }),
      onFilter: (id) => {
        const active = this.#state.deckFilters;
        const next = active.includes(id as FilterId)
          ? active.filter((filter) => filter !== id)
          : [...active, id as FilterId];
        this.#patch({ deckFilters: next });
      },
      onFilterRemove: () =>
        this.#draft({
          deck: withShown(
            deckInputsOf(this.#state.draft),
            this.#state.deckFilters,
            false,
          ),
        }),
      onFilterRestore: () =>
        this.#draft({
          deck: withShown(
            deckInputsOf(this.#state.draft),
            this.#state.deckFilters,
            true,
          ),
        }),
      onReset: () => this.#draft({ deck: STANDARD_DECK }),
      onDone: () => this.#patch({ deckOpen: false, deckFilters: [] }),
    },
    onGoTo: (step) => {
      if (step >= 0 && step < this.#state.step) {
        this.#patch({ step, attempted: false });
      }
    },
    onBack: () => {
      if (this.#state.step > 0) {
        this.#patch({ step: this.#state.step - 1, attempted: false });
      }
    },
    onNext: () => this.#next(),
    onCreate: () => void this.#create(),
    onExit: () => this.#deps.navigate("/"),
    onUnlock: () => this.#deps.navigate(this.#unlockPath()),
  };

  /** The unlock flow, which returns here (with the map, if one was asked for). */
  #unlockPath(): string {
    const initial = this.#deps.initialMapId;
    const here = initial === undefined
      ? "/rooms/new"
      : `/rooms/new?mapId=${encodeURIComponent(initial)}`;
    return unlockPath("base", here);
  }

  #patch(change: Partial<RoomCreateState>): void {
    if (this.#disposed) return;
    this.#state = { ...this.#state, ...change };
    this.#model = buildModel(this.#state);
    for (const listener of this.#listeners) listener();
  }
}
