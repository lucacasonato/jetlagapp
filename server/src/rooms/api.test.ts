// The room and invite routes end to end: real storage, the lifecycle runtime,
// the policy layer and the HTTP app.
import { assert, assertEquals, assertNotEquals } from "@std/assert";
import { commitSeed, Rng, seedToHex, verifyReveal } from "@jetlag/rules";
import { gameEventTypes } from "../game/testing.ts";
import { INVITE_TTL } from "./service.ts";
import {
  goodReport,
  MAP,
  NAMES,
  readyRoom,
  roomHarness,
  seedMapVersion,
  settingsBody,
  userId,
} from "./testing.ts";

const room = (id: string, rest = "") => `/v1/rooms/${id}${rest}`;

Deno.test("a room needs the base game to create, and the creator is host and member", async () => {
  const h = await roomHarness({ base: ["ada"] });
  try {
    const denied = await h.call("bo", "POST", "/v1/rooms", settingsBody());
    assertEquals(denied.status, 403);
    assertEquals(denied.body.code, "auth.entitlement_required");
    assertEquals(denied.body.params.entitlement, "base");

    const anonymous = await h.call(null, "POST", "/v1/rooms", settingsBody());
    assertEquals(anonymous.status, 401);

    const created = await h.call("ada", "POST", "/v1/rooms", settingsBody());
    assertEquals(created.status, 200);
    const view = created.body;
    assertEquals(view.status, "lobby");
    assertEquals(view.ownerUserId, userId("ada"));
    assertEquals(view.viewer.role, "owner");
    assertEquals(view.members.length, 1);
    assertEquals(view.members[0].displayName, "ADA");
    assertEquals(view.teams, []);
    assertEquals(view.game, null);
    // Defaults of 03 §4.2 step 3.
    assertEquals(view.settings.rotations, 1);
    assertEquals(view.settings.expansion, false);
    assertEquals(view.settings.deck, null);
    assertEquals(view.settings.announceEndGameToSeekers, false);
    assertEquals(view.settings.inAppDice, true);
    assertEquals(view.settings.requireOfflinePack, false);
    assertEquals(view.settings.positionRetentionDays, 3);
    assertEquals(
      view.settings.schedule.days[0].startsAt,
      "2026-12-24T09:00:00+01:00[Europe/Zurich]",
    );
    assertEquals(view.map.title, "Zurich");
    assertEquals(view.maxPlayers, 12);

    // The creator sees it in their list. A stranger cannot read it.
    const list = await h.call("ada", "GET", "/v1/rooms");
    assertEquals(list.body.items.length, 1);
    assertEquals(list.body.items[0].role, "owner");
    assertEquals(
      list.body.items[0].startsAt,
      "2026-12-24T09:00:00+01:00[Europe/Zurich]",
    );
    assertEquals((await h.call("bo", "GET", "/v1/rooms")).body.items, []);
    assertEquals((await h.call("bo", "GET", room(view.id))).status, 403);
  } finally {
    await h.stop();
  }
});

Deno.test("settings that do not make sense are refused with field errors", async () => {
  const h = await roomHarness();
  try {
    const wrongZone = await h.call(
      "ada",
      "POST",
      "/v1/rooms",
      settingsBody({
        schedule: {
          days: [{
            startsAt: "2026-12-24T09:00:00+00:00[UTC]",
            endsAt: "2026-12-24T21:00:00+00:00[UTC]",
          }],
          hardOutAt: null,
          hardOutRunPolicy: "score_as_found",
        },
      }),
    );
    assertEquals(wrongZone.status, 422);
    assertEquals(wrongZone.body.code, "request.invalid");
    assertEquals(
      wrongZone.body.errors.map((e: { pointer: string }) => e.pointer),
      ["/schedule/days/0/startsAt", "/schedule/days/0/endsAt"],
    );

    const overlap = await h.call(
      "ada",
      "POST",
      "/v1/rooms",
      settingsBody({
        schedule: {
          days: [
            {
              startsAt: "2026-12-24T09:00:00+01:00[Europe/Zurich]",
              endsAt: "2026-12-24T21:00:00+01:00[Europe/Zurich]",
            },
            {
              startsAt: "2026-12-24T20:00:00+01:00[Europe/Zurich]",
              endsAt: "2026-12-25T21:00:00+01:00[Europe/Zurich]",
            },
          ],
          hardOutAt: null,
          hardOutRunPolicy: "score_as_found",
        },
      }),
    );
    assertEquals(overlap.status, 422);
    assertEquals(overlap.body.errors[0].pointer, "/schedule/days");
    assertEquals(overlap.body.errors[0].params.reason, "schedule_overlap");

    // A time that does not exist on a DST night is a field error, not a shift.
    const gap = await h.call(
      "ada",
      "POST",
      "/v1/rooms",
      settingsBody({
        schedule: {
          days: [{
            startsAt: "2027-03-28T02:30:00+01:00[Europe/Zurich]",
            endsAt: "2027-03-28T21:00:00+02:00[Europe/Zurich]",
          }],
          hardOutAt: null,
          hardOutRunPolicy: "score_as_found",
        },
      }),
    );
    assertEquals(gap.status, 422);

    const deck = await h.call(
      "ada",
      "POST",
      "/v1/rooms",
      settingsBody({ deck: { entries: [{ defId: "nope", count: 1 }] } }),
    );
    assertEquals(deck.status, 422);
    assert(
      deck.body.errors.some((e: { pointer: string }) =>
        e.pointer === "/deck/entries/0"
      ),
    );

    // Positions are kept for 0 to 7 days after the game.
    for (const days of [-1, 8]) {
      const kept = await h.call(
        "ada",
        "POST",
        "/v1/rooms",
        settingsBody({ positionRetentionDays: days }),
      );
      assertEquals(kept.status, 422, `${days} days`);
    }
    const badName = await h.call(
      "ada",
      "POST",
      "/v1/rooms",
      settingsBody({ name: "   " }),
    );
    assertEquals(badName.status, 422);
    const noRooms = await h.call("ada", "GET", "/v1/rooms");
    assertEquals(noRooms.body.items, []);
  } finally {
    await h.stop();
  }
});

Deno.test("a room can only pin a published map the user may use", async () => {
  const h = await roomHarness();
  try {
    seedMapVersion(h.storage.main, userId("bo"), "mpv_bo_draft", "draft");
    seedMapVersion(h.storage.main, userId("bo"), "mpv_bo_private", "ready");
    seedMapVersion(
      h.storage.main,
      userId("bo"),
      "mpv_bo_shared",
      "ready",
      "unlisted",
    );
    const attempt = (map: string) =>
      h.call("ada", "POST", "/v1/rooms", settingsBody({ mapVersionId: map }));
    for (const map of ["mpv_bo_draft", "mpv_bo_private", "mpv_missing"]) {
      const r = await attempt(map);
      assertEquals([map, r.status, r.body.code], [
        map,
        422,
        "room.map_unavailable",
      ]);
    }
    assertEquals((await attempt("mpv_bo_shared")).status, 200);
  } finally {
    await h.stop();
  }
});

Deno.test("expansion cards need one member with the expansion, now and at start", async () => {
  const h = await roomHarness({ expansion: ["cy"] });
  try {
    const locked = await h.call(
      "ada",
      "POST",
      "/v1/rooms",
      settingsBody({ expansion: true }),
    );
    assertEquals(locked.status, 409);
    assertEquals(locked.body.code, "room.expansion_locked");

    const created = await h.call("ada", "POST", "/v1/rooms", settingsBody());
    const id = created.body.id;
    const stillLocked = await h.call("ada", "PATCH", room(id), {
      expansion: true,
    });
    assertEquals(stillLocked.body.code, "room.expansion_locked");

    const invite = await h.call("ada", "POST", room(id, "/invites"), {});
    await h.call("cy", "POST", `/v1/invites/${invite.body.token}/accept`);
    const on = await h.call("ada", "PATCH", room(id), { expansion: true });
    assertEquals(on.status, 200);
    assertEquals(on.body.settings.expansion, true);
    assert(
      on.body.readiness.rows.some((r: { id: string; status: string }) =>
        r.id === "expansion_unlock" && r.status === "ok"
      ),
    );

    // The expansion owner leaves: the room cannot start with it.
    await h.call("cy", "DELETE", room(id, `/members/${userId("cy")}`));
    const after = await h.call("ada", "GET", room(id));
    assert(
      after.body.readiness.rows.some((r: { id: string; status: string }) =>
        r.id === "expansion_unlock" && r.status === "blocked"
      ),
    );
  } finally {
    await h.stop();
  }
});

Deno.test("only the host changes settings, and a new map or size resets readiness", async () => {
  const h = await roomHarness();
  try {
    const { roomId } = await readyRoom(h);
    const forbidden = await h.call("bo", "PATCH", room(roomId), {
      name: "Mine now",
    });
    assertEquals(forbidden.status, 403);

    const renamed = await h.call("ada", "PATCH", room(roomId), {
      name: "  New name  ",
      rotations: 2,
    });
    assertEquals(renamed.body.settings.name, "New name");
    assertEquals(renamed.body.settings.rotations, 2);
    assert(renamed.body.members.every((m: { ready: boolean }) => m.ready));

    const resized = await h.call("ada", "PATCH", room(roomId), { size: "L" });
    assertEquals(resized.body.settings.size, "L");
    assert(resized.body.members.every((m: { ready: boolean }) => !m.ready));

    const list = await h.call("bo", "GET", "/v1/rooms");
    assertEquals(list.body.items[0].name, "New name");
    assertEquals(list.body.items[0].memberCount, 4);
    assertEquals(list.body.items[0].size, "L");
  } finally {
    await h.stop();
  }
});

Deno.test("invites: the token and the code are shown once and stored as hashes", async () => {
  const h = await roomHarness();
  try {
    const created = await h.call("ada", "POST", "/v1/rooms", settingsBody());
    const id = created.body.id;
    const invite = await h.call("ada", "POST", room(id, "/invites"), {});
    assertEquals(invite.status, 200);
    const { token, link, code, qrPayload } = invite.body;
    assertEquals(link, `https://app.test/join/${token}`);
    assertEquals(qrPayload, link);
    assert(token.length >= 32, "at least 192 bits as base64url");
    assert(/^[2-9A-HJKMNP-Z]{3}-[2-9A-HJKMNP-Z]{3}$/.test(code), code);
    // Never cached.
    const raw = await h.app.handler(
      new Request(`http://localhost${room(id, "/invites")}`, {
        method: "POST",
        headers: {
          authorization: "Bearer tok-ada",
          "idempotency-key": "01924f4e-0000-7000-8000-0000000000aa",
          "content-type": "application/json",
        },
        body: "{}",
      }),
    );
    assertEquals(raw.headers.get("cache-control"), "no-store");
    await raw.body?.cancel();

    // The database has neither the token nor the code.
    const rows = h.storage.main.prepare("SELECT * FROM invites").all();
    const dump = JSON.stringify(rows);
    assert(!dump.includes(token));
    assert(!dump.includes(code.replace("-", "")));
    assertEquals(rows.length, 2);

    // The host's list has no secrets either.
    const listed = await h.call("ada", "GET", room(id, "/invites"));
    assertEquals(listed.body.items.length, 2);
    assert(!JSON.stringify(listed.body).includes(token));

    // Both ways in reach the same room, and the code ignores case and dash.
    for (const way of [token, code, code.replace("-", "").toLowerCase()]) {
      const preview = await h.call("bo", "GET", `/v1/invites/${way}`);
      assertEquals(preview.status, 200);
      assertEquals(preview.body.roomName, "Zurich weekend");
      assertEquals(preview.body.memberCount, 1);
      assertEquals(preview.body.hostDisplayName, "ADA");
      assertEquals(preview.body.joinable, true);
      assertEquals(preview.body.alreadyMember, false);
      // A preview does not name the room or reveal members.
      assertEquals(preview.body.roomId, null);
    }
    const joined = await h.call("bo", "POST", `/v1/invites/${code}/accept`);
    assertEquals(joined.status, 200);
    assertEquals(joined.body.members.length, 2);
    assertEquals(joined.body.viewer.role, "member");
    // The second accept is the same membership, not a second use.
    const again = await h.call("bo", "POST", `/v1/invites/${token}/accept`);
    assertEquals(again.status, 200);
    assertEquals(again.body.members.length, 2);
    const uses = h.storage.main.prepare(
      "SELECT SUM(uses) AS n FROM invites",
    ).get() as { n: number };
    assertEquals(uses.n, 1);

    // Anyone who is signed in can preview, nobody else.
    assertEquals(
      (await h.call(null, "GET", `/v1/invites/${token}`)).status,
      401,
    );
  } finally {
    await h.stop();
  }
});

Deno.test("invites that are wrong, revoked, expired or used up all answer the same", async () => {
  const h = await roomHarness();
  try {
    const created = await h.call("ada", "POST", "/v1/rooms", settingsBody());
    const id = created.body.id;
    const make = async (body: object = {}) =>
      (await h.call("ada", "POST", room(id, "/invites"), body)).body;

    const invalid = async (way: string, label: string) => {
      const r = await h.call("bo", "GET", `/v1/invites/${way}`);
      assertEquals(
        [label, r.status, r.body.code],
        [label, 404, "invite.invalid"],
      );
      const a = await h.call("bo", "POST", `/v1/invites/${way}/accept`);
      assertEquals(
        [label, a.status, a.body.code],
        [label, 404, "invite.invalid"],
      );
    };

    await invalid("K7P-2QM", "unknown code");
    await invalid("x".repeat(32), "unknown token");
    await invalid("%20", "junk");

    const revoked = await make();
    const del = await h.call(
      "ada",
      "DELETE",
      room(id, `/invites/${revoked.id}`),
    );
    assertEquals(del.status, 200);
    await invalid(revoked.token, "revoked token");
    await invalid(revoked.code, "revoked code");

    const single = await make({ maxUses: 1 });
    assertEquals(
      (await h.call("bo", "POST", `/v1/invites/${single.token}/accept`)).status,
      200,
    );
    await invalid(single.token, "used up");
    const usedUp = await h.call("cy", "GET", `/v1/invites/${single.token}`);
    assertEquals(usedUp.body.code, "invite.invalid");

    const old = await make();
    h.sim.clock.advance(INVITE_TTL.add({ minutes: 1 }));
    await invalid(old.token, "expired");

    // A room the host deleted says so, to a link or code that still worked.
    const fresh = await make();
    assertEquals((await h.call("ada", "DELETE", room(id))).status, 200);
    for (const way of [fresh.token, fresh.code]) {
      const preview = await h.call("bo", "GET", `/v1/invites/${way}`);
      assertEquals([preview.status, preview.body.code], [410, "room.deleted"]);
      const accept = await h.call("bo", "POST", `/v1/invites/${way}/accept`);
      assertEquals([accept.status, accept.body.code], [410, "room.deleted"]);
    }
    // Dead invites stay plain "invalid": nothing tells whose room it was.
    await invalid(revoked.token, "revoked token of a deleted room");
  } finally {
    await h.stop();
  }
});

Deno.test("reset link revokes the host's old invites; members only reach their own", async () => {
  const h = await roomHarness();
  try {
    const created = await h.call("ada", "POST", "/v1/rooms", settingsBody());
    const id = created.body.id;
    const first = (await h.call("ada", "POST", room(id, "/invites"), {})).body;
    await h.call("bo", "POST", `/v1/invites/${first.token}/accept`);
    const mine = (await h.call("bo", "POST", room(id, "/invites"), {})).body;

    // bo sees only their own invite; ada sees both.
    assertEquals(
      (await h.call("bo", "GET", room(id, "/invites"))).body.items.map((
        i: { id: string },
      ) => i.id),
      [mine.id],
    );
    assertEquals(
      (await h.call("ada", "GET", room(id, "/invites"))).body.items.length,
      2,
    );
    // bo cannot revoke the host's invite, ada can revoke bo's.
    const nope = await h.call("bo", "DELETE", room(id, `/invites/${first.id}`));
    assertEquals(nope.body.code, "invite.invalid");

    const reset = (await h.call("ada", "POST", room(id, "/invites"), {
      reset: true,
    })).body;
    assertEquals(
      (await h.call("cy", "GET", `/v1/invites/${first.token}`)).status,
      404,
    );
    assertEquals(
      (await h.call("cy", "GET", `/v1/invites/${mine.token}`)).status,
      404,
    );
    assertEquals(
      (await h.call("cy", "GET", `/v1/invites/${reset.token}`)).status,
      200,
    );
    // A member's reset flag does nothing.
    await h.call("cy", "POST", `/v1/invites/${reset.token}/accept`);
    await h.call("cy", "POST", room(id, "/invites"), { reset: true });
    assertEquals(
      (await h.call("di", "GET", `/v1/invites/${reset.token}`)).status,
      200,
    );
  } finally {
    await h.stop();
  }
});

Deno.test("a member who leaves takes their invites with them", async () => {
  const h = await roomHarness();
  try {
    const created = await h.call("ada", "POST", "/v1/rooms", settingsBody());
    const id = created.body.id;
    const first = (await h.call("ada", "POST", room(id, "/invites"), {})).body;
    await h.call("bo", "POST", `/v1/invites/${first.token}/accept`);
    const mine = (await h.call("bo", "POST", room(id, "/invites"), {})).body;
    assertEquals(
      (await h.call("cy", "GET", `/v1/invites/${mine.token}`)).status,
      200,
    );
    await h.call("bo", "DELETE", room(id, `/members/${userId("bo")}`));
    assertEquals(
      (await h.call("cy", "GET", `/v1/invites/${mine.token}`)).status,
      404,
    );
    // The host's invite still works, and bo can come back with it.
    const back = await h.call(
      "bo",
      "POST",
      `/v1/invites/${first.token}/accept`,
    );
    assertEquals(back.status, 200);
    assertEquals(back.body.members.length, 2);
    const row = back.body.members.find((m: { userId: string }) =>
      m.userId === userId("bo")
    );
    assertEquals([row.teamId, row.ready], [null, false]);
  } finally {
    await h.stop();
  }
});

Deno.test("a full room refuses new members and does not use the invite", async () => {
  const h = await roomHarness({ room: { maxPlayers: 2 } });
  try {
    const created = await h.call("ada", "POST", "/v1/rooms", settingsBody());
    const invite =
      (await h.call("ada", "POST", room(created.body.id, "/invites"), {}))
        .body;
    assertEquals(
      (await h.call("bo", "POST", `/v1/invites/${invite.token}/accept`)).status,
      200,
    );
    const full = await h.call(
      "cy",
      "POST",
      `/v1/invites/${invite.token}/accept`,
    );
    assertEquals(full.status, 409);
    assertEquals(full.body.code, "room.full");
    const preview = await h.call("cy", "GET", `/v1/invites/${invite.token}`);
    assertEquals(preview.body.joinable, false);
    assertEquals(preview.body.maxPlayers, 2);
    const uses = h.storage.main.prepare("SELECT uses FROM invites").get() as {
      uses: number;
    };
    assertEquals(uses.uses, 1);
  } finally {
    await h.stop();
  }
});

Deno.test("invite lookups are rate limited per user, network and for codes together", async () => {
  const h = await roomHarness({
    room: {
      joinLimits: {
        user: { count: 3, window: Temporal.Duration.from({ minutes: 10 }) },
        network: { count: 5, window: Temporal.Duration.from({ hours: 1 }) },
        codes: { count: 4, window: Temporal.Duration.from({ hours: 1 }) },
      },
    },
  });
  try {
    const guess = (name: string, way = "K7P-2QM") =>
      h.call(name, "GET", `/v1/invites/${way}`);
    for (let i = 0; i < 3; i++) assertEquals((await guess("bo")).status, 404);
    const limited = await guess("bo");
    assertEquals(limited.status, 429);
    assertEquals(limited.body.code, "rate_limit.exceeded");
    assert(limited.body.params.retryAfter > 0);

    // Another user on the same network still has room, until the codes
    // bucket is used up.
    assertEquals((await guess("cy")).status, 404);
    assertEquals((await guess("cy")).status, 429);
    // Tokens do not count against the code bucket: only the user bucket.
    const token = "x".repeat(30);
    assertEquals((await guess("di", token)).status, 404);

    // A window later the user may try again.
    h.sim.clock.advance(Temporal.Duration.from({ hours: 2 }));
    assertEquals((await guess("bo")).status, 404);
  } finally {
    await h.stop();
  }
});

Deno.test("teams: the host builds them, members move themselves, shuffle spreads everyone", async () => {
  const h = await roomHarness();
  try {
    const created = await h.call("ada", "POST", "/v1/rooms", settingsBody());
    const id = created.body.id;
    const invite = (await h.call("ada", "POST", room(id, "/invites"), {})).body;
    for (const n of ["bo", "cy", "di", "eve"]) {
      await h.call(n, "POST", `/v1/invites/${invite.token}/accept`);
    }
    // Not enough teams to shuffle.
    assertEquals(
      (await h.call("ada", "POST", room(id, "/teams/shuffle"))).body.code,
      "room.shuffle_needs_teams",
    );
    const t1 = (await h.call("ada", "POST", room(id, "/teams"), {
      name: "Reds",
      color: "#cc0000",
    })).body;
    const t2 = (await h.call("ada", "POST", room(id, "/teams"), {
      name: "Blues",
      color: "blue",
    })).body;
    assertEquals([t1.orderHint, t2.orderHint], [0, 1]);
    assertEquals(
      (await h.call("bo", "POST", room(id, "/teams"), {
        name: "x",
        color: "red",
      })).status,
      403,
    );
    assertEquals(
      (await h.call("ada", "POST", room(id, "/teams"), {
        name: "x",
        color: "not a colour!",
      })).status,
      422,
    );

    // A member moves themselves, not others. Hosts move anyone.
    const self = await h.call(
      "bo",
      "PUT",
      room(id, `/members/${userId("bo")}`),
      {
        teamId: t1.id,
      },
    );
    assertEquals(self.status, 200);
    assertEquals(
      (await h.call("bo", "PUT", room(id, `/members/${userId("cy")}`), {
        teamId: t1.id,
      })).status,
      403,
    );
    assertEquals(
      (await h.call("ada", "PUT", room(id, `/members/${userId("cy")}`), {
        teamId: t2.id,
      })).status,
      200,
    );
    assertEquals(
      (await h.call("bo", "PUT", room(id, `/members/${userId("bo")}`), {
        teamId: "tem_aaaaaaaaaaaaaaaaaaaaaa",
      })).body.code,
      "room.team_not_found",
    );
    // Only the host hands over, accepts trackers, and only members count.
    for (const change of [{ owner: true }, { trackerOverride: true }]) {
      assertEquals(
        (await h.call(
          "bo",
          "PUT",
          room(id, `/members/${userId("bo")}`),
          change,
        ))
          .status,
        403,
      );
    }
    assertEquals(
      (await h.call("ada", "PUT", room(id, `/members/${userId("fay")}`), {
        teamId: t1.id,
      })).body.code,
      "room.member_not_found",
    );

    // A member renames their own team only.
    assertEquals(
      (await h.call("bo", "PATCH", room(id, `/teams/${t1.id}`), {
        name: "Crimson",
      })).body.name,
      "Crimson",
    );
    assertEquals(
      (await h.call("bo", "PATCH", room(id, `/teams/${t2.id}`), {
        name: "Mine",
      })).status,
      403,
    );

    const shuffled = await h.call("ada", "POST", room(id, "/teams/shuffle"));
    assertEquals(shuffled.status, 200);
    const counts = new Map<string, number>();
    for (const m of shuffled.body.members) {
      counts.set(m.teamId, (counts.get(m.teamId) ?? 0) + 1);
    }
    // Five people over two teams: three and two.
    assertEquals([...counts.values()].sort(), [2, 3]);
    assertEquals(counts.size, 2);

    // Deleting a team sends its members back to the tray.
    const gone = await h.call("ada", "DELETE", room(id, `/teams/${t1.id}`));
    assertEquals(gone.status, 200);
    const view = (await h.call("ada", "GET", room(id))).body;
    assertEquals(view.teams.length, 1);
    assert(
      view.members.some((m: { teamId: string | null }) => m.teamId === null),
    );
    assertEquals(
      (await h.call("ada", "DELETE", room(id, `/teams/${t1.id}`))).body.code,
      "room.team_not_found",
    );
  } finally {
    await h.stop();
  }
});

Deno.test("the host hands the room over, or it passes to the first member when the host leaves", async () => {
  const h = await roomHarness();
  try {
    const created = await h.call("ada", "POST", "/v1/rooms", settingsBody());
    const id = created.body.id;
    const invite = (await h.call("ada", "POST", room(id, "/invites"), {})).body;
    for (const n of ["bo", "cy"]) {
      await h.call(n, "POST", `/v1/invites/${invite.token}/accept`);
    }
    const handover = await h.call(
      "ada",
      "PUT",
      room(id, `/members/${userId("cy")}`),
      { owner: true },
    );
    assertEquals(handover.status, 200);
    assertEquals(handover.body.ownerUserId, userId("cy"));
    assertEquals(
      handover.body.members.map((m: { role: string }) => m.role).sort(),
      ["member", "member", "owner"],
    );
    // The old host can no longer change settings.
    assertEquals(
      (await h.call("ada", "PATCH", room(id), { name: "x" })).status,
      403,
    );
    // The new host leaves: the room goes to whoever joined first (ada).
    await h.call("cy", "DELETE", room(id, `/members/${userId("cy")}`));
    const view = (await h.call("ada", "GET", room(id))).body;
    assertEquals(view.ownerUserId, userId("ada"));
    assertEquals(view.members.length, 2);
    // Leaving is not removing others: members cannot remove each other.
    assertEquals(
      (await h.call("bo", "DELETE", room(id, `/members/${userId("ada")}`)))
        .status,
      403,
    );
    // The host removes bo, then leaves: the empty lobby closes.
    assertEquals(
      (await h.call("ada", "DELETE", room(id, `/members/${userId("bo")}`)))
        .status,
      200,
    );
    await h.call("ada", "DELETE", room(id, `/members/${userId("ada")}`));
    const row = h.storage.main.prepare("SELECT status FROM rooms WHERE id = ?")
      .get(id) as { status: string };
    assertEquals(row.status, "archived");
  } finally {
    await h.stop();
  }
});

Deno.test("deleted accounts leave their lobbies and hand them on", async () => {
  const h = await roomHarness();
  try {
    const a = (await h.call("ada", "POST", "/v1/rooms", settingsBody())).body;
    const invite = (await h.call("ada", "POST", room(a.id, "/invites"), {}))
      .body;
    await h.call("bo", "POST", `/v1/invites/${invite.token}/accept`);
    assertEquals(h.rooms.leaveLobbies(userId("ada")), 1);
    const view = (await h.call("bo", "GET", room(a.id))).body;
    assertEquals(view.ownerUserId, userId("bo"));
    assertEquals(
      (await h.call("bo", "GET", `/v1/invites/${invite.token}`)).status,
      404,
    );
    assertEquals(h.rooms.leaveLobbies(userId("ada")), 0);
  } finally {
    await h.stop();
  }
});

Deno.test("readiness shows blockers until everyone is placed and ready", async () => {
  const h = await roomHarness();
  try {
    const created = await h.call("ada", "POST", "/v1/rooms", settingsBody());
    const id = created.body.id;
    const rows = (r: { body: { readiness: { rows: unknown[] } } }) =>
      r.body.readiness.rows as {
        id: string;
        status: string;
        reason?: string;
        userId?: string;
      }[];
    const first = await h.call("ada", "GET", room(id));
    assertEquals(first.body.readiness.canStart, false);
    assertEquals(
      rows(first).find((r) => r.id === "teams")?.reason,
      "unassigned",
    );
    assertEquals(
      rows(first).find((r) => r.id === "base_unlock")?.status,
      "ok",
    );

    const ready = await h.call("ada", "PUT", room(id, "/readiness"), {
      ready: true,
      report: { ...goodReport(), location: "denied" },
    });
    const location = rows(ready).find((r) => r.id === "location");
    assertEquals([location?.status, location?.reason], ["blocked", "denied"]);
    // The host can accept an external tracker, which is recorded.
    const override = await h.call(
      "ada",
      "PUT",
      room(id, `/members/${userId("ada")}`),
      { trackerOverride: true },
    );
    assertEquals(
      rows(override).find((r) => r.id === "location")?.reason,
      "tracker_override",
    );
    assertEquals(override.body.members[0].trackerOverride, true);

    // Reports are private to the member and the host.
    const invite = (await h.call("ada", "POST", room(id, "/invites"), {})).body;
    await h.call("bo", "POST", `/v1/invites/${invite.token}/accept`);
    await h.call("bo", "PUT", room(id, "/readiness"), {
      ready: true,
      report: goodReport(),
    });
    const asBo = (await h.call("bo", "GET", room(id))).body;
    const seen = Object.fromEntries(
      asBo.members.map((m: { userId: string; report: unknown }) => [
        m.userId,
        m.report,
      ]),
    );
    assertEquals(seen[userId("ada")], null);
    assertNotEquals(seen[userId("bo")], null);
    const asAda = (await h.call("ada", "GET", room(id))).body;
    assertEquals(
      asAda.members.every((m: { report: unknown }) => m.report !== null),
      true,
    );
    // A bad report is a validation error.
    const bad = await h.call("bo", "PUT", room(id, "/readiness"), {
      ready: true,
      report: { client: "native" },
    });
    assertEquals(bad.status, 422);
  } finally {
    await h.stop();
  }
});

Deno.test("start: blockers, entitlements, the hiding order and the game row", async () => {
  const h = await roomHarness();
  try {
    const { roomId, teamA, teamB } = await readyRoom(h);
    const start = (body: object = { confirmed: true }) =>
      h.call("ada", "POST", room(roomId, "/start"), body);

    // The host confirms. Members cannot start.
    assertEquals(
      (await h.call("bo", "POST", room(roomId, "/start"), { confirmed: true }))
        .status,
      403,
    );
    assertEquals((await start({})).status, 422);

    // Someone who is not ready blocks, with the check named.
    await h.call("cy", "PUT", room(roomId, "/readiness"), {
      ready: false,
      report: goodReport(),
    });
    const blocked = await start();
    assertEquals(blocked.status, 409);
    assertEquals(blocked.body.code, "room.start_blocked");
    assertEquals(blocked.body.params.checks, "ready");
    // Nothing happened.
    assertEquals(h.storage.main.prepare("SELECT 1 FROM games").all().length, 0);
    await h.call("cy", "PUT", room(roomId, "/readiness"), {
      ready: true,
      report: goodReport(),
    });

    // Entitlements are read again at start: revoke the base game of everyone.
    for (const n of NAMES) h.entitlements.revoke(userId(n), "base", "test");
    const locked = await start();
    assertEquals(locked.status, 403);
    assertEquals(locked.body.code, "auth.entitlement_required");
    assertEquals(locked.body.params.entitlement, "base");
    // One member with the base game is enough, and the host need not have it.
    h.entitlements.grant(userId("di"), "base", "admin", "test");

    const started = await start();
    assertEquals(started.status, 200);
    assertEquals(started.body.roomId, roomId);
    const order = started.body.hidingOrder as string[];
    assertEquals([...order].sort(), [teamA, teamB].sort());

    // The game row, the sealed seed and the event.
    const game = h.storage.main.prepare("SELECT * FROM games WHERE id = ?").get(
      roomId,
    ) as Record<string, unknown>;
    assertEquals(game["seed_commitment"], started.body.seedCommitment);
    assertEquals(game["rules_version"], "1.0.0");
    assertEquals(JSON.parse(game["hiding_order_json"] as string), order);
    assertEquals(
      h.storage.main.prepare("SELECT status FROM rooms WHERE id = ?").get(
        roomId,
      ),
      { status: "started" },
    );
    assertEquals(gameEventTypes(h.storage.main, roomId), ["GameStarted"]);

    // The order is the audited shuffle of the seed, and the seed matches the
    // commitment.
    const seed = (await h.rooms.revealSeed(roomId))!;
    assert(verifyReveal(started.body.seedCommitment, seed));
    assertEquals(commitSeed(seed), started.body.seedCommitment);
    assertEquals(
      new Rng(seed).stream("hiding_order", 0).shuffle([teamA, teamB]),
      order,
    );
    // Wrong game id or key cannot open it.
    assertEquals(await h.rooms.revealSeed("rom_other"), null);

    // The actor is in progress with the first team hiding.
    const actor = (await h.runtime.actor(roomId))!;
    const state = actor.state as unknown as {
      status: string;
      hiderTeamId: string;
      hidingOrder: string[];
    };
    assertEquals(state.status, "in_progress");
    assertEquals(state.hiderTeamId, order[0]);
    assertEquals(state.hidingOrder, order);

    // Everyone sees the same public facts, and nobody sees the seed.
    for (const n of ["ada", "bo", "cy", "di"]) {
      const view = (await h.call(n, "GET", room(roomId))).body;
      assertEquals(view.status, "started");
      assertEquals(view.game.hidingOrder, order);
      assertEquals(view.game.seedCommitment, started.body.seedCommitment);
      assertEquals(view.readiness, null);
      assert(!JSON.stringify(view).includes(seedToHex(seed)));
    }

    // A started room is closed to changes and to joins.
    for (
      const [method, path, body] of [
        ["PATCH", room(roomId), { name: "x" }],
        ["DELETE", room(roomId), undefined],
        ["POST", room(roomId, "/start"), { confirmed: true }],
        ["POST", room(roomId, "/invites"), {}],
        ["POST", room(roomId, "/teams"), { name: "x", color: "red" }],
        ["PUT", room(roomId, "/readiness"), {
          ready: true,
          report: goodReport(),
        }],
        ["DELETE", room(roomId, `/members/${userId("bo")}`), undefined],
      ] as const
    ) {
      const r = await h.call("ada", method, path, body);
      assertEquals(
        [method, path, r.status, r.body.code],
        [method, path, 409, "room.already_started"],
      );
    }
    const joinLate = await h.call(
      "eve",
      "POST",
      `/v1/invites/${"x".repeat(30)}/accept`,
    );
    assertEquals(joinLate.status, 404);
  } finally {
    await h.stop();
  }
});

Deno.test("start without a member removes them and starts the rest", async () => {
  const h = await roomHarness();
  try {
    const { roomId } = await readyRoom(h);
    // di is not ready; cy is alone on team B with them gone? No: cy stays.
    await h.call("di", "PUT", room(roomId, "/readiness"), {
      ready: false,
      report: goodReport(),
    });
    const body = (without: string[]) => ({ confirmed: true, without });
    const blocked = await h.call(
      "ada",
      "POST",
      room(roomId, "/start"),
      body([]),
    );
    assertEquals(blocked.status, 409);
    assertEquals(
      (await h.call(
        "ada",
        "POST",
        room(roomId, "/start"),
        body([userId("ada")]),
      ))
        .body.code,
      "room.member_not_found",
    );
    assertEquals(
      (await h.call(
        "ada",
        "POST",
        room(roomId, "/start"),
        body([userId("eve")]),
      ))
        .body.code,
      "room.member_not_found",
    );
    const ok = await h.call(
      "ada",
      "POST",
      room(roomId, "/start"),
      body([userId("di")]),
    );
    assertEquals(ok.status, 200);
    // di is out of the room and out of the game.
    assertEquals((await h.call("di", "GET", room(roomId))).status, 403);
    const roster = await h.runtime.actor(roomId).then((a) =>
      (a!.state as unknown as {
        config: { roster: { members: { id: string }[] } };
      }).config.roster.members.length
    );
    assertEquals(roster, 3);
    assertEquals(await h.catchup.gameRoles(userId("di"), roomId), null);
  } finally {
    await h.stop();
  }
});

Deno.test("start refuses a game of one team, and empty teams do not play", async () => {
  const h = await roomHarness();
  try {
    const created = await h.call("ada", "POST", "/v1/rooms", settingsBody());
    const id = created.body.id;
    const t = (await h.call("ada", "POST", room(id, "/teams"), {
      name: "Solo",
      color: "red",
    })).body;
    await h.call("ada", "PUT", room(id, `/members/${userId("ada")}`), {
      teamId: t.id,
    });
    await h.call("ada", "PUT", room(id, "/readiness"), {
      ready: true,
      report: goodReport(),
    });
    const one = await h.call("ada", "POST", room(id, "/start"), {
      confirmed: true,
    });
    assertEquals(one.body.code, "room.start_blocked");
    assertEquals(one.body.params.checks, "teams");

    // An empty second team does not count either.
    await h.call("ada", "POST", room(id, "/teams"), {
      name: "Empty",
      color: "blue",
    });
    const still = await h.call("ada", "GET", room(id));
    assertEquals(
      still.body.readiness.rows.find((r: { id: string }) => r.id === "teams")
        .reason,
      "not_enough_teams",
    );
  } finally {
    await h.stop();
  }
});

Deno.test("a schedule in the past or a missing map blocks the start", async () => {
  const h = await roomHarness();
  try {
    const { roomId } = await readyRoom(h);
    // The first game day ends before now.
    h.sim.clock.set(Temporal.Instant.from("2026-12-24T21:00:01+01:00"));
    const late = await h.call("ada", "GET", room(roomId));
    const schedule = late.body.readiness.rows.find((r: { id: string }) =>
      r.id === "schedule"
    );
    assertEquals([schedule.status, schedule.reason], [
      "blocked",
      "schedule_in_past",
    ]);
    const blocked = await h.call("ada", "POST", room(roomId, "/start"), {
      confirmed: true,
    });
    assertEquals(blocked.body.params.checks, "schedule");

    // The host fixes the schedule; the map goes back to draft.
    await h.call("ada", "PATCH", room(roomId), {
      schedule: { days: [], hardOutAt: null, hardOutRunPolicy: "void_run" },
    });
    h.storage.main.prepare(
      "UPDATE player_map_versions SET status = 'draft' WHERE id = ?",
    ).run(MAP);
    const unpublished = await h.call("ada", "GET", room(roomId));
    const map = unpublished.body.readiness.rows.find((r: { id: string }) =>
      r.id === "map"
    );
    assertEquals([map.status, map.reason], ["blocked", "not_published"]);
  } finally {
    await h.stop();
  }
});

Deno.test("the realtime membership and game roles come from the room", async () => {
  const h = await roomHarness();
  try {
    const { roomId, teamA, teamB } = await readyRoom(h);
    // Before the start there is no game to join.
    assertEquals(await h.catchup.gameRoles(userId("ada"), roomId), null);
    const view = (await h.call("ada", "GET", room(roomId))).body;
    const membership = (name: string) =>
      view.members.find((m: { userId: string }) => m.userId === userId(name))
        .membershipId;
    assertEquals(
      h.rooms.membershipOf(roomId, userId("ada")),
      membership("ada"),
    );
    assertEquals(view.viewer.membershipId, membership("ada"));
    assertEquals(h.rooms.membershipOf(roomId, userId("eve")), undefined);
    assertEquals(h.rooms.roleOf(userId("ada"), roomId), "owner");
    assertEquals(h.rooms.roleOf(userId("bo"), roomId), "member");
    assertEquals(h.rooms.roleOf(userId("eve"), roomId), null);

    const started = await h.call("ada", "POST", room(roomId, "/start"), {
      confirmed: true,
    });
    const hiding = started.body.hidingOrder[0];
    const hiders = hiding === teamA ? ["ada", "bo"] : ["cy", "di"];
    const seekers = hiding === teamA ? ["cy", "di"] : ["ada", "bo"];
    assert([teamA, teamB].includes(hiding));
    for (const n of hiders) {
      assertEquals(await h.catchup.gameRoles(userId(n), roomId), {
        member: true,
        currentHider: true,
        currentSeeker: false,
      });
    }
    for (const n of seekers) {
      assertEquals(await h.catchup.gameRoles(userId(n), roomId), {
        member: true,
        currentHider: false,
        currentSeeker: true,
      });
    }
    assertEquals(await h.catchup.gameRoles(userId("eve"), roomId), null);
    // The stream pages are the member's own: GameStarted is public.
    const page = await h.catchup.page({
      userId: userId("cy"),
      gameId: roomId,
      stream: seekers.includes("cy") ? "seeker_side" : "hider_team",
      from: 0,
      limit: 10,
    });
    assertEquals(page.items.map((i) => i.type), ["GameStarted"]);
  } finally {
    await h.stop();
  }
});

Deno.test("a start that died after the game row is finished on boot", async () => {
  let failures = 1;
  const h = await roomHarness({
    room: {
      games: {
        submit: (_id, _request) => {
          if (failures-- > 0) return Promise.reject(new Error("crash"));
          return flaky!.submit(_id, _request);
        },
      },
    },
  });
  // The real starter, for the second try.
  const { runtimeStarter } = await import("./game.ts");
  const flaky = runtimeStarter(h.runtime as never);
  try {
    const { roomId } = await readyRoom(h);
    // The actor is down: the host gets a 500 and the room is half started.
    const crashed = await h.call("ada", "POST", room(roomId, "/start"), {
      confirmed: true,
    });
    assertEquals(crashed.status, 500);
    // The game row is there, the event is not.
    assertEquals(
      h.storage.main.prepare("SELECT status FROM rooms WHERE id = ?").get(
        roomId,
      ),
      { status: "started" },
    );
    assertEquals(gameEventTypes(h.storage.main, roomId), []);
    assertEquals(await h.rooms.resumeStarts(), 1);
    assertEquals(gameEventTypes(h.storage.main, roomId), ["GameStarted"]);
    // Nothing left to do, and a repeat changes nothing.
    assertEquals(await h.rooms.resumeStarts(), 0);
    const view = (await h.call("bo", "GET", room(roomId))).body;
    assertEquals(view.game.hidingOrder.length, 2);
  } finally {
    await h.stop();
  }
});

Deno.test("entitlements revoked later do not touch a running game", async () => {
  const h = await roomHarness();
  try {
    const { roomId } = await readyRoom(h);
    const ok = await h.call("ada", "POST", room(roomId, "/start"), {
      confirmed: true,
    });
    assertEquals(ok.status, 200);
    for (const n of NAMES) h.entitlements.revoke(userId(n), "base", "test");
    assertEquals((await h.call("bo", "GET", room(roomId))).status, 200);
    assertEquals(
      (await h.catchup.gameRoles(userId("bo"), roomId))?.member,
      true,
    );
  } finally {
    await h.stop();
  }
});
