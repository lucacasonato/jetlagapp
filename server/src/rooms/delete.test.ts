// Deleting a lobby and leaving one, end to end: who may, what a started game
// says, what members and a late joiner read afterwards.
import { assertEquals } from "@std/assert";
import {
  readyRoom,
  type RoomHarness,
  roomHarness,
  settingsBody,
  userId,
} from "./testing.ts";

const room = (id: string, rest = "") => `/v1/rooms/${id}${rest}`;

/** A lobby of `ada` with the others joined through an invite. */
async function lobbyWith(
  h: RoomHarness,
  others: string[],
): Promise<{ roomId: string }> {
  const created = await h.call("ada", "POST", "/v1/rooms", settingsBody());
  const roomId = created.body.id as string;
  const invite = (await h.call("ada", "POST", room(roomId, "/invites"), {}))
    .body;
  for (const name of others) {
    const joined = await h.call(
      name,
      "POST",
      `/v1/invites/${invite.token}/accept`,
    );
    assertEquals(joined.status, 200);
  }
  return { roomId };
}

Deno.test("only the host deletes a lobby, and it is gone for everyone after", async () => {
  const h = await roomHarness();
  try {
    const { roomId } = await lobbyWith(h, ["bo"]);

    // A member and a stranger cannot delete it. Nothing changes.
    const member = await h.call("bo", "DELETE", room(roomId));
    assertEquals([member.status, member.body.code], [403, "auth.forbidden"]);
    const stranger = await h.call("eve", "DELETE", room(roomId));
    assertEquals([stranger.status, stranger.body.code], [
      403,
      "auth.forbidden",
    ]);
    assertEquals((await h.call(null, "DELETE", room(roomId))).status, 401);
    assertEquals((await h.call("bo", "GET", room(roomId))).status, 200);

    const invite = (await h.call("ada", "POST", room(roomId, "/invites"), {}))
      .body;

    // The host deletes it.
    const deleted = await h.call("ada", "DELETE", room(roomId));
    assertEquals(deleted.status, 200);
    assertEquals(deleted.body.roomId, roomId);

    // The tombstone stays: archived, with no game.
    const row = h.storage.main.prepare("SELECT status FROM rooms WHERE id = ?")
      .get(roomId) as { status: string };
    assertEquals(row.status, "archived");
    assertEquals(
      h.storage.main.prepare("SELECT 1 FROM games WHERE id = ?").all(roomId)
        .length,
      0,
    );

    // The lobby's live read tells every member it is gone, the host included.
    for (const name of ["ada", "bo"]) {
      const read = await h.call(name, "GET", room(roomId));
      assertEquals([name, read.status, read.body.code], [
        name,
        410,
        "room.deleted",
      ]);
    }
    // It leaves both lists, and nothing in it changes any more.
    for (const name of ["ada", "bo"]) {
      assertEquals((await h.call(name, "GET", "/v1/rooms")).body.items, []);
    }
    assertEquals(
      (await h.call("ada", "PATCH", room(roomId), { name: "x" })).status,
      409,
    );
    assertEquals(
      (await h.call("ada", "DELETE", room(roomId))).body.code,
      "room.already_started",
    );

    // A link or a code that is still alive says why it does not open.
    for (const way of [invite.token, invite.code]) {
      const preview = await h.call("cy", "GET", `/v1/invites/${way}`);
      assertEquals([preview.status, preview.body.code], [410, "room.deleted"]);
      const accept = await h.call("cy", "POST", `/v1/invites/${way}/accept`);
      assertEquals([accept.status, accept.body.code], [410, "room.deleted"]);
    }
    assertEquals((await h.call("cy", "GET", room(roomId))).status, 403);
  } finally {
    await h.stop();
  }
});

Deno.test("a game that has started cannot be deleted", async () => {
  const h = await roomHarness();
  try {
    const { roomId } = await readyRoom(h);
    const started = await h.call("ada", "POST", room(roomId, "/start"), {
      confirmed: true,
    });
    assertEquals(started.status, 200);

    // The host is refused because the game started.
    const host = await h.call("ada", "DELETE", room(roomId));
    assertEquals([host.status, host.body.code], [409, "room.already_started"]);
    // A member is refused as well, for not being the host.
    assertEquals((await h.call("bo", "DELETE", room(roomId))).status, 403);

    // Nothing changed: the room is still started and readable.
    const view = await h.call("ada", "GET", room(roomId));
    assertEquals(view.status, 200);
    assertEquals(view.body.status, "started");
  } finally {
    await h.stop();
  }
});

Deno.test("a member leaves a lobby and the room carries on without them", async () => {
  const h = await roomHarness();
  try {
    const { roomId } = await lobbyWith(h, ["bo", "cy"]);

    const left = await h.call(
      "bo",
      "DELETE",
      room(roomId, `/members/${userId("bo")}`),
    );
    assertEquals(left.status, 200);
    // They no longer read it, and it leaves their list.
    assertEquals((await h.call("bo", "GET", room(roomId))).status, 403);
    assertEquals((await h.call("bo", "GET", "/v1/rooms")).body.items, []);
    // The others still have it, one player fewer.
    const view = (await h.call("ada", "GET", room(roomId))).body;
    assertEquals(view.status, "lobby");
    assertEquals(
      view.members.map((m: { userId: string }) => m.userId).sort(),
      [userId("ada"), userId("cy")].sort(),
    );
    // Nobody else can make a member leave, and leaving twice is refused.
    assertEquals(
      (await h.call("eve", "DELETE", room(roomId, `/members/${userId("cy")}`)))
        .status,
      403,
    );
    assertEquals(
      (await h.call("bo", "DELETE", room(roomId, `/members/${userId("bo")}`)))
        .status,
      403,
    );
    // They can come back with a link while the room is a lobby.
    const invite = (await h.call("ada", "POST", room(roomId, "/invites"), {}))
      .body;
    const back = await h.call(
      "bo",
      "POST",
      `/v1/invites/${invite.token}/accept`,
    );
    assertEquals(back.status, 200);
  } finally {
    await h.stop();
  }
});
