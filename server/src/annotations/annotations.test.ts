// Seekers' annotations over the real HTTP app, on the canary world: the play
// machine in a game actor, the realtime gateway and the routes. Team A (ada,
// bo) hides the first run, team B (cy, di) seeks it, eve watches.
import { assert, assertEquals } from "@std/assert";
import { minutes } from "@jetlag/time";
import type { CardDefId, StationId } from "@jetlag/rules";
import { R1 } from "../canary/canaries.ts";
import { GAME, type Name, NAMES, World } from "../canary/world.ts";

const PIN = {
  kind: "pin" as const,
  point: { lat: 47.1, lon: 8.1 },
  note: "here",
};

async function seeking(): Promise<World> {
  const w = await World.create({
    deck: {
      entries: [{ defId: "tb_2_3_5", count: 4 }] as {
        defId: CardDefId;
        count: number;
      }[],
    },
  });
  for (const name of NAMES) await w.connect(name);
  await w.submit("ada", "StartGame", {
    hidingOrder: [...w.game.config.roster.teams],
    rngSeedCommitment: "commitment",
    startLocation: { lat: 46.5, lon: 7.5 },
  } as never);
  await w.submit("ada", "StartHidingPeriod");
  await w.submit("ada", "DeclareStation", {
    stationId: R1.stationId as StationId,
    anchorFix: R1.station,
  });
  await w.advance(minutes(30));
  assertEquals(w.play.runs.at(-1)!.phase, "seeking");
  // Forget what the sockets got so far.
  for (const socket of w.sockets.values()) socket.take();
  return w;
}

const runId = (w: World) => w.play.runs.at(-1)!.id;
const path = (w: World, run: string = runId(w)) =>
  `/v1/games/${GAME}/runs/${run}/annotations`;
const wire = (at: Temporal.Instant) =>
  at.toString({ fractionalSecondDigits: 3 });
/** The key `World.send` turns `key` into. */
const idOf = (key: string) =>
  `ann_01924f4e-0000-7000-8000-${key.replaceAll("-", "").slice(0, 12)}`;

async function call(
  w: World,
  as: Name | "zed",
  method: "GET" | "POST" | "PATCH" | "DELETE",
  url: string,
  body?: unknown,
  key?: string,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = method === "GET"
    ? await w.get(as as Name, url)
    : await w.send(as as Name, method, url, body, key as never);
  const text = await response.text();
  await w.drain();
  return { status: response.status, body: text === "" ? {} : JSON.parse(text) };
}

/** The `anns` frames a member's socket got since the last call. */
function anns(w: World, name: Name) {
  return w.sockets.get(name)!.take().filter((f) => f.t === "anns");
}

Deno.test("annotations: create, update, delete and list over HTTP", async () => {
  const w = await seeking();
  try {
    const created = await call(w, "cy", "POST", path(w), {
      shape: PIN,
    }, "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
    assertEquals(created.status, 200, JSON.stringify(created.body));
    const ann = (created.body as { annotation: Record<string, unknown> })
      .annotation;
    assertEquals(created.body.applied, true);
    assertEquals(ann.id, idOf("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"));
    assertEquals(ann.shape, PIN);
    assertEquals(ann.createdBy, "cy");
    assertEquals(ann.runId, runId(w));
    assertEquals(ann.deletedAt, null);
    assertEquals(ann.rev, 1);

    // A retry with the same key is the first answer, not a second note.
    const retry = await call(w, "cy", "POST", path(w), {
      shape: PIN,
    }, "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
    assertEquals(retry.body, created.body);

    // Every kind.
    const shapes = [
      {
        kind: "line",
        points: [{ lat: 47, lon: 8 }, { lat: 47.01, lon: 8.01 }],
        note: null,
      },
      {
        kind: "area",
        purpose: "eliminate",
        ring: [{ lat: 47, lon: 8 }, { lat: 47.01, lon: 8 }, {
          lat: 47.01,
          lon: 8.01,
        }],
        note: null,
      },
      { kind: "label", point: { lat: 47, lon: 8 }, text: "lunch" },
      {
        kind: "station",
        stationId: "stn_1",
        mark: "photo_mismatch",
        note: null,
      },
    ];
    const ids: string[] = [];
    for (const shape of shapes) {
      const r = await call(w, "di", "POST", path(w), { shape });
      assertEquals(r.status, 200, JSON.stringify(r.body));
      ids.push((r.body.annotation as { id: string }).id);
    }

    // Invalid shapes are refused.
    for (
      const shape of [
        { kind: "area", purpose: "focus", ring: [{ lat: 1, lon: 1 }] },
        { kind: "pin", point: { lat: 91, lon: 0 }, note: null },
        { kind: "label", point: { lat: 1, lon: 1 }, text: "" },
        { kind: "measure", from: { lat: 1, lon: 1 } },
        { ...PIN, extra: true },
      ]
    ) {
      const r = await call(w, "cy", "POST", path(w), { shape });
      assertEquals(r.status, 422, JSON.stringify(shape));
    }

    // An edit by the other seeker.
    const id = ann.id as string;
    const moved = { ...PIN, point: { lat: 47.2, lon: 8.2 } };
    const editKey = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
    const updated = await call(w, "di", "PATCH", `${path(w)}/${id}`, {
      shape: moved,
    }, editKey);
    assertEquals(updated.status, 200);
    assertEquals(updated.body.applied, true);
    const after = updated.body.annotation as Record<string, unknown>;
    assertEquals(after.shape, moved);
    assertEquals(after.updatedBy, "di");
    assertEquals(after.createdBy, "cy");
    assertEquals(after.rev, 6);
    // The outbox retries it: the game kept the first answer (not the shared
    // store), so it is that answer again and nothing is written twice.
    const replay = await call(w, "di", "PATCH", `${path(w)}/${id}`, {
      shape: moved,
    }, editKey);
    assertEquals(replay.body, updated.body);
    // The same key for another request is refused.
    const reused = await call(
      w,
      "di",
      "DELETE",
      `${path(w)}/${id}`,
      undefined,
      editKey,
    );
    assertEquals(reused.status, 422);
    assertEquals(reused.body.code, "idempotency.key_reused");

    // An edit made offline before that one loses.
    const stale = await call(w, "cy", "PATCH", `${path(w)}/${id}`, {
      shape: PIN,
      editedAt: wire(w.sim.clock.now().subtract({ minutes: 5 })),
    });
    assertEquals(stale.body.applied, false);
    assertEquals((stale.body.annotation as { shape: unknown }).shape, moved);

    // A time from the future is capped at the receipt.
    const future = await call(w, "cy", "PATCH", `${path(w)}/${id}`, {
      shape: PIN,
      editedAt: wire(w.sim.clock.now().add({ hours: 1 })),
    });
    assertEquals(future.body.applied, true);
    assertEquals(
      (future.body.annotation as { editedAt: string }).editedAt,
      wire(w.sim.clock.now()),
    );

    // The list: live annotations in `rev` order.
    const list = await call(w, "di", "GET", path(w));
    assertEquals(list.status, 200);
    const items = list.body.items as { id: string; rev: number }[];
    assertEquals(items.map((i) => i.id), [...ids, id]);
    assertEquals(list.body.head, 7);

    // A delete leaves a tombstone. Edits of it are not applied.
    const deleted = await call(w, "cy", "DELETE", `${path(w)}/${ids[0]}`);
    assertEquals(deleted.status, 200);
    assertEquals(deleted.body.applied, true);
    const tomb = deleted.body.annotation as Record<string, unknown>;
    assertEquals(tomb.shape, null);
    assert(tomb.deletedAt !== null);
    const again = await call(w, "di", "DELETE", `${path(w)}/${ids[0]}`);
    assertEquals(again.body.applied, false);
    const late = await call(w, "di", "PATCH", `${path(w)}/${ids[0]}`, {
      shape: PIN,
    });
    assertEquals(late.body.applied, false);
    assertEquals((late.body.annotation as { shape: unknown }).shape, null);

    // Without `after` the tombstone is gone; with it, it is a change.
    const live = await call(w, "cy", "GET", path(w));
    assertEquals(
      (live.body.items as { id: string }[]).map((i) => i.id),
      [...ids.slice(1), id],
    );
    const changes = await call(w, "cy", "GET", `${path(w)}?after=7`);
    assertEquals(
      (changes.body.items as { id: string; shape: unknown }[]).map((i) => [
        i.id,
        i.shape,
      ]),
      [[ids[0], null]],
    );
    assertEquals(changes.body.head, 8);

    // Unknown annotations and other runs.
    const unknown = await call(
      w,
      "cy",
      "PATCH",
      `${path(w)}/${idOf(crypto.randomUUID())}`,
      { shape: PIN },
    );
    assertEquals(unknown.status, 404);
    assertEquals(unknown.body.code, "annotation.not_found");
    const otherRun = await call(w, "cy", "GET", path(w, "run_nope"));
    assertEquals(otherRun.status, 404);
    assertEquals(otherRun.body.code, "game.run_not_found");

    // Writes need an idempotency key, like every write.
    const noKey = await w.app.handler(
      new Request(`http://localhost${path(w)}`, {
        method: "POST",
        headers: {
          authorization: "Bearer tok-cy",
          "content-type": "application/json",
        },
        body: JSON.stringify({ shape: PIN }),
      }),
    );
    assertEquals(noKey.status, 400);
    await noKey.body?.cancel();
  } finally {
    await w.stop();
  }
});

Deno.test("annotations: the hider team, spectators and outsiders are refused", async () => {
  const w = await seeking();
  try {
    const created = await call(w, "cy", "POST", path(w), { shape: PIN });
    const id = (created.body.annotation as { id: string }).id;
    w.verifier.add("zed");
    for (const who of ["ada", "bo", "eve", "zed"] as const) {
      const attempts = [
        await call(w, who, "GET", path(w)),
        await call(w, who, "POST", path(w), { shape: PIN }),
        await call(w, who, "PATCH", `${path(w)}/${id}`, { shape: PIN }),
        await call(w, who, "DELETE", `${path(w)}/${id}`),
      ];
      for (const r of attempts) {
        assertEquals(r.status, 403, who);
        assertEquals(r.body.code, "auth.forbidden");
        assert(!JSON.stringify(r.body).includes("here"), who);
      }
    }
    const anonymous = await w.app.handler(
      new Request(`http://localhost${path(w)}`),
    );
    assertEquals(anonymous.status, 401);
    await anonymous.body?.cancel();
    // Nothing the outsiders tried was written.
    const list = await call(w, "di", "GET", path(w));
    assertEquals((list.body.items as unknown[]).length, 1);
    assertEquals(
      (list.body.items as { shape: unknown }[])[0]!.shape,
      PIN,
    );

    // The next run: team B hides, team A seeks. Run 1's notes stay with
    // nobody: the new hiders are refused, the new seekers find no such run.
    await w.submit("ada", "DeclareEndGame", { hidingSpot: R1.spot });
    await w.submit("cy", "ClaimFound");
    await w.submit("ada", "ConfirmFound");
    for (let i = 0; i < 10 && w.play.runs.at(-1)!.deck.offer !== null; i++) {
      const offer = w.play.runs.at(-1)!.deck.offer!;
      await w.submit("ada", "ResolveDrawOffer", {
        offerId: offer.id,
        keep: offer.revealed.slice(0, offer.keep).map((c) => c.id),
      });
    }
    await w.submit("system", "ScoreRun");
    assertEquals(w.play.runs.length, 2);
    const run1 = w.play.runs[0]!.id;
    assertEquals((await call(w, "cy", "GET", path(w, run1))).status, 403);
    assertEquals((await call(w, "di", "GET", path(w, run1))).status, 403);
    const newSeeker = await call(w, "ada", "GET", path(w, run1));
    assertEquals(newSeeker.status, 404);
    assertEquals(newSeeker.body.code, "game.run_not_found");
    // Their own run starts empty.
    const fresh = await call(w, "ada", "GET", path(w));
    assertEquals(fresh.status, 200);
    assertEquals(fresh.body.items, []);
  } finally {
    await w.stop();
  }
});

Deno.test("annotations: changes reach the seekers' sockets and no one else", async () => {
  const w = await seeking();
  try {
    const created = await call(w, "cy", "POST", path(w), { shape: PIN });
    const id = (created.body.annotation as { id: string }).id;
    for (const seeker of ["cy", "di"] as Name[]) {
      const frames = anns(w, seeker);
      assertEquals(frames.length, 1, seeker);
      const frame = frames[0] as Extract<
        (typeof frames)[number],
        { t: "anns" }
      >;
      assertEquals(frame.game, GAME);
      assertEquals(frame.run, runId(w));
      assertEquals(frame.items.map((i) => [i.id, i.rev, i.shape]), [
        [id, 1, PIN],
      ]);
      // The frame item is the HTTP answer, byte for byte.
      assertEquals(frame.items[0], created.body.annotation);
    }
    for (const other of ["ada", "bo", "eve"] as Name[]) {
      assertEquals(anns(w, other), [], other);
    }

    await call(w, "di", "PATCH", `${path(w)}/${id}`, {
      shape: { ...PIN, note: "moved" },
    });
    await call(w, "di", "DELETE", `${path(w)}/${id}`);
    for (const seeker of ["cy", "di"] as Name[]) {
      const items = anns(w, seeker).flatMap((f) =>
        f.t === "anns" ? f.items : []
      );
      assertEquals(items.map((i) => [i.rev, i.shape === null]), [
        [2, false],
        [3, true],
      ]);
    }
    for (const other of ["ada", "bo", "eve"] as Name[]) {
      assertEquals(anns(w, other), [], other);
    }

    // A write that lost sends nothing.
    await call(w, "cy", "PATCH", `${path(w)}/${id}`, { shape: PIN });
    for (const name of NAMES) assertEquals(anns(w, name), [], name);
  } finally {
    await w.stop();
  }
});

Deno.test("annotations: a hider never gets one during a run, by any route or frame", async () => {
  const w = await seeking();
  try {
    // A note nothing else in the game contains, drawn, moved and deleted
    // by the seekers while the hiders' sockets are open.
    const needle = "needle-by-the-fountain-7f3a";
    const secret = { ...PIN, note: needle };
    const created = await call(w, "cy", "POST", path(w), { shape: secret });
    const id = (created.body.annotation as { id: string }).id;
    await call(w, "di", "PATCH", `${path(w)}/${id}`, {
      shape: { ...secret, note: `${needle} moved` },
    });
    const second = await call(w, "di", "POST", path(w), { shape: secret });
    const secondId = (second.body.annotation as { id: string }).id;
    // Control: the seekers do get them, so what follows is not empty by luck.
    for (const seeker of ["cy", "di"] as Name[]) {
      assertEquals(anns(w, seeker).length, 3, seeker);
    }

    // The hider team (ada, bo) and the watcher: not one frame mentions it,
    // and a socket that connects now is told nothing of it either.
    for (const other of ["ada", "bo", "eve"] as Name[]) {
      const frames = JSON.stringify(w.sockets.get(other)!.take());
      assert(!frames.includes(needle), `${other}'s socket`);
      assert(!frames.includes("anns"), `${other}'s socket`);
    }
    for (const hider of ["ada", "bo"] as Name[]) {
      const fresh = await w.connect(hider);
      const hello = JSON.stringify(fresh.take());
      assert(!hello.includes(needle), `${hider}'s new socket`);
      assert(!hello.includes('"anns"'), `${hider}'s new socket`);
    }

    // Everything the hider side may read over HTTP: the resync view, each
    // stream (even the seekers' and the private ones, which are refused), the
    // run's report and the game itself.
    const streams = [
      "hider_team",
      "seeker_side",
      "spectator",
      ...NAMES.map((n) => `user_private:${n}`),
    ];
    for (const hider of ["ada", "bo"] as Name[]) {
      const reads = [
        `/v1/games/${GAME}/view`,
        `/v1/games/${GAME}/runs/${runId(w)}/report`,
        ...streams.map((s) =>
          `/v1/games/${GAME}/streams/${encodeURIComponent(s)}?from=0&limit=1000`
        ),
      ];
      for (const url of reads) {
        const response = await w.get(hider, url);
        const text = await response.text();
        assert(!text.includes(needle), `${hider} ${url}`);
      }
      // And the annotation routes themselves, by id.
      for (
        const r of [
          await call(w, hider, "GET", path(w)),
          await call(w, hider, "PATCH", `${path(w)}/${id}`, { shape: PIN }),
          await call(w, hider, "DELETE", `${path(w)}/${secondId}`),
        ]
      ) {
        assertEquals(r.status, 403, hider);
        assert(!JSON.stringify(r.body).includes(needle), hider);
      }
    }
    // The seekers' notes are all still there: the refused writes changed nothing.
    const list = await call(w, "cy", "GET", path(w));
    assertEquals((list.body.items as unknown[]).length, 2);
  } finally {
    await w.stop();
  }
});
