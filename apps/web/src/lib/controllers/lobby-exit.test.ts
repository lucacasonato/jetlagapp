// Deleting a room and leaving one, as the lobby controller sees them.
import { expect, test } from "vitest";
import { ApiProblemError } from "@jetlag/client";
import { landingAfterFailedJoin, landingOfError } from "./join.ts";
import { type LobbyApi, LobbyModel, type Timers } from "./lobby.ts";
import { lobbyExitNotice, postNotice, takeNotice } from "./notices.ts";
import { problemText } from "./problem-text.ts";
import { type RoomSettingsApi, RoomSettingsModel } from "./room-settings.ts";
import type { RoomView } from "./rooms.ts";
import { userText } from "./user-text.ts";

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
  fire(): void {
    const due = [...this.pending.values()];
    this.pending.clear();
    for (const run of due) run();
  }
}

const me = {
  userId: "ada",
  membershipId: "mbr_ada",
  displayName: "Ada",
  avatarMediaId: null,
  role: "owner",
  teamId: null,
  joinedAt: "2026-12-24T10:00:00Z",
  ready: false,
  trackerOverride: false,
  // A report this device already sent, so a read says nothing more.
  report: {
    client: "web",
    notifications: "undetermined",
    location: "undetermined",
    appVersionSupported: true,
    offlinePack: "none",
    offlinePackMapVersionId: null,
    bundleMapVersionId: "mpv_1",
  },
};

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
  teams: [],
  members: [me],
  maxPlayers: 12,
  viewer: { userId: "ada", membershipId: "mbr_ada", role: "owner" },
  readiness: null,
  game: null,
} as unknown as RoomView;

function problem(code: ApiProblemError["code"], status = 409): ApiProblemError {
  return new ApiProblemError({
    type: "about:blank",
    status,
    code,
    params: {},
    requestId: "r",
  });
}

function setup(over: Record<string, unknown> = {}) {
  const timers = new FakeTimers();
  const calls: string[] = [];
  const api = {
    get: () => Promise.resolve(base),
    readiness: () => Promise.resolve(base),
    members: {
      update: () => Promise.resolve(base),
      remove: (input: { roomId: string; userId: string }) => {
        calls.push(`leave:${input.roomId}:${input.userId}`);
        return Promise.resolve(input);
      },
    },
    ...over,
  } as unknown as LobbyApi;
  const model = new LobbyModel({
    roomId: "rom_1",
    api,
    facts: () => Promise.resolve({}),
    teamName: (n) => `Team ${n}`,
    timers,
  });
  return { model, timers, calls };
}

const settle = () => new Promise((resolve) => setTimeout(resolve));

test("the host deletes from the settings: the page exits with the room's name kept", async () => {
  const calls: string[] = [];
  const model = new RoomSettingsModel("rom_1", {
    get: () => Promise.resolve(base),
    delete: (input: { roomId: string }) => {
      calls.push(`delete:${input.roomId}`);
      return Promise.resolve({ roomId: input.roomId });
    },
  } as unknown as RoomSettingsApi);
  await model.load();
  expect(model.state.phase).toBe("ready");
  await model.deleteRoom();
  expect(calls).toEqual(["delete:rom_1"]);
  expect(model.state.phase).toBe("exited");
  expect(model.state.exit).toBe("deleted");
  expect(model.state.room?.settings.name).toBe("Monaco");
  expect(model.state.deleting).toBe(false);
});

test("a refused delete keeps the settings and shows the error", async () => {
  const model = new RoomSettingsModel("rom_1", {
    get: () => Promise.resolve(base),
    delete: () => Promise.reject(problem("room.already_started")),
  } as unknown as RoomSettingsApi);
  await model.load();
  await model.deleteRoom();
  expect(model.state.phase).toBe("ready");
  expect(model.state.exit).toBeUndefined();
  expect(problemText(model.state.error)).toEqual({
    key: "error.room.already_started",
  });
  model.dismissError();
  expect(model.state.error).toBeUndefined();
});

test("settings of a deleted room exit instead of failing", async () => {
  const model = new RoomSettingsModel("rom_1", {
    get: () => Promise.reject(problem("room.deleted", 410)),
    delete: () => Promise.reject(problem("room.deleted", 410)),
  } as unknown as RoomSettingsApi);
  await model.load();
  expect(model.state.phase).toBe("exited");
  expect(model.state.exit).toBe("hostDeleted");
});

test("a member learns on the next read that the host deleted the room", async () => {
  let deleted = false;
  const { model, timers } = setup({
    get: () =>
      deleted
        ? Promise.reject(problem("room.deleted", 410))
        : Promise.resolve(base),
  });
  await model.start();
  expect(model.state.phase).toBe("lobby");
  deleted = true;
  timers.fire();
  await settle();
  expect(model.state.phase).toBe("exited");
  expect(model.state.exit).toBe("hostDeleted");
  // The name for the notice is still there, and the reads have stopped.
  expect(model.state.room?.settings.name).toBe("Monaco");
  expect(timers.pending.size).toBe(0);
});

test("opening a room that is already deleted is an exit, not an error", async () => {
  const { model } = setup({
    get: () => Promise.reject(problem("room.deleted", 410)),
  });
  await model.start();
  expect(model.state.phase).toBe("exited");
  expect(model.state.exit).toBe("hostDeleted");
});

test("a change that runs into the deletion reads the room again and exits", async () => {
  let deleted = false;
  const { model } = setup({
    get: () =>
      deleted
        ? Promise.reject(problem("room.deleted", 410))
        : Promise.resolve(base),
    readiness: () => Promise.reject(problem("room.already_started")),
  });
  await model.start();
  deleted = true;
  await model.setReady(true);
  await settle();
  expect(model.state.exit).toBe("hostDeleted");
});

test("a member leaves with their own id", async () => {
  const { model, timers, calls } = setup();
  await model.start();
  await model.leaveRoom();
  expect(calls).toEqual(["leave:rom_1:ada"]);
  expect(model.state.phase).toBe("exited");
  expect(model.state.exit).toBe("left");
  expect(timers.pending.size).toBe(0);
});

test("a failed leave keeps the lobby", async () => {
  const { model } = setup({
    members: {
      update: () => Promise.resolve(base),
      remove: () => Promise.reject(problem("room.already_started")),
    },
  });
  await model.start();
  await model.leaveRoom();
  expect(model.state.exit).toBeUndefined();
  expect(model.state.actionError).toBeDefined();
});

test("a link or code of a deleted room lands on the deleted page", () => {
  expect(landingOfError(problem("room.deleted", 410))).toEqual({
    kind: "deleted",
  });
  const ready = {
    kind: "ready",
    name: userText("Monaco"),
    host: userText("Ada"),
    count: 1,
    max: 12,
    size: "small",
    joining: true,
  } as const;
  expect(landingAfterFailedJoin(ready, problem("room.deleted", 410))).toEqual({
    kind: "deleted",
  });
  // A join by code shows the words of the problem.
  expect(problemText(problem("room.deleted", 410))).toEqual({
    key: "error.room.deleted",
  });
});

test("the games tab gets one note, once, naming the room", () => {
  expect(takeNotice()).toBeUndefined();
  postNotice(lobbyExitNotice("hostDeleted", "Monaco"));
  postNotice(lobbyExitNotice("left", "Monaco"));
  const notice = takeNotice();
  expect(notice?.key).toBe("games.home.notice.left");
  expect(takeNotice()).toBeUndefined();
  expect(lobbyExitNotice("deleted", "Monaco").key).toBe(
    "games.home.notice.deleted",
  );
});
