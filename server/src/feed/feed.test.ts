// The feed through HTTP and realtime, on the real play machine. The privacy
// tests plant sentinels in everything the hider team writes and search every
// byte seekers and spectators can get (05 §11.3).
import { assert, assertEquals } from "@std/assert";
import { type FeedHarness, feedHarness, GAME } from "./testing.ts";

const SECRET_TEXT = "SECRET meet at Hauptbahnhof platform 4";
const SECRET_PIN = { lat: 47.377123, lon: 8.540987 };
const SENTINELS = ["SECRET", "Hauptbahnhof", "47.377123", "8.540987"];

async function game(): Promise<FeedHarness> {
  const h = await feedHarness();
  await h.start();
  return h;
}

const post = (
  h: FeedHarness,
  name: string,
  channel: string,
  body: unknown,
  extra: Record<string, unknown> = {},
) =>
  h.call(name, "POST", `/v1/games/${GAME}/feed/messages`, {
    channel,
    body,
    ...extra,
  });

const code = (res: { body: { code?: string } }) => res.body.code;

Deno.test("channels: what each member can read", async () => {
  const h = await game();
  const ids = async (name: string) =>
    (await h.call(name, "GET", `/v1/games/${GAME}/feed/channels`)).body
      .channels.map((c: { id: string }) => c.id);
  assertEquals(await ids("ada"), ["everyone", "team:team_a"]);
  assertEquals(await ids("cy"), ["everyone", "seekers", "team:team_b"]);
  assertEquals(await ids("eve"), ["everyone"]);
  const eve = await h.call("eve", "GET", `/v1/games/${GAME}/feed/channels`);
  assertEquals(eve.body.channels[0].canPost, false);
  // A stranger is not in the game.
  h.verifier.add("zed");
  assertEquals(
    (await h.call("zed", "GET", `/v1/games/${GAME}/feed/channels`)).status,
    403,
  );
  assertEquals(
    (await h.call(null, "GET", `/v1/games/${GAME}/feed/channels`)).status,
    401,
  );
  await h.stop();
});

Deno.test("text goes through the markdown subset", async () => {
  const h = await game();
  const ok = await post(h, "cy", "everyone", {
    kind: "text",
    text: "**go** to [the map](https://example.com/m)",
  });
  assertEquals(ok.status, 200, ok.text);
  const [m] = await h.history("di", "everyone");
  assertEquals(m!.body!.kind, "text");
  assertEquals(m!.id, ok.body.messageId);
  assertEquals(
    m!.body?.kind === "text" && m!.body.blocks[0]!.t,
    "p",
  );

  const html = await post(h, "cy", "everyone", {
    kind: "text",
    text: "<img src=x onerror=alert(1)>",
  });
  assertEquals(html.status, 422);
  assertEquals(code(html), "feed.text_html");
  const link = await post(h, "cy", "everyone", {
    kind: "text",
    text: "[x](javascript:alert(1))",
  });
  assertEquals(code(link), "feed.link_unsafe");
  assertEquals((await h.history("cy", "everyone")).length, 1);
  await h.stop();
});

Deno.test("a retry with the same Idempotency-Key posts once", async () => {
  const h = await game();
  const send = () =>
    h.app.handler(
      new Request(`http://localhost/v1/games/${GAME}/feed/messages`, {
        method: "POST",
        headers: {
          authorization: "Bearer tok-cy",
          "idempotency-key": "01924f4e-0000-7000-8000-00000000abcd",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          channel: "everyone",
          body: { kind: "text", text: "once" },
        }),
      }),
    );
  const [a, b] = [await send(), await send()];
  assertEquals(a.status, 200);
  assertEquals(b.status, 200);
  assertEquals((await a.json()).messageId, (await b.json()).messageId);
  assertEquals((await h.history("cy", "everyone")).length, 1);
  await h.stop();
});

Deno.test("feed writes answer a repeated key from the game's own record", async () => {
  const h = await game();
  const base = `/v1/games/${GAME}/feed`;
  const events = () =>
    (h.storage.main.prepare("SELECT count(*) AS n FROM game_events").get() as {
      n: number;
    }).n;
  // Sends the write, waits a minute, sends it again: the same answer, marked
  // as a repeat, with the first receipt time and no new events.
  const twice = async (
    name: string,
    method: string,
    path: string,
    body?: unknown,
  ) => {
    const key = h.nextKey();
    const first = await h.send(name, method, path, key, body);
    assertEquals(first.status, 200, first.text);
    assertEquals(first.replayed, false);
    const before = events();
    h.sim.advance(Temporal.Duration.from({ minutes: 1 }));
    const again = await h.send(name, method, path, key, body);
    assertEquals(again.status, 200, again.text);
    assertEquals(again.replayed, true, path);
    assertEquals(again.body, first.body);
    assertEquals(events(), before);
    return first.body;
  };

  const posted = await twice("cy", "POST", `${base}/messages`, {
    channel: "everyone",
    body: { kind: "text", text: "once" },
  });
  const message = `${base}/messages/${posted.messageId}`;
  await twice("cy", "PATCH", message, { text: "twice" });
  await twice("di", "PUT", `${message}/reaction`, {
    emoji: "🔥",
    active: true,
  });
  await twice("di", "POST", `${base}/read`, {
    channel: "everyone",
    upTo: posted.messageId,
  });
  const file = h.mediaFor("cy");
  h.storage.main.prepare(
    "UPDATE media_objects SET mime = 'audio/mp4' WHERE id = ?",
  ).run(file);
  const voice = await post(h, "cy", "everyone", {
    kind: "voice",
    mediaId: file,
    duration: "PT12S",
  });
  await twice(
    "di",
    "POST",
    `${base}/messages/${voice.body.messageId}/played`,
  );
  await twice("cy", "DELETE", message);
  assertEquals((await h.history("di", "everyone")).length, 2);

  // A refusal is repeated too, even when the clock has moved past what
  // would make it succeed or fail.
  const late = h.nextKey();
  const fresh = await h.say("cy", "everyone", "late");
  h.sim.advance(Temporal.Duration.from({ minutes: 6 }));
  const path = `${base}/messages/${fresh}`;
  const refused = await h.send("cy", "PATCH", path, late, { text: "x" });
  assertEquals(code(refused), "feed.edit_window_over");
  const refusedAgain = await h.send("cy", "PATCH", path, late, { text: "x" });
  assertEquals(refusedAgain.status, refused.status);
  // The request id belongs to each request, the rest is the first answer.
  assertEquals(
    { ...refusedAgain.body, requestId: null },
    { ...refused.body, requestId: null },
  );
  assertEquals(refusedAgain.replayed, true);

  // The shared store never held any of it.
  assertEquals(h.idempotency.size, 0);
  await h.stop();
});

Deno.test("hider-team chat never reaches seekers, spectators or their history", async () => {
  const h = await game();
  const sockets = {
    cy: await h.connect("cy"),
    di: await h.connect("di"),
    eve: await h.connect("eve"),
    bo: await h.connect("bo"),
  };

  const text = await post(h, "ada", "team:team_a", {
    kind: "text",
    text: SECRET_TEXT,
  });
  assertEquals(text.status, 200, text.text);
  const pin = await post(h, "ada", "team:team_a", {
    kind: "location",
    point: SECRET_PIN,
    label: "Hauptbahnhof",
  });
  assertEquals(pin.status, 200, pin.text);
  const reaction = await h.call(
    "bo",
    "PUT",
    `/v1/games/${GAME}/feed/messages/${text.body.messageId}/reaction`,
    { emoji: "👀", active: true },
  );
  assertEquals(reaction.status, 200);
  await h.call(
    "ada",
    "PATCH",
    `/v1/games/${GAME}/feed/messages/${text.body.messageId}`,
    { text: `${SECRET_TEXT}, exit 2` },
  );
  const voice = await h.mediaFor("ada");
  await post(h, "ada", "team:team_a", {
    kind: "media",
    mediaIds: [voice],
    caption: "SECRET photo",
  });

  // Realtime: the team's own socket gets it, nobody else gets a byte.
  const hider = sockets.bo.raw.join("\n");
  for (const secret of SENTINELS) assert(hider.includes(secret), secret);
  for (const name of ["cy", "di", "eve"] as const) {
    const all = sockets[name].raw.join("\n");
    for (const secret of SENTINELS) {
      assert(!all.includes(secret), `${secret} reached ${name}'s socket`);
    }
    // And no frame at all: the number of events says nothing either.
    assertEquals(sockets[name].frames.filter((f) => f.t === "ev").length, 0);
  }

  // HTTP: history, channel list and catch-up pages.
  for (const name of ["cy", "di", "eve"]) {
    for (const channel of ["team:team_a", "everyone", "seekers"]) {
      const res = await h.call(
        name,
        "GET",
        `/v1/games/${GAME}/feed?channel=${
          encodeURIComponent(channel)
        }&limit=200`,
      );
      for (const secret of SENTINELS) {
        assert(!res.text.includes(secret), `${secret} in ${name}/${channel}`);
      }
    }
    const channels = await h.call(
      name,
      "GET",
      `/v1/games/${GAME}/feed/channels`,
    );
    assert(!channels.text.includes("team_a"));
  }
  for (
    const [name, stream] of [
      ["cy", "seeker_side"],
      ["di", "seeker_side"],
      ["eve", "spectator"],
    ] as const
  ) {
    const res = await h.call(
      name,
      "GET",
      `/v1/games/${GAME}/streams/${stream}?from=0`,
    );
    assertEquals(res.status, 200);
    for (const secret of SENTINELS) assert(!res.text.includes(secret));
  }
  // Another member's private stream is not theirs to read.
  const foreign = await h.call(
    "cy",
    "GET",
    `/v1/games/${GAME}/streams/user_private:ada?from=0`,
  );
  assertEquals(foreign.status, 403);

  // Control: the team reads all of it, edit included.
  const mine = await h.history("bo", "team:team_a");
  assertEquals(mine.length, 3);
  const edited = mine.find((m) => m.id === text.body.messageId)!;
  assert(edited.editedAt !== null);
  assertEquals(edited.reactions, [{ emoji: "👀", by: ["bo"] }]);
  // A seeker cannot even ask for the channel.
  const asked = await h.history("cy", "team:team_a");
  assertEquals(asked, []);
  await h.stop();
});

Deno.test("the hider's location pin stays in the team chat", async () => {
  const h = await game();
  const pin = { kind: "location", point: SECRET_PIN, label: "here" };
  const open = await post(h, "ada", "everyone", pin);
  assertEquals(open.status, 409);
  assertEquals(code(open), "feed.hider_location_private");
  assertEquals((await post(h, "ada", "team:team_a", pin)).status, 200);
  // Seekers may share theirs with everyone.
  assertEquals((await post(h, "cy", "everyone", pin)).status, 200);
  // The hider cannot slip into the Seekers channel or a seeker team.
  assertEquals(
    code(await post(h, "ada", "seekers", { kind: "text", text: "x" })),
    "feed.channel_forbidden",
  );
  assertEquals(
    code(await post(h, "ada", "team:team_b", { kind: "text", text: "x" })),
    "feed.channel_forbidden",
  );
  await h.stop();
});

Deno.test("the Seekers channel is invisible to the hider team, now and in later runs", async () => {
  const h = await game();
  const hider = await h.connect("ada");
  await post(h, "cy", "seekers", { kind: "text", text: "SECRET plan: north" });
  assertEquals(
    hider.raw.join("\n").includes("SECRET plan"),
    false,
  );
  assertEquals(await h.history("ada", "seekers"), []);
  assertEquals((await h.history("di", "seekers")).length, 1);
  // The spectator does not see it either.
  assertEquals(await h.history("eve", "seekers"), []);

  // Run 2: team B hides. Team A seeks, and reads nothing from run 1.
  await h.emit("HiderTeamAssigned", { teamId: "team_b" });
  assertEquals(await h.history("ada", "seekers"), []);
  assertEquals((await h.history("cy", "seekers")).length, 1);
  await h.stop();
});

Deno.test("Zipped Lip: soft block with an override that is recorded", async () => {
  const h = await game();
  const run = "run-1";
  await h.emit("CurseCast", {
    curseId: "crs_1",
    cardId: "card_1",
    defId: "x_curse_zipped_lip",
    params: {},
    cost: {
      evidence: [],
      record: null,
      dice: null,
      conditions: [],
      costTimer: null,
    },
    serverDie: false,
    forfeit: false,
    gate: null,
    timed: {
      timer: {
        startedAt: h.sim.clock.now(),
        duration: Temporal.Duration.from("PT10M"),
      },
      ruleId: "zipped_lip_no_speech",
      cooldown: null,
      expired: false,
    },
    constraint: null,
    autoClear: null,
    watch: null,
    persistent: false,
    subgame: null,
  }, run);

  const channels = await h.call("cy", "GET", `/v1/games/${GAME}/feed/channels`);
  const seekers = channels.body.channels.find((c: { id: string }) =>
    c.id === "seekers"
  );
  assertEquals(seekers.softBlock.rule, "zipped_lip_no_speech");
  const everyone = channels.body.channels.find((c: { id: string }) =>
    c.id === "everyone"
  );
  assertEquals(everyone.softBlock, null);

  const blocked = await post(h, "cy", "seekers", {
    kind: "text",
    text: "psst",
  });
  assertEquals(blocked.status, 409);
  assertEquals(code(blocked), "feed.soft_block");
  assertEquals(blocked.body.params.curse, "zipped_lip_no_speech");
  assertEquals((await h.history("di", "seekers")).length, 0);

  const anyway = await post(
    h,
    "cy",
    "seekers",
    { kind: "text", text: "psst" },
    { overrideSoftBlock: true },
  );
  assertEquals(anyway.status, 200, anyway.text);
  const [m] = await h.history("di", "seekers");
  assertEquals(m!.softBlockOverridden, true);

  // The hider team and Everyone are not affected.
  assertEquals(
    (await post(h, "ada", "team:team_a", { kind: "text", text: "hi" })).status,
    200,
  );
  assertEquals(
    (await post(h, "cy", "everyone", { kind: "text", text: "hi" })).status,
    200,
  );
  await h.stop();
});

Deno.test("edits, deletes, reactions and markers", async () => {
  const h = await game();
  const id = await h.say("cy", "everyone", "frist");
  const base = `/v1/games/${GAME}/feed/messages/${id}`;

  assertEquals(
    (await h.call("di", "PATCH", base, { text: "x" })).body.code,
    "feed.not_author",
  );
  assertEquals(
    (await h.call("cy", "PATCH", base, { text: "first" })).status,
    200,
  );
  h.sim.advance(Temporal.Duration.from({ minutes: 6 }));
  assertEquals(
    (await h.call("cy", "PATCH", base, { text: "late" })).body.code,
    "feed.edit_window_over",
  );

  const react = (name: string, emoji: string, active: boolean) =>
    h.call(name, "PUT", `${base}/reaction`, { emoji, active });
  assertEquals((await react("di", "🔥", true)).status, 200);
  assertEquals((await react("di", "🔥", true)).status, 200);
  assertEquals((await react("ada", "🔥", true)).status, 200);
  assertEquals((await react("eve", "🔥", true)).body.code, "feed.read_only");
  assertEquals(
    (await react("di", "nope", true)).body.code,
    "feed.emoji_invalid",
  );
  let [m] = await h.history("bo", "everyone");
  assertEquals(m!.reactions, [{ emoji: "🔥", by: ["di", "ada"] }]);
  assertEquals((await react("di", "🔥", false)).status, 200);
  [m] = await h.history("bo", "everyone");
  assertEquals(m!.reactions, [{ emoji: "🔥", by: ["ada"] }]);
  assertEquals(m!.body?.kind === "text" && m!.body.text, "first");
  assert(m!.editedAt !== null);

  // Any one emoji from the picker, up to three different ones per member.
  for (const emoji of ["🏴󠁧󠁢󠁷󠁬󠁳󠁿", "🧑🏽‍🚀", "1️⃣"]) {
    assertEquals((await react("di", emoji, true)).status, 200);
  }
  assertEquals(
    (await react("di", "🫠", true)).body.code,
    "feed.reaction_limit",
  );
  [m] = await h.history("bo", "everyone");
  assertEquals(m!.reactions.length, 4);

  // Read markers are per member and only move forward.
  const read = (name: string, upTo: string) =>
    h.call(name, "POST", `/v1/games/${GAME}/feed/read`, {
      channel: "everyone",
      upTo,
    });
  const unread = async (name: string) =>
    (await h.call(name, "GET", `/v1/games/${GAME}/feed/channels`)).body
      .channels.find((c: { id: string }) => c.id === "everyone").unread;
  assertEquals(await unread("di"), 1);
  assertEquals((await read("di", id)).status, 200);
  assertEquals(await unread("di"), 0);
  assertEquals(await unread("bo"), 1);
  assertEquals(await unread("cy"), 0);
  assertEquals(
    (await read(
      "bo",
      "msg_" + "0".repeat(8) + "-0000-0000-0000-" + "0".repeat(12),
    )).body.code,
    "feed.message_unknown",
  );

  // Delete: the viewer sees a deleted message with no body; the log keeps the text.
  assertEquals((await h.call("cy", "DELETE", base)).status, 200);
  [m] = await h.history("bo", "everyone");
  assertEquals(m!.body, null);
  assert(m!.deletedAt !== null);
  const posted = h.storage.main.prepare(
    "SELECT count(*) AS n FROM game_events WHERE type = 'MessagePosted'",
  ).get() as { n: number };
  assertEquals(posted.n, 1);
  await h.stop();
});

Deno.test("voice messages: played markers reach the sender on their own side only", async () => {
  const h = await game();
  const file = h.mediaFor("cy");
  h.storage.main.prepare(
    "UPDATE media_objects SET mime = 'audio/mp4' WHERE id = ?",
  )
    .run(file);
  const voice = await post(h, "cy", "everyone", {
    kind: "voice",
    mediaId: file,
    duration: "PT12S",
  });
  assertEquals(voice.status, 200, voice.text);
  const base = `/v1/games/${GAME}/feed/messages/${voice.body.messageId}`;
  const cy = await h.connect("cy");
  const di = await h.connect("di");
  assertEquals((await h.call("di", "POST", `${base}/played`)).status, 200);
  assertEquals((await h.call("ada", "POST", `${base}/played`)).status, 200);
  const [m] = await h.history("cy", "everyone");
  // The sender hears about di, not about the hider.
  assertEquals(m!.playedBy, ["di"]);
  assertEquals((await h.history("di", "everyone"))[0]!.playedBy, null);
  const frames = (s: typeof cy) =>
    s.frames.filter((f) => f.t === "ev" && f.type === "VoicePlayed");
  assertEquals(frames(cy).length, 1);
  assertEquals(frames(di).length, 1);
  // The same file cannot be used twice, nor can a text message be played.
  assertEquals(
    (await post(h, "cy", "everyone", {
      kind: "voice",
      mediaId: file,
      duration: "PT3S",
    })).body.code,
    "feed.media_unavailable",
  );
  const text = await h.say("cy", "everyone", "hi");
  assertEquals(
    (await h.call(
      "di",
      "POST",
      `/v1/games/${GAME}/feed/messages/${text}/played`,
    ))
      .body.code,
    "feed.not_voice",
  );
  await h.stop();
});

Deno.test("media in messages: ownership, kind and media.ready", async () => {
  const h = await game();
  const mine = h.mediaFor("cy");
  const theirs = h.mediaFor("di");
  const send = (name: string, ids: string[]) =>
    post(h, name, "everyone", { kind: "media", mediaIds: ids });
  assertEquals(
    (await send("cy", [theirs])).body.code,
    "feed.media_unavailable",
  );
  assertEquals((await send("cy", ["med_" + "0".repeat(36)])).status, 422);
  const sent = await send("cy", [mine]);
  assertEquals(sent.status, 200, sent.text);
  assert(h.mediaStore.get(mine)!.committedAt !== null);
  assertEquals((await send("cy", [mine])).body.code, "feed.media_unavailable");

  // `media.ready` adds the size for everyone who sees the message.
  h.storage.main.prepare(
    "UPDATE media_objects SET status = 'ready', width = 640, height = 480 WHERE id = ?",
  ).run(mine);
  await h.feed.mediaReady(mine);
  // Reporting it twice adds nothing.
  await h.feed.mediaReady(mine);
  const [m] = await h.history("di", "everyone");
  const body = m!.body;
  assert(body?.kind === "media");
  assertEquals(body.items[0]!.width, 640);
  assertEquals(body.items[0]!.ready, true);
  const ready = h.storage.main.prepare(
    "SELECT count(*) AS n FROM game_events WHERE type = 'MediaReady'",
  ).get() as { n: number };
  assertEquals(ready.n, 1);
  await h.stop();
});

Deno.test("media follows the visibility of its message and its event", async () => {
  const h = await game();
  const get = (name: string | null, id: string) =>
    h.call(name, "GET", `/v1/media/${id}`);

  // Hider-team chat media.
  const chat = h.mediaFor("ada");
  assertEquals(
    (await post(h, "ada", "team:team_a", { kind: "media", mediaIds: [chat] }))
      .status,
    200,
  );
  // Seekers-channel media.
  const seekers = h.mediaFor("cy");
  assertEquals(
    (await post(h, "cy", "seekers", { kind: "media", mediaIds: [seekers] }))
      .status,
    200,
  );
  // Everyone-channel media.
  const open = h.mediaFor("cy");
  assertEquals(
    (await post(h, "cy", "everyone", { kind: "media", mediaIds: [open] }))
      .status,
    200,
  );
  // Evidence that only a hider-only event names, and evidence a public event names.
  const secretEvidence = h.mediaFor("ada");
  const publicEvidence = h.mediaFor("ada");
  for (const id of [secretEvidence, publicEvidence]) {
    h.mediaStore.markCommitted(id, h.sim.clock.now());
  }
  await h.emit("CurseConditionsEvaluated", {
    curseId: "crs_1",
    cardId: "card_1",
    defId: "curse_bridge_troll",
    results: [{
      conditionId: "c",
      level: "computed",
      outcome: "met",
      evaluatedAt: h.sim.clock.now(),
      report: {
        check: "computed",
        pass: true,
        seekers: [],
        facts: { photo: secretEvidence },
      },
    }],
  }, "run-1");
  await h.emit("CurseCast", {
    curseId: "crs_1",
    cardId: "card_1",
    defId: "curse_right_turn",
    params: {},
    cost: {
      evidence: [{ kind: "photo", ref: publicEvidence }],
      record: null,
      dice: null,
      conditions: [],
      costTimer: null,
    },
    serverDie: false,
    forfeit: false,
    gate: null,
    timed: null,
    constraint: null,
    autoClear: null,
    watch: null,
    persistent: false,
    subgame: null,
  }, "run-1");

  const status = async (name: string, id: string) =>
    (await get(name, id)).status;
  // Hider team: sees its own chat media and the evidence, not the seekers' chat.
  assertEquals(await status("bo", chat), 200);
  assertEquals(await status("bo", secretEvidence), 200);
  assertEquals(await status("bo", open), 200);
  assertEquals(await status("bo", seekers), 404);
  // Seekers and spectators: 404 for everything hider-only.
  for (const name of ["cy", "di", "eve"]) {
    assertEquals(await status(name, chat), 404, `${name} chat`);
    assertEquals(await status(name, secretEvidence), 404, `${name} evidence`);
    assertEquals(await status(name, publicEvidence), 200, `${name} public`);
    assertEquals(await status(name, open), 200, `${name} open`);
  }
  assertEquals(await status("cy", seekers), 200);
  assertEquals(await status("di", seekers), 200);
  assertEquals(await status("eve", seekers), 404);
  // The body of the 404 gives nothing away.
  const denied = await get("cy", chat);
  assertEquals(denied.body.code, "media.not_found");
  assertEquals(denied.body.params, {});
  assertEquals((await get(null, chat)).status, 401);

  // A deleted message takes its files with it, for everyone but the owner.
  const doomed = h.mediaFor("cy");
  const sent = await post(h, "cy", "everyone", {
    kind: "media",
    mediaIds: [doomed],
  });
  assertEquals(await status("di", doomed), 200);
  await h.call(
    "cy",
    "DELETE",
    `/v1/games/${GAME}/feed/messages/${sent.body.messageId}`,
  );
  assertEquals(await status("di", doomed), 404);
  assertEquals(await status("cy", doomed), 200);
  await h.stop();
});

Deno.test("a new hider team never reads the old hider team's media", async () => {
  const h = await game();
  const chat = h.mediaFor("ada");
  await post(h, "ada", "team:team_a", { kind: "media", mediaIds: [chat] });
  assertEquals((await h.call("cy", "GET", `/v1/media/${chat}`)).status, 404);
  // Run 2: team B hides. Team A's private chat is still team A's.
  await h.emit("HiderTeamAssigned", { teamId: "team_b" });
  assertEquals((await h.call("cy", "GET", `/v1/media/${chat}`)).status, 404);
  assertEquals((await h.call("bo", "GET", `/v1/media/${chat}`)).status, 200);
  await h.stop();
});
