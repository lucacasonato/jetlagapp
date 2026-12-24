// Canary coverage for room data (TEST-02, 05 §11.3). A room holds three things
// no seeker may see before their time: the RNG seed (until the game ends),
// the invite secrets (only whoever made the invite has them) and the sealed
// seed bytes. The hiding order and the team assignment are public by design:
// 03 §4.4 reveals the order at start, and teams are on every member's board.
// So there are no hider-only values in a lobby; this test pins down exactly
// which things are secret and that they stay in the one response that carries
// them.
import { assert, assertEquals } from "@std/assert";
import { seedToHex } from "@jetlag/rules";
import { base64urlEncode } from "../drivers/push-crypto.ts";
import type { Canary } from "../canary/canaries.ts";
import { findLeaks } from "../canary/search.ts";
import type { Observation } from "../canary/world.ts";
import {
  goodReport,
  NAMES,
  readyRoom,
  roomHarness,
  userId,
} from "./testing.ts";

const room = (id: string, rest = "") => `/v1/rooms/${id}${rest}`;

Deno.test("canary: the seed and the invite secrets stay out of every other response", async () => {
  const h = await roomHarness();
  try {
    const { roomId } = await readyRoom(h);

    // A second invite by bo, and a code lookup by eve, so that invite
    // secrets travel through every route that takes them.
    const adaInvite =
      (await h.call("ada", "POST", room(roomId, "/invites"), {}))
        .body;
    const boInvite = (await h.call("bo", "POST", room(roomId, "/invites"), {}))
      .body;
    await h.call("eve", "GET", `/v1/invites/${boInvite.code}`);
    await h.call("eve", "GET", `/v1/invites/${boInvite.token}`);
    await h.call("fay", "POST", `/v1/invites/${boInvite.token}/accept`);
    await h.call("fay", "DELETE", room(roomId, `/members/${userId("fay")}`));

    // Before the start there is no order in any view.
    for (const name of ["ada", "bo", "cy", "di"]) {
      const view = (await h.call(name, "GET", room(roomId))).body;
      assertEquals(view.game, null);
      assert(!JSON.stringify(view).includes("hidingOrder"));
    }

    const started = await h.call("ada", "POST", room(roomId, "/start"), {
      confirmed: true,
    });
    assertEquals(started.status, 200);
    const seed = (await h.rooms.revealSeed(roomId))!;
    const sealed = h.storage.main.prepare(
      "SELECT seed FROM games WHERE id = ?",
    ).get(roomId) as { seed: Uint8Array };

    // Everyone reads everything a member can read, after the start too.
    for (const name of NAMES) {
      await h.call(name, "GET", "/v1/rooms");
      await h.call(name, "GET", room(roomId));
      await h.call(name, "GET", room(roomId, "/invites"));
      await h.call(name, "PUT", room(roomId, "/readiness"), {
        ready: true,
        report: goodReport(),
      });
      await h.call(name, "POST", room(roomId, "/start"), { confirmed: true });
      await h.call(name, "GET", `/v1/invites/${adaInvite.token}`);
    }
    const observations: Observation[] = h.transcript.map((t) => ({
      user: (t.user ?? "ada") as Observation["user"],
      channel: "http",
      stream: "none",
      label: t.label,
      text: t.text,
      facts: new Set<string>(),
    }));
    // The stream pages of the started game, every stream, for every member.
    for (const name of NAMES) {
      for (
        const stream of [
          "hider_team",
          "seeker_side",
          "spectator",
          `user_private:${
            (await h.call(name, "GET", room(roomId))).body?.viewer
              ?.membershipId
          }`,
        ]
      ) {
        try {
          const page = await h.catchup.page({
            userId: userId(name),
            gameId: roomId,
            stream,
            from: 0,
            limit: 100,
          });
          observations.push({
            user: name as Observation["user"],
            channel: "http",
            stream,
            label: `page ${stream}`,
            text: JSON.stringify(page),
            facts: new Set<string>(),
          });
        } catch {
          // Not this member's stream: nothing was served.
        }
      }
    }
    // The event log and the stream tables hold nothing of the seed either.
    for (
      const [table, column] of [
        ["game_events", "payload_json"],
        ["game_stream_events", "payload_json"],
      ] as const
    ) {
      const rows = h.storage.main.prepare(
        `SELECT ${column} AS text FROM ${table}`,
      )
        .all() as { text: string }[];
      for (const row of rows) {
        observations.push({
          user: "ada",
          channel: "http",
          stream: "none",
          label: table,
          text: row.text,
          facts: new Set<string>(),
        });
      }
    }
    assert(observations.length > 40, "the search saw plenty");

    const canaries: Canary[] = [
      {
        id: "room.seed",
        what: "the RNG seed of the game, before the game ends",
        run: 0,
        needles: [
          seedToHex(seed),
          base64urlEncode(seed),
          new TextDecoder("latin1").decode(seed),
        ],
      },
      {
        id: "room.sealed_seed",
        what: "the sealed seed as it is stored",
        run: 0,
        needles: [base64urlEncode(sealed.seed)],
      },
      {
        id: "invite.ada",
        what: "the link token and join code of ada's invite",
        run: 0,
        needles: [
          adaInvite.token,
          adaInvite.code,
          adaInvite.code.replace("-", ""),
        ],
        owner: "ada",
      },
      {
        id: "invite.bo",
        what: "the link token and join code of bo's invite",
        run: 0,
        needles: [
          boInvite.token,
          boInvite.code,
          boInvite.code.replace("-", ""),
        ],
        owner: "bo",
      },
    ];
    // The suite finds a planted leak: the creator's own response is the only
    // place the secrets are allowed.
    const own = observations.filter((o) =>
      o.label.startsWith("POST ") && o.text.includes(adaInvite.token)
    );
    assertEquals(own.length, 1);
    assertEquals(
      findLeaks(
        [{ ...own[0]!, user: "cy" }],
        canaries,
      ).length > 0,
      true,
      "a secret in someone else's response is a leak",
    );
    assertEquals(findLeaks(observations, canaries), []);
  } finally {
    await h.stop();
  }
});
