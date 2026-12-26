// The feed service (03 §6): the HTTP side of chat. It checks what only the
// server can check (that a file is the sender's, committed once, of the right
// kind), builds the intent, and hands it to the game's actor. The rules decide
// who may post where; every answer comes back as a problem code.
import { type MessageView, type ProblemCode, PROBLEMS } from "@jetlag/api";
import {
  activePlayers,
  activeRun,
  chatSoftBlock,
  type EventActor,
  type FeedChannel,
  type FeedIntent,
  type MediaRef,
  type MembershipId,
  type MessageId,
  type NewBody,
  parseChannel,
  type PlayState,
  type Rejection,
  type RosterMember,
  sideOf,
} from "@jetlag/rules";
import type { Clock } from "@jetlag/time";
import { mediaKindOf } from "@jetlag/api";
import type { SubmitResult } from "../game/actor.ts";
import { problem } from "../api/problems.ts";
import type { MediaService } from "../media/service.ts";
import type { MediaRecord, MediaStore } from "../media/store.ts";
import type { MembershipLookup } from "../realtime/viewers.ts";
import type { FeedReads, HistoryPage } from "./read.ts";

/** One game as the feed needs it. */
export interface FeedGame {
  state(): PlayState;
  submit(request: {
    intent: FeedIntent;
    userId: string | null;
    actor: EventActor;
    receivedAt: Temporal.Instant;
  }): Promise<SubmitResult>;
}

export interface FeedGames {
  /** `undefined` when there is no such game. */
  game(gameId: string): Promise<FeedGame | undefined>;
}

export interface FeedServiceOptions {
  games: FeedGames;
  members: MembershipLookup;
  reads: FeedReads;
  clock: Clock;
  /** Without them, only text and location messages can be sent. */
  media?: { service: MediaService; store: MediaStore };
}

export interface ChannelView {
  id: string;
  kind: "everyone" | "seekers" | "team";
  teamId: string | null;
  runId: string | null;
  canPost: boolean;
  unread: number;
  lastMessageId: string | null;
  softBlock: { rule: string; until: Temporal.Instant | null } | null;
}

export type PostBody =
  | { kind: "text"; text: string }
  | { kind: "media"; mediaIds: readonly string[]; caption?: string }
  | { kind: "voice"; mediaId: string; duration: Temporal.Duration }
  | {
    kind: "location";
    point: { lat: number; lon: number };
    label?: string;
  };

export interface Receipt {
  messageId: string;
  receivedAt: Temporal.Instant;
}

/** Statuses of a file that may still go into a message. */
const USABLE = new Set([
  "pending",
  "uploading",
  "uploaded",
  "processing",
  "ready",
]);

/**
 * `error.feed_soft_block` is the problem `feed.soft_block`. A rejection the
 * rules raise that has no problem code is a server bug.
 */
export function problemOfRejection(error: Rejection) {
  const code = error.code.startsWith("error.feed_")
    ? `feed.${error.code.slice("error.feed_".length)}`
    : error.code === "error.system_only"
    ? "auth.forbidden"
    : "server.internal";
  const known = Object.hasOwn(PROBLEMS, code)
    ? code as ProblemCode
    : "server.internal";
  return problem(
    known,
    error.params === undefined ? {} : {
      params: { ...error.params },
    },
  );
}

export class FeedService {
  readonly #o: FeedServiceOptions;

  constructor(options: FeedServiceOptions) {
    this.#o = options;
  }

  async #open(userId: string, gameId: string): Promise<{
    game: FeedGame;
    member: RosterMember;
    state: PlayState;
  }> {
    const membership = this.#o.members.membershipOf(gameId, userId);
    const game = await this.#o.games.game(gameId);
    if (membership === undefined || game === undefined) {
      throw problem("auth.forbidden");
    }
    const state = game.state();
    const member = state.game.config.roster.members.find((m) =>
      m.id === membership
    );
    if (member === undefined || state.game.leftMembers.includes(member.id)) {
      throw problem("auth.forbidden");
    }
    return { game, member, state };
  }

  // -- reads -----------------------------------------------------------------

  async channels(userId: string, gameId: string): Promise<ChannelView[]> {
    const { member, state } = await this.#open(userId, gameId);
    const player = member.role === "player" && member.teamId !== null;
    const run = activeRun(state);
    const list: ChannelView[] = [];
    const unread = (channel: string) => {
      const read = state.feed.reads[member.id]?.[channel] ?? 0;
      let count = 0;
      let last: { n: number; id: string } | null = null;
      for (const m of Object.values(state.feed.messages)) {
        if (m.channel !== channel || m.deleted) continue;
        if (m.recipients !== null && !m.recipients.includes(member.id)) {
          continue;
        }
        if (last === null || m.n > last.n) last = { n: m.n, id: m.id };
        if (m.n > read && m.author !== member.id) count++;
      }
      return { count, last: last?.id ?? null };
    };
    const add = (
      id: string,
      kind: ChannelView["kind"],
      extra: { teamId?: string; runId?: string },
    ) => {
      const ref = parseChannel(id)!;
      const u = unread(id);
      const block = chatSoftBlock(state, member, ref);
      list.push({
        id,
        kind,
        teamId: extra.teamId ?? null,
        runId: extra.runId ?? null,
        canPost: player && (kind !== "seekers" || run !== undefined),
        unread: u.count,
        lastMessageId: u.last,
        softBlock: block === null
          ? null
          : { rule: block.ruleId, until: block.until },
      });
    };
    add("everyone", "everyone", {});
    if (
      player && run !== undefined &&
      sideOf(state.game, member) === "seeker_side"
    ) {
      add("seekers", "seekers", { runId: run.id });
    }
    if (player) {
      // A team of one has nobody to talk to (03 §6.1).
      const mates = activePlayers(state.game).filter((m) =>
        m.teamId === member.teamId
      );
      if (mates.length > 1) {
        add(`team:${member.teamId}`, "team", { teamId: member.teamId! });
      }
    }
    return list;
  }

  async history(
    userId: string,
    gameId: string,
    input: { channel: string; before?: string | undefined; limit: number },
  ): Promise<HistoryPage> {
    const { member } = await this.#open(userId, gameId);
    if (parseChannel(input.channel) === null) {
      throw problem("feed.channel_unknown");
    }
    const before = input.before === undefined ? null : Number(input.before);
    if (before !== null && !Number.isSafeInteger(before)) {
      throw problem("request.malformed");
    }
    return this.#o.reads.history({
      gameId,
      membership: member.id,
      channel: input.channel,
      before,
      limit: input.limit,
    });
  }

  // -- writes ----------------------------------------------------------------

  async #submit(
    userId: string,
    gameId: string,
    intent: FeedIntent,
    onReplay?: () => void,
  ): Promise<{ receivedAt: Temporal.Instant; result: SubmitResult }> {
    const { game, member } = await this.#open(userId, gameId);
    const result = await game.submit({
      intent,
      userId,
      actor: member.id,
      receivedAt: this.#o.clock.now(),
    });
    if (result.replayed) onReplay?.();
    if (!result.ok) throw problemOfRejection(result.error);
    // The game's own record answers a retry: the first receipt time, and the
    // first rejection, whatever the clock says now.
    return { receivedAt: result.receivedAt, result };
  }

  /** Checks the files of a media or voice message and turns them into refs. */
  #files(
    userId: string,
    gameId: string,
    ids: readonly string[],
    want: "visual" | "audio",
  ): { refs: MediaRef[]; records: MediaRecord[] } {
    const store = this.#o.media?.store;
    if (store === undefined) throw problem("media.unavailable");
    const refs: MediaRef[] = [];
    const records: MediaRecord[] = [];
    for (const id of ids) {
      const record = store.get(id);
      const kind = record === undefined ? undefined : mediaKindOf(record.mime);
      if (
        record === undefined || record.ownerUserId !== userId ||
        record.gameId !== gameId || record.purpose !== "chat" ||
        !USABLE.has(record.status) || record.committedAt !== null ||
        kind === undefined || (want === "audio") !== (kind === "audio")
      ) {
        throw problem("feed.media_unavailable");
      }
      records.push(record);
      if (kind !== "audio") refs.push({ mediaId: id, kind });
    }
    return { refs, records };
  }

  async post(
    userId: string,
    gameId: string,
    key: string,
    input: {
      channel: string;
      body: PostBody;
      replyTo?: string | undefined;
      mentions?: readonly string[] | undefined;
      overrideSoftBlock?: boolean | undefined;
    },
    onReplay?: () => void,
  ): Promise<Receipt> {
    const messageId = `msg_${key}` as MessageId;
    const { state } = await this.#open(userId, gameId);
    // A retry of a message that went through, after the answer was lost.
    const known = state.feed.messages[messageId];
    if (known !== undefined) {
      onReplay?.();
      return { messageId, receivedAt: known.at };
    }

    let body: NewBody;
    let records: MediaRecord[] = [];
    switch (input.body.kind) {
      case "text":
        body = input.body;
        break;
      case "media": {
        const files = this.#files(
          userId,
          gameId,
          input.body.mediaIds,
          "visual",
        );
        records = files.records;
        body = {
          kind: "media",
          items: files.refs,
          caption: input.body.caption ?? null,
        };
        break;
      }
      case "voice": {
        records = this.#files(userId, gameId, [input.body.mediaId], "audio")
          .records;
        body = {
          kind: "voice",
          mediaId: input.body.mediaId,
          duration: input.body.duration,
        };
        break;
      }
      case "location":
        body = {
          kind: "location",
          point: input.body.point,
          label: input.body.label ?? null,
        };
        break;
    }

    const { receivedAt } = await this.#submit(userId, gameId, {
      type: "PostMessage",
      intentId: key,
      payload: {
        channel: input.channel as FeedChannel,
        body,
        ...(input.replyTo === undefined
          ? {}
          : { replyTo: input.replyTo as MessageId }),
        ...(input.mentions === undefined
          ? {}
          : { mentions: input.mentions as readonly MembershipId[] }),
        ...(input.overrideSoftBlock === true
          ? { overrideSoftBlock: true }
          : {}),
      },
    }, onReplay);

    // The message is in the log. Now the files are spent, and the ones the
    // worker already finished tell the members so.
    for (const record of records) {
      this.#o.media!.service.markCommitted(record.id, receivedAt);
      if (record.status === "ready") await this.mediaReady(record.id);
    }
    return { messageId, receivedAt };
  }

  async edit(
    userId: string,
    gameId: string,
    key: string,
    messageId: string,
    text: string,
    onReplay?: () => void,
  ): Promise<Receipt> {
    const { receivedAt } = await this.#submit(userId, gameId, {
      type: "EditMessage",
      intentId: key,
      payload: { messageId: messageId as MessageId, text },
    }, onReplay);
    return { messageId, receivedAt };
  }

  async delete(
    userId: string,
    gameId: string,
    key: string,
    messageId: string,
    onReplay?: () => void,
  ): Promise<Receipt> {
    const { receivedAt } = await this.#submit(userId, gameId, {
      type: "DeleteMessage",
      intentId: key,
      payload: { messageId: messageId as MessageId },
    }, onReplay);
    return { messageId, receivedAt };
  }

  async react(
    userId: string,
    gameId: string,
    key: string,
    messageId: string,
    emoji: string,
    active: boolean,
    onReplay?: () => void,
  ): Promise<Receipt> {
    const { receivedAt } = await this.#submit(userId, gameId, {
      type: active ? "AddReaction" : "RemoveReaction",
      intentId: key,
      payload: { messageId: messageId as MessageId, emoji },
    }, onReplay);
    return { messageId, receivedAt };
  }

  async markRead(
    userId: string,
    gameId: string,
    key: string,
    channel: string,
    upTo: string,
    onReplay?: () => void,
  ): Promise<Receipt> {
    const { receivedAt } = await this.#submit(userId, gameId, {
      type: "MarkChannelRead",
      intentId: key,
      payload: { channel: channel as FeedChannel, upTo: upTo as MessageId },
    }, onReplay);
    return { messageId: upTo, receivedAt };
  }

  async markPlayed(
    userId: string,
    gameId: string,
    key: string,
    messageId: string,
    onReplay?: () => void,
  ): Promise<Receipt> {
    const { receivedAt } = await this.#submit(userId, gameId, {
      type: "MarkVoicePlayed",
      intentId: key,
      payload: { messageId: messageId as MessageId },
    }, onReplay);
    return { messageId, receivedAt };
  }

  /**
   * The media worker finished a chat file (`media.ready`). Puts the size,
   * duration and waveform into the log for the members who see the message.
   * `startServer` calls this from `MediaProcessor.onReady`.
   */
  async mediaReady(mediaId: string): Promise<void> {
    const media = this.#o.media;
    const record = media?.store.get(mediaId);
    if (
      media === undefined || record === undefined || record.gameId === null ||
      record.purpose !== "chat" || record.status !== "ready"
    ) return;
    const waveform = await media.service.waveformOf(record);
    const game = await this.#o.games.game(record.gameId);
    if (game === undefined) return;
    await game.submit({
      intent: {
        type: "ReportMediaReady",
        intentId: `media-ready:${mediaId}`,
        payload: {
          mediaId,
          width: record.width,
          height: record.height,
          duration: record.duration,
          waveform,
        },
      },
      userId: null,
      actor: "system",
      receivedAt: this.#o.clock.now(),
    });
  }
}

export type { MessageView };
