// Reads of the feed (03 §6, 05 §4.4). The history of a channel is a fold of
// the events the member's own streams hold, never of the raw log, so a message
// the member may not see is not in the fold. Public messages come from the
// `spectator` stream: it carries every public event from the start, while the
// hider stream of a team that changed sides starts at its current epoch.
// Private messages come from the member's `user_private` stream.
import type { DatabaseSync, StatementSync } from "node:sqlite";
import type { MessageView } from "@jetlag/api";
import { decodeJson } from "../game/codec.ts";
import type { MediaAudience } from "../media/service.ts";
import type { MediaRecord } from "../media/store.ts";

type Obj = Record<string, unknown>;

interface Row {
  source_seq: number;
  type: string;
  payload_json: string;
}

interface Stored {
  runId?: string;
  at: Temporal.Instant;
  payload: Obj;
}

const decode = (json: string): Stored => decodeJson(JSON.parse(json)) as Stored;

const FOLLOW_UPS = [
  "MessageEdited",
  "MessageDeleted",
  "ReactionAdded",
  "ReactionRemoved",
  "VoicePlayed",
  "MediaReady",
] as const;

type Body = NonNullable<MessageView["body"]>;
type MediaBody = Extract<Body, { kind: "media" }>;

function bodyOf(raw: Obj): Body {
  switch (raw["kind"]) {
    case "media":
      return {
        kind: "media",
        items: (raw["items"] as Obj[]).map((i) => ({
          mediaId: i["mediaId"] as string,
          kind: i["kind"] as "image" | "video",
          ready: false,
          width: null,
          height: null,
          duration: null,
        })),
        caption: (raw["caption"] as MediaBody["caption"] | undefined) ?? null,
      };
    case "voice":
      return {
        kind: "voice",
        mediaId: raw["mediaId"] as string,
        duration: raw["duration"] as Temporal.Duration,
        ready: false,
        waveform: null,
      };
    default:
      return raw as unknown as Body;
  }
}

export interface HistoryPage {
  items: MessageView[];
  nextCursor: string | null;
}

export class FeedReads {
  readonly #posted: StatementSync;
  readonly #followUps: StatementSync;

  constructor(db: DatabaseSync) {
    this.#posted = db.prepare(
      `SELECT source_seq, type, payload_json FROM game_stream_events
       WHERE game_id = ? AND viewer_class IN ('spectator', ?)
         AND type = 'MessagePosted'
         AND json_extract(payload_json, '$.payload.channel') = ?
         AND source_seq < ?
       ORDER BY source_seq DESC LIMIT ?`,
    );
    this.#followUps = db.prepare(
      `SELECT source_seq, type, payload_json FROM game_stream_events
       WHERE game_id = ? AND viewer_class IN ('spectator', ?)
         AND type IN (${FOLLOW_UPS.map(() => "?").join(", ")})
         AND json_extract(payload_json, '$.payload.messageId')
           IN (SELECT value FROM json_each(?))
       ORDER BY source_seq`,
    );
  }

  /**
   * Newest first. `viewer` is the member's own stream name
   * (`user_private:<membership>`), `membership` the member.
   */
  history(input: {
    gameId: string;
    membership: string;
    channel: string;
    before: number | null;
    limit: number;
  }): HistoryPage {
    const viewer = `user_private:${input.membership}`;
    const rows = this.#posted.all(
      input.gameId,
      viewer,
      input.channel,
      input.before ?? Number.MAX_SAFE_INTEGER,
      input.limit + 1,
    ) as unknown as Row[];
    const more = rows.length > input.limit;
    const page = rows.slice(0, input.limit);
    if (page.length === 0) return { items: [], nextCursor: null };

    const byId = new Map<string, MessageView>();
    const order: string[] = [];
    for (const row of page) {
      const e = decode(row.payload_json);
      const p = e.payload;
      const id = p["messageId"] as string;
      order.push(id);
      byId.set(id, {
        id,
        channel: p["channel"] as string,
        author: p["author"] as string,
        at: e.at,
        runId: e.runId ?? null,
        replyTo: (p["replyTo"] as string | null) ?? null,
        body: bodyOf(p["body"] as Obj),
        editedAt: null,
        deletedAt: null,
        reactions: [],
        playedBy: null,
        softBlockOverridden: p["softBlockOverridden"] !== null,
      });
    }

    const follow = this.#followUps.all(
      input.gameId,
      viewer,
      ...FOLLOW_UPS,
      JSON.stringify(order),
    ) as unknown as Row[];
    const reactions = new Map<string, Map<string, string[]>>();
    for (const row of follow) {
      const e = decode(row.payload_json);
      const p = e.payload;
      const view = byId.get(p["messageId"] as string);
      if (view === undefined) continue;
      switch (row.type) {
        case "MessageEdited": {
          const edit = p["body"] as Obj;
          if (view.body?.kind === "text") {
            view.body = {
              ...view.body,
              text: edit["text"] as string,
              blocks: edit["blocks"] as never,
            };
          } else if (view.body?.kind === "media") {
            view.body = { ...view.body, caption: edit["caption"] as never };
          }
          view.editedAt = e.at;
          break;
        }
        case "MessageDeleted":
          view.deletedAt = e.at;
          break;
        case "ReactionAdded":
        case "ReactionRemoved": {
          const byEmoji = reactions.get(view.id) ??
            new Map<string, string[]>();
          reactions.set(view.id, byEmoji);
          const who = byEmoji.get(p["emoji"] as string) ?? [];
          byEmoji.set(
            p["emoji"] as string,
            row.type === "ReactionAdded"
              ? [...who.filter((m) => m !== p["by"]), p["by"] as string]
              : who.filter((m) => m !== p["by"]),
          );
          break;
        }
        case "VoicePlayed":
          // Only the sender gets the whole list. Others get their own entry,
          // which this member does not need.
          if (view.author === input.membership) {
            view.playedBy = [...(view.playedBy ?? []), p["by"] as string];
          }
          break;
        case "MediaReady": {
          if (view.body?.kind === "media") {
            view.body = {
              ...view.body,
              items: view.body.items.map((i) =>
                i.mediaId === p["mediaId"]
                  ? {
                    ...i,
                    ready: true,
                    width: p["width"] as number | null,
                    height: p["height"] as number | null,
                    duration: p["duration"] as Temporal.Duration | null,
                  }
                  : i
              ),
            };
          } else if (
            view.body?.kind === "voice" && view.body.mediaId === p["mediaId"]
          ) {
            view.body = {
              ...view.body,
              ready: true,
              duration: (p["duration"] as Temporal.Duration | null) ??
                view.body.duration,
              waveform: p["waveform"] as number[] | null,
            };
          }
          break;
        }
      }
    }
    for (const view of byId.values()) {
      if (view.deletedAt !== null) view.body = null;
      view.reactions = [...(reactions.get(view.id) ?? new Map())]
        .filter(([, by]) => by.length > 0)
        .map(([emoji, by]) => ({ emoji, by }));
      if (view.author === input.membership && view.playedBy === null) {
        view.playedBy = [];
      }
    }
    return {
      items: order.map((id) => byId.get(id)!),
      nextCursor: more ? String(page.at(-1)!.source_seq) : null,
    };
  }
}

/**
 * Media follows what it is attached to (05 §4.5). A member may see a file if an
 * event that names it is in one of the member's own streams: their class
 * stream (hider team or seeker side), their `user_private` stream or the
 * public one. Those streams are already projected with the visibility rules and
 * the reveals of D6, so a hider-team chat file or hider-only evidence is in no
 * seeker's or spectator's stream, and a revealed one appears when its event
 * does. A deleted chat message hides its files too.
 *
 * Fails closed: no stream list, no access.
 */
export class StreamMediaAudience implements MediaAudience {
  readonly #visible: StatementSync;
  readonly #streamsOf: (
    gameId: string,
    userId: string,
  ) => Promise<readonly string[] | undefined>;

  /**
   * `streamsOf` gives the streams the user reads in a game: the class stream
   * and the member's own. `undefined` when the user has no access.
   */
  constructor(
    db: DatabaseSync,
    streamsOf: (
      gameId: string,
      userId: string,
    ) => Promise<readonly string[] | undefined>,
  ) {
    this.#streamsOf = streamsOf;
    this.#visible = db.prepare(
      `SELECT 1 AS found FROM game_stream_events e
       WHERE e.game_id = ?
         AND e.viewer_class IN ('spectator', ?, ?)
         AND e.type <> 'MediaReady'
         AND instr(e.payload_json, ?) > 0
         AND NOT (
           e.type = 'MessagePosted' AND EXISTS (
             SELECT 1 FROM game_stream_events d
             WHERE d.game_id = e.game_id AND d.viewer_class = e.viewer_class
               AND d.type = 'MessageDeleted'
               AND json_extract(d.payload_json, '$.payload.messageId')
                 = json_extract(e.payload_json, '$.payload.messageId')
           )
         )
       LIMIT 1`,
    );
  }

  async canSee(userId: string, record: MediaRecord): Promise<boolean> {
    if (record.gameId === null) return false;
    const streams = await this.#streamsOf(record.gameId, userId);
    if (streams === undefined || streams.length !== 2) return false;
    // Media ids are random and unique, so the quoted id only matches an event
    // that names this file.
    return this.#visible.get(
      record.gameId,
      streams[0]!,
      streams[1]!,
      `"${record.id}"`,
    ) !== undefined;
  }
}
