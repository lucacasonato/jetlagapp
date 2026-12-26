import { expect, test } from "vitest";
import { ApiProblemError } from "@jetlag/client";
import { type LobbyApi, LobbyModel, type Timers } from "./lobby.ts";
import { problemText } from "./problem-text.ts";
import type { RoomView } from "./rooms.ts";
import { COUNT_FROM, StartSequence } from "./start-sequence.ts";

/** Timers that run when the test says so. */
class FakeTimers implements Timers {
  readonly pending = new Map<number, () => void>();
  #next = 1;
  setTimeout(run: () => void): unknown {
    const id = this.#next++;
    this.pending.set(id, run);
    return id;
  }
  clearTimeout(id: unknown): void {
    this.pending.delete(id as number);
  }
  /** Runs every timer that is waiting now. */
  fire(): void {
    const due = [...this.pending.entries()];
    this.pending.clear();
    for (const [, run] of due) run();
  }
}

const base = {
  id: "rom_1",
  status: "lobby",
  ownerUserId: "ada",
  createdAt: "2026-12-24T10:00:00Z",
  settings: {
    name: "Monaco",
    mapVersionId: "mpv_1",
    size: "S",
    units: "metric",
    timeZone: "Europe/Monaco",
  },
  map: null,
  teams: [{ id: "tem_a", name: "Reds", color: "team-1", orderHint: 0 }],
  members: [{
    userId: "ada",
    membershipId: "mbr_ada",
    displayName: "Ada",
    avatarMediaId: null,
    role: "owner",
    teamId: null,
    joinedAt: "2026-12-24T10:00:00Z",
    ready: false,
    trackerOverride: false,
    report: null,
  }],
  maxPlayers: 12,
  viewer: { userId: "ada", membershipId: "mbr_ada", role: "owner" },
  readiness: null,
  game: null,
} as unknown as RoomView;

function setup(over: Partial<LobbyApi> = {}) {
  const timers = new FakeTimers();
  const calls: string[] = [];
  let room = base;
  const api = {
    get: () => {
      calls.push("get");
      return Promise.resolve(room);
    },
    readiness: (input: { ready: boolean }) => {
      calls.push(`readiness:${input.ready}`);
      room = {
        ...room,
        members: room.members.map((m) => ({
          ...m,
          ready: input.ready,
          report: {
            client: "web",
            notifications: "undetermined",
            location: "undetermined",
            appVersionSupported: true,
            offlinePack: "none",
            offlinePackMapVersionId: null,
            bundleMapVersionId: "mpv_1",
          },
        })),
      } as RoomView;
      return Promise.resolve(room);
    },
    members: {
      update: (input: { userId: string; teamId: string | null }) => {
        calls.push(`move:${input.userId}:${input.teamId}`);
        return Promise.resolve(room);
      },
    },
    teams: {
      create: (input: { name: string; color: string }) => {
        calls.push(`team:${input.name}:${input.color}`);
        return Promise.resolve({});
      },
      shuffle: () => Promise.resolve(room),
    },
    start: () => {
      calls.push("start");
      room = { ...room, status: "started" } as RoomView;
      return Promise.resolve({});
    },
    invites: {
      create: (input: { reset: boolean }) => {
        calls.push(`invite:${input.reset}`);
        return Promise.resolve({
          link: "https://app/join/tok",
          code: "K7P-2QM",
          expiresAt: "2027-01-24T10:00:00Z",
        });
      },
    },
    ...over,
  } as unknown as LobbyApi;
  const kept = new Map<
    string,
    { url: string; code: string; expiresAt: string }
  >();
  const model = new LobbyModel({
    roomId: "rom_1",
    api,
    facts: () => Promise.resolve({}),
    teamName: (n) => `Team ${n}`,
    invites: {
      load: (id) => kept.get(id),
      save: (id, invite) => void kept.set(id, invite),
    },
    now: () => Temporal.Instant.from("2026-12-24T10:00:00Z"),
    timers,
  });
  return {
    model,
    timers,
    calls,
    kept,
    setRoom: (next: RoomView) => (room = next),
  };
}

test("it reads the room, reports this device once, and keeps reading", async () => {
  const { model, timers, calls } = setup();
  await model.start();
  expect(model.state.phase).toBe("lobby");
  // The room had no report from this device, so one went out.
  expect(calls).toEqual(["get", "readiness:false"]);
  expect(model.state.room?.members[0]?.report?.client).toBe("web");
  // The next read finds the report unchanged and says nothing more.
  timers.fire();
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve));
  expect(calls).toEqual(["get", "readiness:false", "get"]);
  model.stop();
  expect(timers.pending.size).toBe(0);
});

test("a change names itself while it runs and keeps its error when it fails", async () => {
  const { model } = setup({
    members: {
      update: () =>
        Promise.reject(
          new ApiProblemError({
            type: "about:blank",
            status: 403,
            code: "auth.forbidden",
            params: {},
            requestId: "r",
          }),
        ),
    },
  } as never);
  await model.start();
  const seen: string[] = [];
  model.subscribe((state) => seen.push([...state.busy].join(",")));
  await model.move("bo", "tem_a");
  expect(seen).toContain("move:bo");
  expect(model.state.busy.size).toBe(0);
  expect(model.state.actionError).toBeInstanceOf(ApiProblemError);
  model.dismissError();
  expect(model.state.actionError).toBeUndefined();
});

test("adding a team uses the next name and colour", async () => {
  const { model, calls } = setup();
  await model.start();
  await model.addTeam();
  expect(calls).toContain("team:Team 2:team-2");
});

test("starting reads the room as started and stops reading", async () => {
  const { model, timers, calls } = setup();
  await model.start();
  await model.startGame();
  expect(calls).toContain("start");
  expect(model.state.phase).toBe("started");
  timers.pending.clear();
  model.stop();
});

test("an invite is made once and kept for the tab", async () => {
  const { model, calls, kept } = setup();
  await model.openInvite();
  expect(model.state.invite).toMatchObject({ kind: "ready", code: "K7P-2QM" });
  expect(kept.get("rom_1")?.url).toBe("https://app/join/tok");
  // Another model for the same room, as after a reload.
  const again = setup();
  again.kept.set("rom_1", kept.get("rom_1")!);
  const reloaded = new LobbyModel({
    roomId: "rom_1",
    api: {} as LobbyApi,
    facts: () => Promise.resolve({}),
    teamName: String,
    invites: { load: (id) => again.kept.get(id), save: () => {} },
    now: () => Temporal.Instant.from("2026-12-24T10:00:00Z"),
  });
  await reloaded.openInvite();
  expect(reloaded.state.invite.kind).toBe("ready");
  expect(calls.filter((c) => c.startsWith("invite"))).toEqual(["invite:false"]);
  // The host can replace it.
  await model.resetInvite();
  expect(calls.filter((c) => c.startsWith("invite"))).toEqual([
    "invite:false",
    "invite:true",
  ]);
});

test("an expired kept invite is replaced", async () => {
  const { model, calls, kept } = setup();
  kept.set("rom_1", { url: "u", code: "c", expiresAt: "2026-12-01T00:00:00Z" });
  await model.openInvite();
  expect(calls).toContain("invite:false");
});

test("a room that cannot be read says so, and a retry can recover", async () => {
  let fail = true;
  const { model } = setup({
    get: () => fail ? Promise.reject(new Error("down")) : Promise.resolve(base),
  } as never);
  await model.start();
  expect(model.state.phase).toBe("failed");
  fail = false;
  await model.refresh();
  expect(model.state.phase).toBe("lobby");
  model.stop();
});

test("the start sequence counts down and then reveals", () => {
  const timers = new FakeTimers();
  const seen: string[] = [];
  const sequence = new StartSequence(
    timers,
    (s) => seen.push(`${s.phase}:${s.count}`),
  );
  sequence.begin();
  for (let i = 0; i < COUNT_FROM; i++) timers.fire();
  expect(seen).toEqual([
    "countdown:3",
    "countdown:2",
    "countdown:1",
    "reveal:0",
  ]);
  expect(timers.pending.size).toBe(0);
});

test("problems become catalog keys, and unknown ones a general message", () => {
  const known = new ApiProblemError({
    type: "about:blank",
    status: 404,
    code: "invite.invalid",
    params: {},
    requestId: "r",
  });
  expect(problemText(known)).toEqual({ key: "error.invite.invalid" });
  expect(problemText(new Error("x"))).toEqual({ key: "lobby.error.generic" });
});
