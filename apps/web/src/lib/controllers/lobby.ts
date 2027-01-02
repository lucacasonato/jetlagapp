// The lobby of one room (03 §4.3-4.5, L2): loads it, keeps it fresh, and does
// what the player asks (move, ready, shuffle, remove a team, invite, start). A controller:
// it holds the state and talks to the api (V2-17). The Svelte component that
// draws it subscribes to `state`. Plain TypeScript, so a test drives it with
// a fake api and fake timers.
//
// The lobby has no realtime stream yet, so it reads the room again every few
// seconds while the page is in front, and after every change of its own. That
// read is also how a member learns the host deleted the room: the api answers
// it with `room.deleted`.
// TODO(SRV-06b): subscribe to room changes instead of polling.
import type { Api } from "@jetlag/client";
import { problemCode } from "./problem-text.ts";
import { type BrowserFacts, reportOf, sameReport } from "./readiness-report.ts";
import { type ReadinessReport, type RoomView, teamColor } from "./rooms.ts";

type Rooms = Api["rooms"];

/** The calls the lobby makes. A test passes a fake. */
export interface LobbyApi {
  get: Rooms["get"];
  readiness: Rooms["readiness"];
  start: Rooms["start"];
  teams: {
    create: Rooms["teams"]["create"];
    delete: Rooms["teams"]["delete"];
    shuffle: Rooms["teams"]["shuffle"];
  };
  members: {
    update: Rooms["members"]["update"];
    remove: Rooms["members"]["remove"];
  };
  invites: { create: Rooms["invites"]["create"] };
}

export type InviteState =
  | { readonly kind: "idle" }
  | { readonly kind: "working" }
  | {
    readonly kind: "ready";
    readonly url: string;
    readonly code: string;
    readonly expiresAt: Temporal.Instant;
  }
  | { readonly kind: "failed"; readonly error: unknown };

/**
 * Why the player is no longer in the lobby: `hostDeleted` (someone else
 * deleted it), `deleted` (this player did), `left`.
 */
export type LobbyExit = "hostDeleted" | "deleted" | "left";

export interface LobbyState {
  /**
   * `loading` until the room is there. `lobby` while teams form. `started`
   * when the host started the game while this page was open: the start
   * sequence shows. `failed` when the room cannot be read at all. `exited`
   * when the room is gone for this player: see `exit`.
   */
  readonly phase: "loading" | "lobby" | "started" | "failed" | "exited";
  readonly exit: LobbyExit | undefined;
  readonly room: RoomView | undefined;
  /** The error that made the phase `failed`. */
  readonly error: unknown;
  /** The last change that did not go through. Cleared by the next one. */
  readonly actionError: unknown;
  /** Names of the changes in flight, such as `ready` or `move:usr_1`. */
  readonly busy: ReadonlySet<string>;
  readonly invite: InviteState;
}

export interface Timers {
  setTimeout(run: () => void, ms: number): unknown;
  clearTimeout(id: unknown): void;
}

/** Where an invite is kept, so a reload does not need a new one. */
export interface InviteStore {
  load(roomId: string): StoredInvite | undefined;
  save(roomId: string, invite: StoredInvite): void;
}

export interface StoredInvite {
  url: string;
  code: string;
  expiresAt: string;
}

export interface LobbyOptions {
  roomId: string;
  api: LobbyApi;
  /** What this device reports about itself, for the room's readiness rows. */
  facts: () => Promise<BrowserFacts>;
  /** The name of the nth new team, from the catalog. */
  teamName: (number: number) => string;
  invites?: InviteStore | undefined;
  now?: (() => Temporal.Instant) | undefined;
  timers?: Timers | undefined;
  /** Time between two reads of the room. */
  pollEvery?: Temporal.Duration | undefined;
}

export const POLL_EVERY = Temporal.Duration.from({ seconds: 3 });

const systemTimers: Timers = {
  setTimeout: (run, ms) => setTimeout(run, ms),
  clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
};

export class LobbyModel {
  readonly #o: LobbyOptions;
  readonly #listeners = new Set<(state: LobbyState) => void>();
  readonly #timers: Timers;
  #state: LobbyState = {
    phase: "loading",
    room: undefined,
    exit: undefined,
    error: undefined,
    actionError: undefined,
    busy: new Set(),
    invite: { kind: "idle" },
  };
  #timer: unknown;
  #running = false;
  /** Counts changes that went to the server, so an older read is dropped. */
  #epoch = 0;
  #reading = false;

  constructor(options: LobbyOptions) {
    this.#o = options;
    this.#timers = options.timers ?? systemTimers;
  }

  get state(): LobbyState {
    return this.#state;
  }

  /** Calls `listener` after every change of the state. Returns the stop. */
  subscribe(listener: (state: LobbyState) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Reads the room, then keeps reading it until `stop`. */
  async start(): Promise<void> {
    this.#running = true;
    await this.refresh();
    this.#schedule();
  }

  stop(): void {
    this.#running = false;
    if (this.#timer !== undefined) this.#timers.clearTimeout(this.#timer);
    this.#timer = undefined;
  }

  #set(patch: Partial<LobbyState>): void {
    this.#state = { ...this.#state, ...patch };
    for (const listener of this.#listeners) listener(this.#state);
  }

  #schedule(): void {
    if (!this.#running) return;
    if (this.#state.phase === "started" || this.#state.phase === "exited") {
      return;
    }
    const ms = (this.#o.pollEvery ?? POLL_EVERY).total({
      unit: "milliseconds",
    });
    this.#timer = this.#timers.setTimeout(() => {
      void this.refresh().then(() => this.#schedule());
    }, ms);
  }

  /** Reads the room now. A failure keeps what is on screen. */
  async refresh(): Promise<void> {
    if (this.#reading) return;
    this.#reading = true;
    const epoch = this.#epoch;
    try {
      const room = await this.#o.api.get({ roomId: this.#o.roomId });
      // A change went out while this read was on its way: its answer is newer.
      if (epoch !== this.#epoch) return;
      this.#take(room);
      await this.#report(room);
    } catch (error) {
      if (problemCode(error) === "room.deleted") {
        this.#exit("hostDeleted");
      } else if (this.#state.room === undefined) {
        this.#set({ phase: "failed", error });
      }
    } finally {
      this.#reading = false;
    }
  }

  /** The room is gone for this player. The polling stops. */
  #exit(exit: LobbyExit): void {
    if (this.#state.phase === "exited") return;
    this.stop();
    this.#set({ phase: "exited", exit });
  }

  #take(room: RoomView): void {
    if (this.#state.phase === "exited") return;
    this.#set({
      room,
      error: undefined,
      phase: room.status === "lobby" ? "lobby" : "started",
    });
  }

  /** Tells the room what this device is, once and when it changes. */
  async #report(room: RoomView): Promise<void> {
    if (room.status !== "lobby") return;
    const me = room.members.find((m) => m.userId === room.viewer.userId);
    if (me === undefined) return;
    const report = reportOf(await this.#o.facts(), room.settings.mapVersionId);
    if (me.report !== null && sameReport(me.report, report)) return;
    await this.#send(report, me.ready, "report");
  }

  async #send(
    report: ReadinessReport,
    ready: boolean,
    name: string,
  ): Promise<void> {
    await this.#change(name, async () => {
      const room = await this.#o.api.readiness({
        roomId: this.#o.roomId,
        ready,
        report,
      });
      this.#take(room);
    });
  }

  /**
   * Runs one change. While it runs its name is in `busy`; a failure is kept in
   * `actionError` and the room stays as it was.
   */
  async #change(name: string, run: () => Promise<void>): Promise<boolean> {
    this.#epoch++;
    this.#set({
      busy: new Set([...this.#state.busy, name]),
      actionError: undefined,
    });
    try {
      await run();
      return true;
    } catch (error) {
      this.#set({ actionError: error });
      // The game started while this change was on its way: show that.
      if (roomMovedOn(error)) queueMicrotask(() => void this.refresh());
      return false;
    } finally {
      this.#epoch++;
      const busy = new Set(this.#state.busy);
      busy.delete(name);
      this.#set({ busy });
    }
  }

  // -- What the player does ---------------------------------------------------

  dismissError(): void {
    this.#set({ actionError: undefined });
  }

  /** "I'm ready", or taking it back. */
  async setReady(ready: boolean): Promise<void> {
    const room = this.#state.room;
    if (room === undefined) return;
    const report = reportOf(await this.#o.facts(), room.settings.mapVersionId);
    await this.#send(report, ready, "ready");
  }

  /** `teamId: null` takes the player out of their team. */
  async move(userId: string, teamId: string | null): Promise<void> {
    await this.#change(`move:${userId}`, async () => {
      const room = await this.#o.api.members.update({
        roomId: this.#o.roomId,
        userId,
        teamId,
      });
      this.#take(room);
    });
  }

  async addTeam(): Promise<void> {
    const room = this.#state.room;
    if (room === undefined) return;
    const index = room.teams.length;
    // After a removal the count can name a team that is still there.
    const names = new Set(room.teams.map((team) => team.name));
    let number = index + 1;
    while (names.has(this.#o.teamName(number))) number++;
    await this.#change("team", async () => {
      await this.#o.api.teams.create({
        roomId: this.#o.roomId,
        name: this.#o.teamName(number),
        color: teamColor(index),
      });
      this.#take(await this.#o.api.get({ roomId: this.#o.roomId }));
    });
  }

  /**
   * The host removes a team; its players become unassigned. The board shows
   * it gone at once. If the server refuses, the team and its players come
   * back and the error shows. A team that is already gone counts as removed.
   */
  async removeTeam(teamId: string): Promise<void> {
    const before = this.#state.room;
    const team = before?.teams.find((t) => t.id === teamId);
    if (before === undefined || team === undefined) return;
    const members = new Set(
      before.members.filter((m) => m.teamId === teamId).map((m) => m.userId),
    );
    this.#set({ room: withoutTeam(before, teamId) });
    let removed = false;
    const done = await this.#change(`removeTeam:${teamId}`, async () => {
      try {
        await this.#o.api.teams.delete({ roomId: this.#o.roomId, teamId });
      } catch (error) {
        if (problemCode(error) !== "room.team_not_found") throw error;
      }
      removed = true;
      try {
        this.#take(await this.#o.api.get({ roomId: this.#o.roomId }));
      } catch {
        // The team is gone; the next read brings the rest.
      }
    });
    if (done || removed) return;
    const room = this.#state.room;
    if (room === undefined) return;
    this.#set({ room: withTeam(room, team, members) });
  }

  async shuffle(): Promise<void> {
    await this.#change("shuffle", async () => {
      this.#take(await this.#o.api.teams.shuffle({ roomId: this.#o.roomId }));
    });
  }

  /** The host starts the game. The room then reads as started. */
  async startGame(): Promise<void> {
    await this.#change("start", async () => {
      await this.#o.api.start({
        roomId: this.#o.roomId,
        confirmed: true,
        without: [],
      });
      this.#take(await this.#o.api.get({ roomId: this.#o.roomId }));
    });
  }

  /** A player who is not the host leaves the room. */
  async leaveRoom(): Promise<void> {
    const room = this.#state.room;
    if (room === undefined) return;
    await this.#change("leave", async () => {
      await this.#o.api.members.remove({
        roomId: this.#o.roomId,
        userId: room.viewer.userId,
      });
      this.#exit("left");
    });
  }

  // -- Invites ----------------------------------------------------------------

  /**
   * The invite to show. The api shows a link and a code once, so the one made
   * for this tab is kept in the tab's session and used until it expires.
   */
  async openInvite(): Promise<void> {
    if (this.#state.invite.kind === "ready") return;
    const kept = this.#o.invites?.load(this.#o.roomId);
    const now = (this.#o.now ?? Temporal.Now.instant)();
    if (
      kept !== undefined &&
      Temporal.Instant.compare(Temporal.Instant.from(kept.expiresAt), now) > 0
    ) {
      this.#set({
        invite: {
          kind: "ready",
          url: kept.url,
          code: kept.code,
          expiresAt: Temporal.Instant.from(kept.expiresAt),
        },
      });
      return;
    }
    await this.#makeInvite(false);
  }

  /** The host replaces every invite of the room. */
  async resetInvite(): Promise<void> {
    await this.#makeInvite(true);
  }

  async #makeInvite(reset: boolean): Promise<void> {
    this.#set({ invite: { kind: "working" } });
    try {
      const made = await this.#o.api.invites.create({
        roomId: this.#o.roomId,
        reset,
      });
      this.#o.invites?.save(this.#o.roomId, {
        url: made.link,
        code: made.code,
        expiresAt: made.expiresAt,
      });
      this.#set({
        invite: {
          kind: "ready",
          url: made.link,
          code: made.code,
          expiresAt: Temporal.Instant.from(made.expiresAt),
        },
      });
    } catch (error) {
      this.#set({ invite: { kind: "failed", error } });
    }
  }
}

type RoomTeam = RoomView["teams"][number];

/** The room without the team, its players unassigned. */
export function withoutTeam(room: RoomView, teamId: string): RoomView {
  return {
    ...room,
    teams: room.teams.filter((t) => t.id !== teamId),
    members: room.members.map((m) =>
      m.teamId === teamId ? { ...m, teamId: null } : m
    ),
  };
}

/**
 * The team put back, with those of its players who are still unassigned. A
 * player moved somewhere else meanwhile stays there.
 */
export function withTeam(
  room: RoomView,
  team: RoomTeam,
  members: ReadonlySet<string>,
): RoomView {
  if (room.teams.some((t) => t.id === team.id)) return room;
  return {
    ...room,
    teams: [...room.teams, team],
    members: room.members.map((m) =>
      members.has(m.userId) && m.teamId === null ? { ...m, teamId: team.id } : m
    ),
  };
}

/**
 * Whether a failed change means the room has moved on (started, or deleted by
 * the host). The read that follows says which.
 */
export function roomMovedOn(error: unknown): boolean {
  const code = problemCode(error);
  return code === "room.already_started";
}
