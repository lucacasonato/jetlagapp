// The hider's position never reaches a seeker (D6, 05 §11.3). Fixes with
// sentinel coordinates go in through every upload path, in states that do and
// do not allow sharing. Every byte a seeker or spectator can get is searched:
// live frames, resumed sockets, HTTP responses (catch-up pages and upload
// answers) and the push messages sent to anybody. The control cases prove the
// search works: the hider's own side does get the sentinels, and so does
// everyone once the tracker is reversed.
import { assert, assertEquals } from "@std/assert";
import type { PushMessage, PushProvider, PushTarget } from "../drivers/push.ts";
import { PushService } from "../push/service.ts";
import { seedDevice, seedUser, userOf } from "../push/testing.ts";
import {
  ago,
  fix,
  GAME,
  gzip,
  locationApp,
  type LocationHarness,
  locationHarness,
  subscribed,
  upload,
} from "./testing.ts";

/** Coordinates only the hider's devices may ever carry. */
const SENTINELS = ["41.8765432", "7.1234567", "41.8800001", "7.1300002"];

function assertClean(label: string, text: string): void {
  for (const secret of SENTINELS) {
    assert(!text.includes(secret), `${secret} reached ${label}`);
  }
}

class RecordingProvider implements PushProvider {
  readonly sent: { target: PushTarget; message: PushMessage }[] = [];
  send(target: PushTarget, message: PushMessage) {
    this.sent.push({ target, message });
    return Promise.resolve({ status: "delivered" as const });
  }
}

const min = (n: number) => Temporal.Duration.from({ minutes: n });

const SEEKER_NAMES = ["cy", "di", "eve"] as const;

function pushOf(h: LocationHarness) {
  const provider = new RecordingProvider();
  const push = new PushService({
    main: h.storage.main,
    ephemeral: h.storage.ephemeral,
    provider,
    clock: h.sim.clock,
    scheduler: h.sim.scheduler,
    userOf,
  });
  return { provider, push };
}

Deno.test("hider fixes never reach a seeker: sockets, resumes, HTTP and push", async () => {
  // The service needs the push service, which needs the harness.
  const late: { push?: PushService } = {};
  const h = await locationHarness({
    notify: (gameId, game, membership, notification) =>
      late.push?.notifyMember(gameId, game, membership, notification),
  });
  for (const name of ["ada", "bo", "cy", "di", "eve"]) {
    seedUser(h.storage.main, `usr_${name}`);
    seedDevice(h.storage.main, {
      id: `${name}-ios`,
      userId: `usr_${name}`,
      platform: "ios",
    });
  }
  const { provider, push } = pushOf(h);
  late.push = push;

  const sockets = {
    ada: await subscribed(h, "ada"),
    bo: await subscribed(h, "bo"),
    cy: await subscribed(h, "cy"),
    di: await subscribed(h, "di"),
    eve: await subscribed(h, "eve"),
  };
  const app = locationApp(h);
  const http = async (
    name: string,
    body: unknown,
    options: { gz?: boolean } = {},
  ) => {
    const text = JSON.stringify(body);
    const response = await app.handler(
      new Request(`http://localhost/v1/games/${GAME}/locations`, {
        method: "POST",
        headers: {
          authorization: `Bearer tok-${name}`,
          "content-type": "application/json",
          ...(options.gz ? { "content-encoding": "gzip" } : {}),
        },
        body: options.gz ? await gzip(text) : text,
      }),
    );
    return { status: response.status, body: await response.text() };
  };
  const seekerHttp: string[] = [];

  // 1. The hiders upload over the socket and over HTTP, plain and gzipped.
  await upload(sockets.ada, [fix(ago(h, 3), 41.8765432, 7.1234567)]);
  await upload(sockets.bo, [fix(ago(h, 3), 41.8800001, 7.1300002)], 11);
  const plain = await http("ada", {
    batchSeq: 1,
    fixes: [fix(ago(h, 2), 41.8765432, 7.1234567)],
  });
  const zipped = await http(
    "ada",
    { batchSeq: 2, fixes: [fix(ago(h, 1), 41.8765432, 7.1234567)] },
    { gz: true },
  );
  assertEquals([plain.status, zipped.status], [200, 200]);
  assertEquals(JSON.parse(zipped.body), {
    accepted: 1,
    dropped: 0,
    sharing: true,
  });

  // 2. A seeker uploads too, so the seekers' sockets are busy and the search is fair.
  await h.sim.advance(Temporal.Duration.from({ seconds: 1 }));
  await upload(sockets.cy, [fix(ago(h, 1), 47.3769, 8.5417)], 12);
  seekerHttp.push(
    (await http("cy", {
      batchSeq: 3,
      fixes: [fix(ago(h, 0), 47.377, 8.5418)],
    })).body,
  );

  // 3. Old, paused, Move-window and hard-out uploads leak nothing either.
  await upload(sockets.ada, [fix(ago(h, 900), 41.8765432, 7.1234567)], 13);
  h.change({
    run: {
      moveWindows: [{
        start: h.sim.clock.now().subtract({ seconds: 5 }),
        end: null,
      }],
    },
  });
  await upload(sockets.ada, [fix(ago(h, 1), 41.8765432, 7.1234567)], 14);
  h.change({ run: { moveWindows: [] } });
  h.change({
    game: {
      pauses: [{
        id: "p" as never,
        reason: "safety",
        pausedBy: "ada" as never,
        pausedAt: h.sim.clock.now(),
        resumedAt: null,
        closedBy: null,
        approvals: [],
        forcedResumeBy: null,
        resumePositions: [],
      }],
    },
  });
  await upload(sockets.ada, [fix(ago(h, 0), 41.8765432, 7.1234567)], 15);
  h.change({ game: { pauses: [] } });
  await h.sim.advance(Temporal.Duration.from({ seconds: 3 }));

  // 4. The hiders go silent, the seekers keep uploading. The resume push goes
  //    to the hiders' own devices and says nothing about where they were.
  for (let i = 0; i < 7; i++) {
    for (const name of ["cy", "di"]) {
      await h.loc.ingest({
        gameId: GAME,
        userId: `usr_${name}`,
        membership: name,
        batch: {
          game: GAME,
          batchSeq: 100 + i,
          fixes: [fix(ago(h, 1), 47.3769, 8.5417)],
        },
      });
    }
    await h.sim.advance(min(1));
  }
  await push.idle();

  // Sockets that resume from nothing see the same as the live ones.
  const resumed = [];
  for (const name of SEEKER_NAMES) {
    const socket = await h.connect(name);
    await socket.say({
      t: "sub",
      id: 2,
      game: GAME,
      from: [{ stream: name === "eve" ? "spectator" : "seeker_side", seq: 0 }],
    });
    resumed.push(socket);
  }
  // The seekers' HTTP catch-up pages.
  for (const name of SEEKER_NAMES) {
    const stream = name === "eve" ? "spectator" : "seeker_side";
    const response = await app.handler(
      new Request(
        `http://localhost/v1/games/${GAME}/streams/${stream}?from=0&limit=1000`,
        { headers: { authorization: `Bearer tok-${name}` } },
      ),
    );
    assertEquals(response.status, 200);
    seekerHttp.push(await response.text());
  }

  for (const name of SEEKER_NAMES) {
    assertClean(`${name}'s live socket`, sockets[name].raw.join("\n"));
  }
  resumed.forEach((s, i) =>
    assertClean(`resumed ${SEEKER_NAMES[i]}`, s.raw.join("\n"))
  );
  seekerHttp.forEach((body, i) =>
    assertClean(`seeker HTTP response ${i}`, body)
  );
  // No push text or payload carries a coordinate, to anybody.
  for (const { message } of provider.sent) {
    assertClean("a push", JSON.stringify(message));
  }
  // The hiders were told their sharing stopped, on their own devices only.
  const tokens = (names: string[]) =>
    provider.sent.filter((s) =>
      names.some((n) => s.target.token.endsWith(`${n}-ios`))
    );
  assertEquals(tokens(["ada"]).length >= 1, true);
  assertEquals(tokens(["ada"])[0]!.message.title, "Location sharing stopped");
  assertEquals(tokens(["ada"])[0]!.message.body, "Tap to resume.");
  assertEquals(tokens(["bo"]).length >= 1, true);
  // Seekers who kept uploading got no stale push at all.
  assertEquals(tokens(["cy", "di", "eve"]), []);

  // Controls: the hider's side saw the sentinels live, so the search works.
  const hiderSide = [sockets.ada, sockets.bo].map((s) => s.raw.join("\n")).join(
    "\n",
  );
  assert(hiderSide.includes("41.8765432"));
  assert(hiderSide.includes("41.8800001"));
  // The seekers did get their own side's positions.
  assert(sockets.eve.raw.join("\n").includes("47.3769"));
  await h.stop();
});

Deno.test("control: with the tracker reversed the same fixes do reach seekers", async () => {
  const h = await locationHarness();
  h.change({ run: { trackerReversed: true } });
  const ada = await subscribed(h, "ada");
  const cy = await subscribed(h, "cy");
  const eve = await subscribed(h, "eve");
  await upload(ada, [fix(ago(h, 1), 41.8765432, 7.1234567)]);
  assert(cy.raw.join("\n").includes("41.8765432"));
  assert(eve.raw.join("\n").includes("41.8765432"));
  await h.stop();
});

Deno.test("spectators and anonymous callers cannot upload", async () => {
  const h = await locationHarness();
  const app = locationApp(h);
  // Spectators have no position to share.
  const eve = await app.handler(
    new Request(`http://localhost/v1/games/${GAME}/locations`, {
      method: "POST",
      headers: {
        authorization: "Bearer tok-eve",
        "content-type": "application/json",
      },
      body: JSON.stringify({ batchSeq: 0, fixes: [fix(ago(h, 1), 47.1, 8.1)] }),
    }),
  );
  assertEquals(eve.status, 403);
  // Strangers and anonymous callers get nothing.
  const anonymous = await app.handler(
    new Request(`http://localhost/v1/games/${GAME}/locations`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ batchSeq: 0, fixes: [fix(ago(h, 1), 47.1, 8.1)] }),
    }),
  );
  assertEquals(anonymous.status, 401);
  await h.stop();
});
