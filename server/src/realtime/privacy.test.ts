// A seeker socket never receives a hider-only payload (05 §11.3, D6). Every
// event type gets a payload with sentinels in whatever only the hider team may
// know. The events go through the real actor and projection, and every byte
// that seekers and spectators get is searched: live frames, resume replays,
// HTTP catch-up pages and the HTTP response bodies.
import { assert, assertEquals } from "@std/assert";
import { type GameEvent, gameVisibility, NO_REVEALS } from "@jetlag/rules";
import { type FakeSocket, GAME, type Harness, harness } from "./testing.ts";
import { RUN, SAMPLES, SENTINELS } from "./sentinels.ts";
import { domainEvent } from "../push/testing.ts";

const TYPES = Object.keys(SAMPLES) as GameEvent["type"][];
// `GameEnded` reveals everything (D6), so it is not part of "before the reveal".
const BEFORE_END = TYPES.filter((type) => type !== "GameEnded");

const sub = (from?: { stream: string; seq: number }[]) => ({
  t: "sub",
  id: 2,
  game: GAME,
  ...(from === undefined ? {} : { from }),
});

function assertClean(label: string, text: string): void {
  for (const secret of SENTINELS) {
    assert(!text.includes(secret), `${secret} reached ${label}: ${text}`);
  }
}

async function playGame(h: Harness): Promise<void> {
  for (const type of BEFORE_END) {
    // `MemberLeft` must not remove a socket under test.
    const payload = type === "MemberLeft"
      ? { membershipId: "nobody" }
      : SAMPLES[type];
    await h.emit(type, payload, RUN);
  }
}

async function live(h: Harness, name: string): Promise<FakeSocket> {
  const socket = await h.connect(name);
  await socket.say(sub());
  return socket;
}

Deno.test("no hider secret reaches a seeker or spectator socket, live or on resume", async () => {
  const h = await harness();
  const sockets = {
    cy: await live(h, "cy"),
    di: await live(h, "di"),
    eve: await live(h, "eve"),
    ada: await live(h, "ada"),
  };
  await playGame(h);

  // Reconnecting clients that resume from nothing see the same.
  const resumed: Record<string, FakeSocket> = {};
  for (
    const [name, stream] of [
      ["cy", "seeker_side"],
      ["di", "seeker_side"],
      ["eve", "spectator"],
      ["ada", "hider_team"],
    ] as const
  ) {
    const socket = await h.connect(name);
    await socket.say(sub([{ stream, seq: 0 }]));
    resumed[name] = socket;
  }

  for (const name of ["cy", "di", "eve"] as const) {
    assertClean(`${name}'s live socket`, sockets[name].raw.join("\n"));
    assertClean(`${name}'s resumed socket`, resumed[name]!.raw.join("\n"));
  }

  // The control: the hider team does get the secrets, so the search works.
  const hider = sockets.ada.raw.join("\n");
  for (const secret of SENTINELS) assert(hider.includes(secret), secret);
  assertEquals(resumed.ada!.raw.join("\n").includes("Hauptbahnhof"), true);
  await h.stop();
});

Deno.test("the seeker stream is dense and holds exactly what the projection gives seekers", async () => {
  const h = await harness();
  const cy = await live(h, "cy");
  await playGame(h);

  const expected = BEFORE_END.filter((type) =>
    gameVisibility.project(
      domainEvent<GameEvent>(type, SAMPLES[type] as never, { runId: RUN }),
      { class: "seeker_side" },
      NO_REVEALS,
    ) !== null
  );
  assert(expected.length > 0 && expected.length < BEFORE_END.length);

  const frames = cy.frames.filter((f) => f.t === "ev");
  // One frame per visible event: nothing for hider-only events, so the number
  // and timing of frames says nothing about hider activity.
  assertEquals(frames.map((f) => f.type), expected);
  assertEquals(frames.map((f) => f.seq), expected.map((_, i) => i + 1));
  // Seekers never get a full view of anything the hider team alone holds.
  for (const frame of frames) {
    const rule = gameVisibility.rules[frame.type as GameEvent["type"]];
    if (rule.visibility === "hider_team" || rule.visibility === "server_only") {
      assert(frame.view !== "full", frame.type);
      assertEquals(frame.actor, undefined, frame.type);
    }
  }
  await h.stop();
});

Deno.test("no hider secret is in an HTTP catch-up page or response body for seekers", async () => {
  const h = await harness();
  await playGame(h);
  const app = h.app();

  const get = async (name: string, stream: string) => {
    const response = await app.handler(
      new Request(
        `http://localhost/v1/games/${GAME}/streams/${
          encodeURIComponent(stream)
        }?from=${h.streams.floor(GAME, stream)}&limit=1000`,
        { headers: { authorization: `Bearer tok-${name}` } },
      ),
    );
    return { status: response.status, body: await response.text() };
  };

  for (
    const [name, stream] of [
      ["cy", "seeker_side"],
      ["di", "seeker_side"],
      ["eve", "spectator"],
    ] as const
  ) {
    const { status, body } = await get(name, stream);
    assertEquals(status, 200, name);
    assertClean(`${name}'s HTTP page`, body);
    assert(JSON.parse(body).items.length > 0);
  }
  const hider = await get("ada", "hider_team");
  assertEquals(hider.status, 200);
  assert(hider.body.includes("Hauptbahnhof"));

  // The other side's stream is a 403 whatever the caller asks for.
  for (
    const [name, stream] of [
      ["cy", "hider_team"],
      ["eve", "hider_team"],
      ["ada", "seeker_side"],
      ["cy", "user_private:ada"],
    ] as const
  ) {
    const refused = await get(name, stream);
    assertEquals(refused.status, 403, `${name} ${stream}`);
    assertClean(`${name}'s refusal`, refused.body);
  }
  await h.stop();
});

Deno.test("after a role change the old side's secrets stay out of the new seeker stream", async () => {
  const h = await harness();
  const ada = await live(h, "ada"); // hides now
  await playGame(h);
  ada.take();
  // Team B hides next. Ada's team now seeks.
  await h.emit("HiderTeamAssigned", { teamId: "team_b" });
  const frames = ada.take();
  assert(frames.some((f) => f.t === "rebind"));
  // The new seeker stream is the projection for seekers, so no sentinel.
  assertClean("ada after the switch", JSON.stringify(frames));
  await h.stop();
});

Deno.test("a seeker team that becomes the hider team never gets the previous run's hider-only events", async () => {
  const h = await harness(); // team A hides run 1
  const RUN_2 = "run_2";
  const marker = {
    ...SAMPLES.HiderStationDeclared,
    stationId:
      "stn_run2_marker" as typeof SAMPLES.HiderStationDeclared.stationId,
  };
  await h.emit("RunPlanningStarted", SAMPLES.RunPlanningStarted, RUN);
  for (const type of BEFORE_END) {
    if (type === "RunPlanningStarted") continue;
    const payload = type === "MemberLeft"
      ? { membershipId: "nobody" }
      : SAMPLES[type];
    await h.emit(type, payload, RUN);
  }
  // Run 1 is over and was never revealed through the projection. Team B hides next.
  const cy = await live(h, "cy");
  const ada = await live(h, "ada");
  cy.take();
  ada.take();
  await h.emit(
    "RunPlanningStarted",
    { ...SAMPLES.RunPlanningStarted, runIndex: 1, hiderTeamId: "team_b" },
    RUN_2,
  );
  await h.emit("HiderStationDeclared", marker, RUN_2);

  const floor = h.streams.floor(GAME, "hider_team");
  assert(floor > 0);
  const live1 = cy.take();
  const rebind = live1.find((f) => f.t === "rebind");
  assert(rebind?.t === "rebind");
  assertEquals([rebind.stream, rebind.seq], ["hider_team", floor]);
  // The new hiders get this run's events in hider form, and nothing older.
  const text = JSON.stringify(live1);
  assert(text.includes("stn_run2_marker"));
  assertClean("the new hider team (live)", text);

  // The same on reconnect, whatever cursor the client brings.
  for (const seq of [0, 3, floor - 1]) {
    const again = await h.connect("cy");
    await again.say(sub([{ stream: "hider_team", seq }]));
    const frames = again.take();
    const reb = frames.find((f) => f.t === "rebind");
    assert(reb?.t === "rebind" && reb.seq === floor, `cursor ${seq}`);
    assertClean(`the new hider team (cursor ${seq})`, JSON.stringify(frames));
  }
  const fresh = await h.connect("di");
  await fresh.say(sub([{ stream: "seeker_side", seq: 0 }]));
  assertClean("a seeker moved to hiding", fresh.raw.join("\n"));

  // HTTP: a cursor before the floor needs a resync, from the floor it is clean.
  const app = h.app();
  const get = async (from: number) => {
    const response = await app.handler(
      new Request(
        `http://localhost/v1/games/${GAME}/streams/hider_team?from=${from}&limit=1000`,
        { headers: { authorization: "Bearer tok-cy" } },
      ),
    );
    return { status: response.status, body: await response.text() };
  };
  assertEquals((await get(0)).status, 410);
  const page = await get(floor);
  assertEquals(page.status, 200);
  assertClean("the new hider team (HTTP)", page.body);
  assert(page.body.includes("stn_run2_marker"));

  // The old hiders now seek: they do not get run 2's hider-only events.
  assert(!JSON.stringify(ada.take()).includes("stn_run2_marker"));

  // Below the floor the new hider team has what was public, the game's own
  // history (the chat in Everyone, the lines of the game), and nothing else.
  const history = h.streams.publicBelowFloor(GAME, "hider_team");
  assert(history.length > 0);
  assert(history.every((item) => item.seq <= floor && item.view === "full"));
  assertClean(
    "the public history of the new hider team",
    JSON.stringify(history),
  );
  // Every one of them is on the spectator stream too, in the same form.
  const everyone = new Set(
    h.streams.after(GAME, "spectator", 0, 10_000).map((item) =>
      JSON.stringify([item.type, item.at, item.data])
    ),
  );
  for (const item of history) {
    assert(everyone.has(JSON.stringify([item.type, item.at, item.data])));
  }
  // A stream with no floor has none.
  assertEquals(h.streams.publicBelowFloor(GAME, "seeker_side"), []);
  await h.stop();
});
