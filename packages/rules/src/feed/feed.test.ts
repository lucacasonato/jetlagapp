// The feed through the real play machine: channels, audiences, edits,
// reactions, markers and the Zipped Lip soft block.
import { minutes } from "@jetlag/time";
import { describe, expect, test } from "vitest";
import {
  A2,
  B1,
  B2,
  C1,
  card,
  code,
  deck,
  drawAll,
  HOST,
  intent,
  ok,
  run,
  type T,
  toSeeking,
} from "../curses/scenario.ts";
import type { PlayEvent, PlayIntent } from "../run/state.ts";
import { gameVisibility } from "../events.ts";
import type { Viewer } from "../visibility.ts";
import { SPEC } from "../questions/scenario.ts";
import { chatSoftBlock } from "./engine.ts";
import type { FeedChannel, MessageId } from "./state.ts";

const post = (
  channel: FeedChannel,
  text: string,
  extra: Record<string, unknown> = {},
): PlayIntent =>
  intent("PostMessage", {
    channel,
    body: { kind: "text", text },
    ...extra,
  } as never);

/** Posts and returns the message id. */
function send(
  t: T,
  who: string,
  channel: FeedChannel,
  text: string,
  extra: Record<string, unknown> = {},
): MessageId {
  const i = post(channel, text, extra);
  ok(t, i, who);
  return `msg_${i.intentId}` as MessageId;
}

const feed = (t: T) => t.sim.state.feed;
const lastEvent = (t: T): PlayEvent => t.sim.events.at(-1)!;
const seen = (event: PlayEvent, viewer: Viewer) =>
  gameVisibility.project(event, viewer) !== null;

const SEEKERS_SIDE: Viewer = { class: "seeker_side" };
const HIDERS: Viewer = { class: "hider_team" };
const SPECTATOR: Viewer = { class: "spectator" };
const own = (id: string): Viewer => ({
  class: "user_private",
  membership: id as never,
});

describe("posting", () => {
  test("Everyone is public: both sides and spectators read it", () => {
    const t = toSeeking({});
    send(t, B1, "everyone", "hello **all**");
    const e = lastEvent(t);
    expect(e.type).toBe("MessagePosted");
    expect(seen(e, SEEKERS_SIDE)).toBe(true);
    expect(seen(e, HIDERS)).toBe(true);
    expect(seen(e, SPECTATOR)).toBe(true);
    // Public events are read from the class streams, not the member's own.
    expect(seen(e, own(B1))).toBe(false);
  });

  test("the Seekers channel goes only to seekers' own streams", () => {
    const t = toSeeking({});
    send(t, B1, "seekers", "left at the next light");
    const e = lastEvent(t);
    expect((e.payload as unknown as { recipients: string[] }).recipients.sort())
      .toEqual(
        [B1, B2, C1],
      );
    for (
      const viewer of [HIDERS, SEEKERS_SIDE, SPECTATOR, own(HOST), own(A2)]
    ) {
      expect(seen(e, viewer)).toBe(false);
    }
    for (const id of [B1, B2, C1]) expect(seen(e, own(id))).toBe(true);
    expect(seen(e, own(SPEC))).toBe(false);
  });

  test("the hider team cannot post to the Seekers channel, seekers cannot to the hider team", () => {
    const t = toSeeking({});
    expect(code(t, post("seekers", "psst"), HOST)).toBe(
      "error.feed_channel_forbidden",
    );
    expect(code(t, post("team:A", "psst"), B1)).toBe(
      "error.feed_channel_forbidden",
    );
    expect(code(t, post("team:B", "psst"), C1)).toBe(
      "error.feed_channel_forbidden",
    );
  });

  test("team chat reaches the team and nobody else, whichever side it is on", () => {
    const t = toSeeking({});
    send(t, HOST, "team:A", "the zone is the station");
    const hiders = lastEvent(t);
    send(t, B1, "team:B", "we split");
    const seekers = lastEvent(t);
    for (const viewer of [HIDERS, SEEKERS_SIDE, SPECTATOR]) {
      expect(seen(hiders, viewer)).toBe(false);
      expect(seen(seekers, viewer)).toBe(false);
    }
    expect(seen(hiders, own(HOST))).toBe(true);
    expect(seen(hiders, own(A2))).toBe(true);
    expect(seen(hiders, own(B1))).toBe(false);
    expect(seen(seekers, own(B1))).toBe(true);
    expect(seen(seekers, own(B2))).toBe(true);
    expect(seen(seekers, own(C1))).toBe(false);
    expect(seen(seekers, own(HOST))).toBe(false);
  });

  test("spectators and strangers cannot post", () => {
    const t = toSeeking({});
    expect(code(t, post("everyone", "hi"), SPEC)).toBe("error.feed_read_only");
    expect(code(t, post("everyone", "hi"), "nobody")).toBe(
      "error.feed_not_a_member",
    );
    expect(code(t, post("everyone", "hi"), "system")).toBe(
      "error.system_only",
    );
    expect(code(t, post("nope" as never, "hi"), B1)).toBe(
      "error.feed_channel_unknown",
    );
  });

  test("chat works while the game is paused", () => {
    const t = toSeeking({});
    ok(t, intent("Pause", { reason: "safety" }), B1);
    send(t, B1, "everyone", "all fine here");
    expect(lastEvent(t).type).toBe("MessagePosted");
  });

  test("a retry with the same intent id adds nothing", () => {
    const t = toSeeking({});
    const i = post("everyone", "once");
    ok(t, i, B1);
    expect(ok(t, i, B1)).toEqual([]);
    expect(feed(t).count).toBe(1);
  });

  test("text is parsed: HTML and unsafe links are refused", () => {
    const t = toSeeking({});
    expect(code(t, post("everyone", "<script>x</script>"), B1)).toBe(
      "error.feed_text_html",
    );
    expect(code(t, post("everyone", "[x](javascript:alert(1))"), B1)).toBe(
      "error.feed_link_unsafe",
    );
    expect(code(t, post("everyone", "  "), B1)).toBe("error.feed_text_empty");
    send(t, B1, "everyone", "*ok*");
    const p = lastEvent(t).payload as unknown as {
      body: { text: string; blocks: unknown[] };
    };
    expect(p.body.text).toBe("*ok*");
    expect(p.body.blocks).toHaveLength(1);
  });

  test("media: 1 to 10 different items, an optional caption", () => {
    const t = toSeeking({});
    const item = (n: number) => ({
      mediaId: `med_${n}`,
      kind: "image" as const,
    });
    const media = (items: unknown[], caption: string | null = null) =>
      intent("PostMessage", {
        channel: "everyone",
        body: { kind: "media", items, caption },
      } as never);
    expect(code(t, media([]), B1)).toBe("error.feed_media_count");
    expect(
      code(t, media(Array.from({ length: 11 }, (_, i) => item(i))), B1),
    ).toBe("error.feed_media_count");
    expect(code(t, media([item(1), item(1)]), B1)).toBe(
      "error.feed_media_duplicate",
    );
    expect(code(t, media([item(1)], "<b>"), B1)).toBe("error.feed_text_html");
    ok(t, media(Array.from({ length: 10 }, (_, i) => item(i)), "ten"), B1);
    expect(Object.keys(feed(t).media)).toHaveLength(10);
  });

  test("voice messages last at most five minutes", () => {
    const t = toSeeking({});
    const voice = (duration: string) =>
      intent("PostMessage", {
        channel: "everyone",
        body: {
          kind: "voice",
          mediaId: "med_v",
          duration: Temporal.Duration.from(duration),
        },
      } as never);
    expect(code(t, voice("PT5M1S"), B1)).toBe("error.feed_voice_duration");
    expect(code(t, voice("PT0S"), B1)).toBe("error.feed_voice_duration");
    ok(t, voice("PT5M"), B1);
  });

  test("mentions must be players who can read the channel", () => {
    const t = toSeeking({});
    expect(code(t, post("seekers", "hey", { mentions: [HOST] }), B1)).toBe(
      "error.feed_mentions_invalid",
    );
    send(t, B1, "seekers", "hey", { mentions: [B2, B2] });
    expect(
      (lastEvent(t).payload as unknown as { body: { mentions: string[] } }).body
        .mentions,
    ).toEqual([B2]);
  });

  test("a reply must point at a message the sender can read in the same channel", () => {
    const t = toSeeking({});
    const secret = send(t, HOST, "team:A", "hider talk");
    const open = send(t, B1, "everyone", "hello");
    expect(code(t, post("everyone", "re", { replyTo: secret }), B1)).toBe(
      "error.feed_reply_unknown",
    );
    expect(code(t, post("seekers", "re", { replyTo: open }), B1)).toBe(
      "error.feed_reply_unknown",
    );
    send(t, C1, "everyone", "re", { replyTo: open });
  });
});

describe("a hider's location", () => {
  const pin = (channel: FeedChannel) =>
    intent("PostMessage", {
      channel,
      body: { kind: "location", point: { lat: 47, lon: 8 }, label: "here" },
    } as never);

  test("stays in the hider team's chat", () => {
    const t = toSeeking({});
    expect(code(t, pin("everyone"), HOST)).toBe(
      "error.feed_hider_location_private",
    );
    ok(t, pin("team:A"), HOST);
    const e = lastEvent(t);
    expect(seen(e, SEEKERS_SIDE)).toBe(false);
    expect(seen(e, own(A2))).toBe(true);
  });

  test("seekers may share theirs in Everyone", () => {
    const t = toSeeking({});
    ok(t, pin("everyone"), B1);
    expect(seen(lastEvent(t), HIDERS)).toBe(true);
  });

  test("points must be on Earth", () => {
    const t = toSeeking({});
    expect(
      code(
        t,
        intent("PostMessage", {
          channel: "everyone",
          body: { kind: "location", point: { lat: 91, lon: 0 }, label: null },
        } as never),
        B1,
      ),
    ).toBe("error.feed_location_invalid");
  });
});

describe("edits and deletes", () => {
  test("the author edits within five minutes, with a new version in the log", () => {
    const t = toSeeking({});
    const id = send(t, B1, "everyone", "frist");
    ok(t, intent("EditMessage", { messageId: id, text: "first" }), B1);
    expect(lastEvent(t).type).toBe("MessageEdited");
    // The first version is still in the log.
    const posted = t.sim.events.find((e) => e.type === "MessagePosted")!;
    expect((posted.payload as unknown as { body: { text: string } }).body.text)
      .toBe(
        "frist",
      );
    t.clock.advance(minutes(5));
    ok(t, intent("EditMessage", { messageId: id, text: "first!" }), B1);
    t.clock.advance(minutes(1));
    expect(
      code(t, intent("EditMessage", { messageId: id, text: "late" }), B1),
    ).toBe("error.feed_edit_window_over");
  });

  test("only the author edits or deletes, and members who cannot see it get unknown", () => {
    const t = toSeeking({});
    const id = send(t, B1, "everyone", "mine");
    expect(
      code(t, intent("EditMessage", { messageId: id, text: "x" }), C1),
    ).toBe("error.feed_not_author");
    expect(code(t, intent("DeleteMessage", { messageId: id }), C1)).toBe(
      "error.feed_not_author",
    );
    const hidden = send(t, B1, "seekers", "private");
    for (const who of [HOST, A2]) {
      expect(
        code(t, intent("EditMessage", { messageId: hidden, text: "x" }), who),
      ).toBe("error.feed_message_unknown");
      expect(code(t, intent("DeleteMessage", { messageId: hidden }), who)).toBe(
        "error.feed_message_unknown",
      );
    }
  });

  test("a delete is an event; deleted messages cannot be edited or reacted to", () => {
    const t = toSeeking({});
    const id = send(t, B1, "everyone", "oops");
    ok(t, intent("DeleteMessage", { messageId: id }), B1);
    expect(lastEvent(t).type).toBe("MessageDeleted");
    expect(feed(t).messages[id]!.deleted).toBe(true);
    expect(ok(t, intent("DeleteMessage", { messageId: id }), B1)).toEqual([]);
    expect(
      code(t, intent("EditMessage", { messageId: id, text: "x" }), B1),
    ).toBe("error.feed_message_deleted");
    expect(
      code(t, intent("AddReaction", { messageId: id, emoji: "👍" }), C1),
    ).toBe("error.feed_message_deleted");
    // The text is still in the log (append-only).
    expect(t.sim.events.filter((e) => e.type === "MessagePosted")).toHaveLength(
      1,
    );
  });

  test("a caption is edited, and removed with an empty text", () => {
    const t = toSeeking({});
    const i = intent("PostMessage", {
      channel: "everyone",
      body: {
        kind: "media",
        items: [{ mediaId: "med_1", kind: "image" }],
        caption: "cap",
      },
    } as never);
    ok(t, i, B1);
    const id = `msg_${i.intentId}` as MessageId;
    ok(t, intent("EditMessage", { messageId: id, text: "" }), B1);
    expect(
      (lastEvent(t).payload as unknown as { body: { caption: unknown } }).body
        .caption,
    ).toBeNull();
  });

  test("voice and location messages are not editable", () => {
    const t = toSeeking({});
    const i = intent("PostMessage", {
      channel: "everyone",
      body: { kind: "location", point: { lat: 1, lon: 1 }, label: null },
    } as never);
    ok(t, i, B1);
    expect(
      code(
        t,
        intent("EditMessage", {
          messageId: `msg_${i.intentId}` as MessageId,
          text: "x",
        }),
        B1,
      ),
    ).toBe("error.feed_not_editable");
  });
});

describe("reactions", () => {
  test("add and remove are idempotent, and any emoji works", () => {
    const t = toSeeking({});
    const id = send(t, B1, "everyone", "x");
    const add = (emoji: string, who = C1) =>
      ok(t, intent("AddReaction", { messageId: id, emoji }), who);
    expect(add("🔥")).toEqual(["ReactionAdded"]);
    expect(add("🔥")).toEqual([]);
    expect(add("🇨🇭", HOST)).toEqual(["ReactionAdded"]);
    expect(add("👨‍👩‍👧")).toEqual(["ReactionAdded"]);
    expect(add("1️⃣")).toEqual(["ReactionAdded"]);
    expect(feed(t).messages[id]!.reactions["🔥"]).toEqual([C1]);
    expect(
      ok(t, intent("RemoveReaction", { messageId: id, emoji: "🔥" }), C1),
    ).toEqual(["ReactionRemoved"]);
    expect(
      ok(t, intent("RemoveReaction", { messageId: id, emoji: "🔥" }), C1),
    ).toEqual([]);
    expect(feed(t).messages[id]!.reactions["🔥"]).toBeUndefined();
  });

  test("region flags, keycaps, tones and joined sequences are one emoji", () => {
    const t = toSeeking({});
    const id = send(t, B1, "everyone", "x");
    for (
      const [emoji, who] of [
        ["🏴󠁧󠁢󠁳󠁣󠁴󠁿", C1],
        ["#️⃣", C1],
        ["🧑🏽‍💻", C1],
        ["❤️‍🔥", HOST],
        ["🏳️‍🌈", HOST],
        ["👍🏿", HOST],
      ] as const
    ) {
      expect(ok(t, intent("AddReaction", { messageId: id, emoji }), who))
        .toEqual(["ReactionAdded"]);
    }
    expect(code(t, intent("AddReaction", { messageId: id, emoji: "🏴󠁧󠁢" }), B2))
      .toBe("error.feed_emoji_invalid");
  });

  test("a member reacts with at most three different emoji per message", () => {
    const t = toSeeking({});
    const id = send(t, B1, "everyone", "x");
    const add = (emoji: string) =>
      intent("AddReaction", { messageId: id, emoji });
    for (const emoji of ["👍", "😂", "🔥"]) {
      expect(ok(t, add(emoji), C1)).toEqual(["ReactionAdded"]);
    }
    expect(code(t, add("👀"), C1)).toBe("error.feed_reaction_limit");
    // Someone else still can, and again the same emoji is no new one.
    expect(ok(t, add("👀"), HOST)).toEqual(["ReactionAdded"]);
    expect(ok(t, add("👍"), C1)).toEqual([]);
    // Taking one back makes room.
    ok(t, intent("RemoveReaction", { messageId: id, emoji: "🔥" }), C1);
    expect(ok(t, add("👀"), C1)).toEqual(["ReactionAdded"]);
  });

  test("only emoji, and only on messages the member can read", () => {
    const t = toSeeking({});
    const id = send(t, B1, "everyone", "x");
    for (const bad of ["a", "", "👍👍", "<b>", "👍 ", "x👍"]) {
      expect(
        code(t, intent("AddReaction", { messageId: id, emoji: bad }), C1),
      ).toBe("error.feed_emoji_invalid");
    }
    const hidden = send(t, B1, "seekers", "x");
    expect(
      code(t, intent("AddReaction", { messageId: hidden, emoji: "👍" }), HOST),
    ).toBe("error.feed_message_unknown");
    expect(
      code(t, intent("AddReaction", { messageId: id, emoji: "👍" }), SPEC),
    ).toBe("error.feed_read_only");
  });

  test("a reaction to a team message reaches only that team", () => {
    const t = toSeeking({});
    const id = send(t, HOST, "team:A", "x");
    ok(t, intent("AddReaction", { messageId: id, emoji: "👍" }), A2);
    const e = lastEvent(t);
    expect(seen(e, SEEKERS_SIDE)).toBe(false);
    expect(seen(e, own(HOST))).toBe(true);
    expect(seen(e, own(B1))).toBe(false);
  });
});

describe("read and played markers", () => {
  test("read markers move forward only and stay with the member", () => {
    const t = toSeeking({});
    const a = send(t, B1, "everyone", "a");
    const b = send(t, B1, "everyone", "b");
    const read = (id: MessageId, who = C1) =>
      ok(
        t,
        intent("MarkChannelRead", { channel: "everyone", upTo: id }),
        who,
      );
    expect(read(b)).toEqual(["ChannelRead"]);
    expect(read(a)).toEqual([]);
    expect(read(b)).toEqual([]);
    const e = t.sim.events.findLast((x) => x.type === "ChannelRead")!;
    expect(seen(e, own(C1))).toBe(true);
    for (
      const viewer of [own(B1), own(HOST), HIDERS, SEEKERS_SIDE, SPECTATOR]
    ) expect(seen(e, viewer)).toBe(false);
    expect(feed(t).reads[C1]!["everyone"]).toBe(feed(t).messages[b]!.n);
    // A marker for a message in another channel, or one the member cannot see.
    expect(
      code(t, intent("MarkChannelRead", { channel: "seekers", upTo: a }), C1),
    ).toBe("error.feed_message_unknown");
    const hidden = send(t, B1, "seekers", "x");
    expect(
      code(
        t,
        intent("MarkChannelRead", { channel: "seekers", upTo: hidden }),
        HOST,
      ),
    ).toBe("error.feed_message_unknown");
  });

  test("spectators may mark Everyone as read", () => {
    const t = toSeeking({});
    const a = send(t, B1, "everyone", "a");
    ok(t, intent("MarkChannelRead", { channel: "everyone", upTo: a }), SPEC);
  });

  const voice = (t: T, who: string, channel: FeedChannel = "everyone") => {
    const i = intent("PostMessage", {
      channel,
      body: {
        kind: "voice",
        mediaId: `med_${i_(t)}`,
        duration: Temporal.Duration.from("PT10S"),
      },
    } as never);
    ok(t, i, who);
    return `msg_${i.intentId}` as MessageId;
  };
  let n = 0;
  const i_ = (_t: T) => ++n;

  test("the sender sees who played a voice message on their own side only", () => {
    const t = toSeeking({});
    const id = voice(t, B1);
    const play = (who: string) =>
      ok(t, intent("MarkVoicePlayed", { messageId: id }), who);
    expect(play(C1)).toEqual(["VoicePlayed"]);
    expect(seen(lastEvent(t), own(B1))).toBe(true);
    expect(seen(lastEvent(t), own(C1))).toBe(true);
    expect(play(C1)).toEqual([]);
    // The hider plays a seeker's message: only the hider's own stream knows.
    expect(play(HOST)).toEqual(["VoicePlayed"]);
    const e = lastEvent(t);
    expect(seen(e, own(HOST))).toBe(true);
    for (const viewer of [own(B1), own(C1), SEEKERS_SIDE, HIDERS, SPECTATOR]) {
      expect(seen(e, viewer)).toBe(false);
    }
    // Playing your own message, or a text message, is not a play.
    expect(play(B1)).toEqual([]);
    const text = send(t, B1, "everyone", "x");
    expect(
      code(t, intent("MarkVoicePlayed", { messageId: text }), C1),
    ).toBe("error.feed_not_voice");
  });

  test("played markers of a team message stay in the team", () => {
    const t = toSeeking({});
    const id = voice(t, HOST, "team:A");
    ok(t, intent("MarkVoicePlayed", { messageId: id }), A2);
    const e = lastEvent(t);
    expect(seen(e, own(HOST))).toBe(true);
    expect(seen(e, SEEKERS_SIDE)).toBe(false);
    expect(
      code(t, intent("MarkVoicePlayed", { messageId: id }), B1),
    ).toBe("error.feed_message_unknown");
  });
});

describe("media.ready", () => {
  test("follows the message's audience and happens once", () => {
    const t = toSeeking({});
    const i = intent("PostMessage", {
      channel: "team:A",
      body: {
        kind: "media",
        items: [{ mediaId: "med_x", kind: "image" }],
        caption: null,
      },
    } as never);
    ok(t, i, HOST);
    const ready = intent("ReportMediaReady", {
      mediaId: "med_x",
      width: 100,
      height: 50,
      duration: null,
      waveform: null,
    });
    expect(code(t, ready, HOST)).toBe("error.system_only");
    expect(ok(t, ready, "system")).toEqual(["MediaReady"]);
    const e = lastEvent(t);
    expect(e.actor).toBe("system");
    expect(seen(e, own(A2))).toBe(true);
    expect(seen(e, SEEKERS_SIDE)).toBe(false);
    expect(ok(t, intent("ReportMediaReady", ready.payload as never), "system"))
      .toEqual([]);
    // A file no message holds is not an event.
    expect(
      ok(
        t,
        intent("ReportMediaReady", {
          mediaId: "med_none",
          width: 1,
          height: 1,
          duration: null,
          waveform: null,
        }),
        "system",
      ),
    ).toEqual([]);
  });
});

describe("Curse of the Zipped Lip", () => {
  /** Seekers B and C, curse cast by the hider, a veto discarded as the cost. */
  function cursed(): T {
    const t = toSeeking({ x_curse_zipped_lip: 1, veto: 1 });
    drawAll(t);
    ok(
      t,
      intent("CastCurse", {
        cardId: card(t, "x_curse_zipped_lip"),
        discard: { cardIds: [card(t, "veto")] },
      } as never),
      HOST,
    );
    expect(deck(t).inPlay).toHaveLength(1);
    return t;
  }

  test("soft-blocks what seekers write for each other, until they send anyway", () => {
    const t = cursed();
    const blocked = (channel: FeedChannel, who = B1) =>
      t.sim.submit(post(channel, "psst"), who as never);
    for (const channel of ["seekers", "team:B"] as const) {
      const r = blocked(channel);
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.error.code).toBe("error.feed_soft_block");
        expect(r.error.params).toMatchObject({ curse: "zipped_lip_no_speech" });
        expect(typeof r.error.params!["until"]).toBe("string");
      }
    }
    // Nothing was written by the refusals.
    expect(feed(t).count).toBe(0);

    send(t, B1, "seekers", "sorry, had to", { overrideSoftBlock: true });
    const p = lastEvent(t).payload as unknown as {
      softBlockOverridden: { ruleId: string } | null;
    };
    expect(p.softBlockOverridden?.ruleId).toBe("zipped_lip_no_speech");
    // Everyone is read by the hider too, and the hider is not affected.
    send(t, B1, "everyone", "to the hider");
    expect(
      (lastEvent(t).payload as unknown as { softBlockOverridden: unknown })
        .softBlockOverridden,
    ).toBeNull();
    send(t, HOST, "team:A", "free to talk");
  });

  test("the composer can ask: who is blocked where", () => {
    const t = cursed();
    const state = t.sim.state;
    const m = (id: string) =>
      state.game.config.roster.members.find((x) => x.id === id)!;
    expect(
      chatSoftBlock(state, m(B1), { kind: "seekers" })?.ruleId,
    ).toBe("zipped_lip_no_speech");
    expect(chatSoftBlock(state, m(B1), { kind: "everyone" })).toBeNull();
    expect(
      chatSoftBlock(state, m(HOST), { kind: "team", teamId: "A" as never }),
    )
      .toBeNull();
  });

  test("the block ends with the curse", () => {
    const t = cursed();
    expect(run(t).curses.instances[0]!.timed).not.toBeNull();
    // Size S: 10 minutes on the game clock.
    t.clock.advance(minutes(10));
    t.sim.advanceTo(t.clock.now());
    send(t, B1, "seekers", "free again");
  });

  test("without the curse nothing is blocked", () => {
    const t = toSeeking({});
    send(t, B1, "seekers", "fine");
  });
});

describe("visibility rules", () => {
  test("no feed event reaches a class stream unless its message is public", () => {
    const t = toSeeking({});
    const pub = send(t, B1, "everyone", "p");
    const priv = send(t, B1, "seekers", "s");
    ok(t, intent("AddReaction", { messageId: priv, emoji: "👍" }), C1);
    ok(t, intent("AddReaction", { messageId: pub, emoji: "👍" }), C1);
    ok(t, intent("MarkChannelRead", { channel: "seekers", upTo: priv }), C1);
    const feedEvents = t.sim.events.filter((e) =>
      ["MessagePosted", "ReactionAdded", "ChannelRead"].includes(e.type)
    );
    for (const e of feedEvents) {
      const channel = (e.payload as unknown as { channel: string }).channel;
      for (const viewer of [HIDERS, SPECTATOR]) {
        expect(seen(e, viewer), `${e.type} ${channel}`).toBe(
          channel === "everyone" && e.type !== "ChannelRead",
        );
      }
    }
  });
});
