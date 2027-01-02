// The settings of one room (03 §4.4): reads the room and, for the host,
// deletes it. A controller: it holds the state and talks to the api. The
// screen that draws it subscribes to `state`. Plain TypeScript, so a test
// drives it with a fake api.
import type { Api } from "@jetlag/client";
import type { LobbyExit } from "./lobby.ts";
import { problemCode } from "./problem-text.ts";
import type { RoomView } from "./rooms.ts";

type Rooms = Api["rooms"];

export interface RoomSettingsApi {
  get: Rooms["get"];
  delete: Rooms["delete"];
}

export interface RoomSettingsState {
  /** `exited` when the room is gone: see `exit`. */
  readonly phase: "loading" | "ready" | "failed" | "exited";
  readonly room: RoomView | undefined;
  readonly exit: LobbyExit | undefined;
  /** The error that made the phase `failed`, or the last delete that failed. */
  readonly error: unknown;
  readonly deleting: boolean;
}

export class RoomSettingsModel {
  readonly #roomId: string;
  readonly #api: RoomSettingsApi;
  readonly #listeners = new Set<(state: RoomSettingsState) => void>();
  #state: RoomSettingsState = {
    phase: "loading",
    room: undefined,
    exit: undefined,
    error: undefined,
    deleting: false,
  };

  constructor(roomId: string, api: RoomSettingsApi) {
    this.#roomId = roomId;
    this.#api = api;
  }

  get state(): RoomSettingsState {
    return this.#state;
  }

  subscribe(listener: (state: RoomSettingsState) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #set(patch: Partial<RoomSettingsState>): void {
    this.#state = { ...this.#state, ...patch };
    for (const listener of this.#listeners) listener(this.#state);
  }

  async load(): Promise<void> {
    try {
      const room = await this.#api.get({ roomId: this.#roomId });
      this.#set({ phase: "ready", room, error: undefined });
    } catch (error) {
      if (problemCode(error) === "room.deleted") {
        this.#set({ phase: "exited", exit: "hostDeleted" });
      } else {
        this.#set({ phase: "failed", error });
      }
    }
  }

  dismissError(): void {
    if (this.#state.phase === "ready") this.#set({ error: undefined });
  }

  /** The host deletes the room. A failure keeps the page and shows the error. */
  async deleteRoom(): Promise<void> {
    if (this.#state.deleting || this.#state.phase !== "ready") return;
    this.#set({ deleting: true, error: undefined });
    try {
      await this.#api.delete({ roomId: this.#roomId });
      this.#set({ phase: "exited", exit: "deleted", deleting: false });
    } catch (error) {
      this.#set({ deleting: false, error });
    }
  }
}
