import { describe, expect, test } from "vitest";
import {
  feedIntentSender,
  type FeedMedia,
  type FeedRoutes,
  isFeedSendType,
  LocalFileLost,
  MEDIA_UNAVAILABLE,
  MediaFileError,
  TransferError,
  withFeed,
} from "./feed-send.ts";
import type { OutboxRecord, Send } from "./outbox.ts";
import { httpError } from "./testing.ts";

const receipt = {
  messageId: "msg_x",
  receivedAt: "2026-12-23T10:00:01.250Z",
};
const ok = {
  ok: true as const,
  receivedAt: Temporal.Instant.from(receipt.receivedAt),
};

const record = (
  type: string,
  payload: OutboxRecord["payload"],
): OutboxRecord => ({
  requestId: "0193a000-0000-7000-8000-000000000001",
  game: "g1",
  type,
  payload,
  class: "optimistic",
  critical: false,
  cancelable: true,
  order: 1,
  createdAt: "2026-12-23T10:00:00.000Z",
  basedOnSeq: 0,
  status: "queued",
  attempts: 0,
});

const context = {
  idempotencyKey: "0193a000-0000-7000-8000-000000000001",
  signal: new AbortController().signal,
};

type Calls = { name: string; input: unknown; options: unknown }[];

function routes(calls: Calls): FeedRoutes {
  const make = (name: string) => (input: unknown, options: unknown) => {
    calls.push({ name, input, options });
    return Promise.resolve(receipt);
  };
  return {
    post: make("post"),
    edit: make("edit"),
    delete: make("delete"),
    react: make("react"),
    read: make("read"),
    played: make("played"),
  } as unknown as FeedRoutes;
}

describe("feedIntentSender", () => {
  test("a text message goes to the post route with the record's key", async () => {
    const calls: Calls = [];
    const send = feedIntentSender(routes(calls));
    const result = await send(
      record("PostMessage", {
        channel: "everyone",
        body: { kind: "text", text: "hello" },
        replyTo: "msg_a",
      }),
      context,
    );
    expect(result).toEqual(ok);
    expect(calls).toEqual([{
      name: "post",
      input: {
        gameId: "g1",
        channel: "everyone",
        body: { kind: "text", text: "hello" },
        replyTo: "msg_a",
      },
      options: {
        context: { idempotencyKey: context.idempotencyKey },
        signal: context.signal,
      },
    }]);
  });

  test("send anyway goes out with the override", async () => {
    const calls: Calls = [];
    await feedIntentSender(routes(calls))(
      record("PostMessage", {
        channel: "seekers",
        body: { kind: "text", text: "psst" },
        overrideSoftBlock: true,
      }),
      context,
    );
    expect(
      (calls[0]!.input as { overrideSoftBlock: boolean }).overrideSoftBlock,
    ).toBe(true);
  });

  test("edits, deletes, reactions and markers have their routes", async () => {
    const calls: Calls = [];
    const send = feedIntentSender(routes(calls));
    await send(
      record("EditMessage", { messageId: "msg_a", text: "x" }),
      context,
    );
    await send(record("DeleteMessage", { messageId: "msg_a" }), context);
    await send(
      record("AddReaction", { messageId: "msg_a", emoji: "🔥" }),
      context,
    );
    await send(
      record("RemoveReaction", { messageId: "msg_a", emoji: "🔥" }),
      context,
    );
    await send(
      record("MarkChannelRead", { channel: "everyone", upTo: "msg_a" }),
      context,
    );
    await send(record("MarkVoicePlayed", { messageId: "msg_a" }), context);
    expect(calls.map((c) => c.name)).toEqual([
      "edit",
      "delete",
      "react",
      "react",
      "read",
      "played",
    ]);
    expect((calls[2]!.input as { active: boolean }).active).toBe(true);
    expect((calls[3]!.input as { active: boolean }).active).toBe(false);
  });

  test("a payload of the wrong shape is rejected without a request", async () => {
    const calls: Calls = [];
    const send = feedIntentSender(routes(calls));
    const result = await send(record("PostMessage", { channel: 3 }), context);
    expect(result).toEqual({
      ok: false,
      problem: { code: "request.invalid", params: {} },
    });
    expect(calls).toHaveLength(0);
  });

  test("a voice message uploads its file, then names the media id", async () => {
    const calls: Calls = [];
    const uploads: string[][] = [];
    const media: FeedMedia = {
      upload(_game, files) {
        uploads.push(files.map((f) => f.id));
        return Promise.resolve(["med_1"]);
      },
    };
    await feedIntentSender(routes(calls), media)(
      record("PostMessage", {
        channel: "everyone",
        body: {
          kind: "voice",
          file: { id: "local-1", kind: "audio" },
          duration: "PT12S",
        },
      }),
      context,
    );
    expect(uploads).toEqual([["local-1"]]);
    expect((calls[0]!.input as { body: unknown }).body).toEqual({
      kind: "voice",
      mediaId: "med_1",
      duration: "PT12S",
    });
  });

  test("a media message keeps its caption and the order of its files", async () => {
    const calls: Calls = [];
    const media: FeedMedia = {
      upload: (_game, files) =>
        Promise.resolve(files.map((f) => `med_${f.id}`)),
    };
    await feedIntentSender(routes(calls), media)(
      record("PostMessage", {
        channel: "everyone",
        body: {
          kind: "media",
          files: [{ id: "a", kind: "image" }, { id: "b", kind: "video" }],
          caption: "look",
        },
      }),
      context,
    );
    expect((calls[0]!.input as { body: unknown }).body).toEqual({
      kind: "media",
      mediaIds: ["med_a", "med_b"],
      caption: "look",
    });
  });

  test("a file the device lost ends the record as rejected", async () => {
    const calls: Calls = [];
    const media: FeedMedia = {
      upload: () => Promise.reject(new LocalFileLost()),
    };
    const result = await feedIntentSender(routes(calls), media)(
      record("PostMessage", {
        channel: "everyone",
        body: {
          kind: "voice",
          file: { id: "local-1", kind: "audio" },
          duration: "PT3S",
        },
      }),
      context,
    );
    expect(result).toMatchObject({
      ok: false,
      problem: { code: "feed.media_unavailable" },
    });
    expect(calls).toHaveLength(0);
  });

  describe("a file that can never go names the file", () => {
    const photos = record("PostMessage", {
      channel: "everyone",
      body: {
        kind: "media",
        files: [{ id: "a", kind: "image" }, { id: "b", kind: "image" }],
        caption: "two",
      },
    });
    const send = (error: unknown) =>
      feedIntentSender(routes([]), {
        upload: () => Promise.reject(new MediaFileError("b", error)),
      })(photos, context);

    test("the device lost it or cannot read it", async () => {
      expect(await send(new LocalFileLost())).toEqual({
        ok: false,
        problem: { code: MEDIA_UNAVAILABLE, params: { file: "b" } },
      });
    });

    test("the server refused its type or its size", async () => {
      for (const code of ["media.type_not_allowed", "media.too_large"]) {
        expect(await send(httpError(422, code))).toEqual({
          ok: false,
          problem: { code, params: { file: "b" } },
        });
      }
    });

    test("a server that is busy is not a refusal", async () => {
      await expect(send(httpError(503, "media.unavailable"))).rejects
        .toMatchObject({ status: 503 });
    });

    test("a bucket that does not take it is thrown with the file's id", async () => {
      const error = await send(new TransferError("http.403")).catch((
        e: unknown,
      ) => e);
      expect(error).toBeInstanceOf(TransferError);
      expect(error).toMatchObject({ problemCode: "http.403", fileId: "b" });
    });
  });

  test("an upload that gets no answer is thrown for the outbox to retry", async () => {
    const media: FeedMedia = {
      upload: () => Promise.reject(new Error("offline")),
    };
    await expect(
      feedIntentSender(routes([]), media)(
        record("PostMessage", {
          channel: "everyone",
          body: { kind: "media", files: [{ id: "a", kind: "image" }] },
        }),
        context,
      ),
    ).rejects.toThrow("offline");
  });
});

describe("withFeed", () => {
  test("feed types go to the feed sender, the rest to the game's", async () => {
    const seen: string[] = [];
    const game: Send = (r) => {
      seen.push(`game:${r.type}`);
      return Promise.resolve(ok);
    };
    const feed: Send = (r) => {
      seen.push(`feed:${r.type}`);
      return Promise.resolve(ok);
    };
    const send = withFeed(game, feed);
    await send(record("PostMessage", {}), context);
    await send(record("SendAnswer", {}), context);
    expect(seen).toEqual(["feed:PostMessage", "game:SendAnswer"]);
    expect(isFeedSendType("ReportMediaReady")).toBe(false);
  });
});
