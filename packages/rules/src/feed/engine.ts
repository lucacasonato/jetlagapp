// The decisions of the feed (03 §6): who may post where, what a message may
// hold, edits, deletes, reactions and markers. Pure: nothing here looks at
// media files or the clock beyond `ctx.now`. The server checks files before it
// builds the intent.
import { liveCurses, timerEnd } from "../curses/rules.ts";
import type { CurseInstance } from "../curses/state.ts";
import {
  activePlayers,
  member,
  type MembershipId,
  type RosterMember,
  type Side,
  sideOf,
} from "../game/state.ts";
import {
  accept,
  type DecideContext,
  type Decision,
  type EventDraft,
  type Id,
  reject,
  type Rejection,
} from "../harness.ts";
import {
  activeRun,
  currentRun,
  type PlayEvent,
  type PlayState,
} from "../run/state.ts";
import { hasControl, parseMarkdown } from "./markdown.ts";
import type { MarkdownProblem } from "./markdown.ts";
import {
  type ChannelRef,
  EDIT_WINDOW,
  type EditedBody,
  type FeedEvent,
  type FeedEventType,
  type FeedIntent,
  type FeedMessage,
  type FeedState,
  feedVisibility,
  MAX_LABEL_LENGTH,
  MAX_MEDIA_PER_MESSAGE,
  MAX_MENTIONS,
  MAX_REACTIONS_PER_MEMBER,
  MAX_REACTIONS_PER_MESSAGE,
  MAX_VOICE_DURATION,
  type MessageBody,
  type MessageId,
  type NewBody,
  parseChannel,
  type RichText,
  type SoftBlockOverride,
} from "./state.ts";
import { createVisibility } from "../visibility.ts";

type Draft = EventDraft<PlayEvent>;
type FeedIntentOf<T extends FeedIntent["type"]> = Extract<
  FeedIntent,
  { type: T }
>;

const vis = createVisibility<FeedEvent>(feedVisibility);
const no = (code: string, params?: Rejection["params"]) =>
  reject<PlayEvent>(code, params);

export const feedOf = (state: PlayState): FeedState => state.feed;

function draft<T extends FeedEventType>(
  type: T,
  payload: Extract<FeedEvent, { type: T }>["payload"],
  runId?: string,
): Draft {
  return {
    type,
    payload,
    ...(runId === undefined ? {} : { runId }),
    visibility: vis.visibilityOf(type, payload as never),
  } as unknown as Draft;
}

// ---------------------------------------------------------------------------
// Soft block

/**
 * Curse effects that ask the seekers not to talk to each other. The feed only
 * warns (03 `Composer.softBlock`): the sender may send anyway.
 */
export const SOFT_BLOCK_RULES: ReadonlySet<string> = new Set([
  "zipped_lip_no_speech",
]);

export interface SoftBlock {
  curseId: Id<"CurseInstance">;
  ruleId: string;
  /** Game-clock end of the curse. `null` while the game clock is stopped. */
  until: Temporal.Instant | null;
}

function blockingCurse(state: PlayState): CurseInstance | undefined {
  return liveCurses(state).find((c) =>
    c.timed !== null && !c.timed.expired && SOFT_BLOCK_RULES.has(c.timed.ruleId)
  );
}

/**
 * The soft block that applies when `who` writes to `channel`, or `null`. It
 * covers what a seeker writes for other seekers: the Seekers channel and the
 * chat of a seeker team. Everyone is read by the hider too, so it is not
 * blocked.
 */
export function chatSoftBlock(
  state: PlayState,
  who: RosterMember,
  channel: ChannelRef,
): SoftBlock | null {
  if (channel.kind === "everyone") return null;
  if (sideOf(state.game, who) !== "seeker_side") return null;
  const curse = blockingCurse(state);
  if (curse === undefined || curse.timed === null) return null;
  return {
    curseId: curse.id,
    ruleId: curse.timed.ruleId,
    until: timerEnd(state, "curse_duration", curse.timed.timer),
  };
}

/**
 * Cards that let the hider post a location into a channel the seekers read.
 * No card in the catalog does this yet, so the hider's pins stay in the hider
 * team's chat. TODO(RULES-11b): name the cards here when one needs it.
 */
export const LOCATION_SHARE_CARDS: ReadonlySet<string> = new Set();

function hiderMayShareLocation(state: PlayState): boolean {
  return liveCurses(state).some((c) => LOCATION_SHARE_CARDS.has(c.defId));
}

// ---------------------------------------------------------------------------
// Audience

interface Audience {
  recipients: readonly MembershipId[] | null;
}

/** The members who can read `channel` as it is now, or `null` if it is not open to `who` for posting. */
function postAudience(
  state: PlayState,
  who: RosterMember,
  channel: ChannelRef,
): Audience | null {
  const players = activePlayers(state.game);
  switch (channel.kind) {
    case "everyone":
      return { recipients: null };
    case "seekers": {
      // One run: the channel closes with the run (03 §6.1).
      if (activeRun(state) === undefined) return null;
      if (sideOf(state.game, who) !== "seeker_side") return null;
      return {
        recipients: players
          .filter((m) => sideOf(state.game, m) === "seeker_side")
          .map((m) => m.id),
      };
    }
    case "team": {
      if (who.teamId !== channel.teamId) return null;
      return {
        recipients: players.filter((m) => m.teamId === channel.teamId)
          .map((m) => m.id),
      };
    }
  }
}

/** May `who` see this message? Public ones: any member who has not left. */
function canSee(
  state: PlayState,
  who: MembershipId,
  message: FeedMessage,
): boolean {
  if (state.game.leftMembers.includes(who)) return false;
  if (message.recipients === null) return member(state.game, who) !== undefined;
  return message.recipients.includes(who);
}

const isPlayer = (state: PlayState, m: RosterMember | undefined) =>
  m !== undefined && m.role === "player" && m.teamId !== null &&
  !state.game.leftMembers.includes(m.id);

// ---------------------------------------------------------------------------
// Text

const TEXT_PROBLEMS: Record<MarkdownProblem, string> = {
  empty: "error.feed_text_empty",
  too_long: "error.feed_text_too_long",
  invalid_characters: "error.feed_text_invalid",
  html: "error.feed_text_html",
  unsafe_link: "error.feed_link_unsafe",
  too_complex: "error.feed_text_too_complex",
};

function richText(source: string): RichText | Rejection {
  const parsed = parseMarkdown(source);
  if (!parsed.ok) return { code: TEXT_PROBLEMS[parsed.problem] };
  return { text: parsed.text, blocks: parsed.blocks };
}

const isRejection = (value: RichText | Rejection): value is Rejection =>
  "code" in value;

// Emoji: one flag (a country's, or a region's as a tag sequence), keycap, or
// pictographic sequence with joiners and modifiers.
const EMOJI =
  /^(?:\p{Regional_Indicator}{2}|\u{1F3F4}[\u{E0020}-\u{E007E}]+\u{E007F}|[#*0-9]️?⃣|\p{Extended_Pictographic}(?:️|\p{Emoji_Modifier})?(?:‍\p{Extended_Pictographic}(?:️|\p{Emoji_Modifier})?)*)$/u;

export const isEmoji = (value: string): boolean =>
  value.length <= 32 && EMOJI.test(value);

/** Checks and converts the body of a new message. */
function newBody(
  state: PlayState,
  body: NewBody,
  mentions: readonly MembershipId[],
  recipients: readonly MembershipId[] | null,
): MessageBody | Rejection {
  switch (body.kind) {
    case "text": {
      const text = richText(body.text);
      if (isRejection(text)) return text;
      const checked = mentionsOf(state, mentions, recipients);
      if ("code" in checked) return checked;
      return { kind: "text", ...text, mentions: checked.ids };
    }
    case "media": {
      const n = body.items.length;
      if (n < 1 || n > MAX_MEDIA_PER_MESSAGE) {
        return {
          code: "error.feed_media_count",
          params: { max: MAX_MEDIA_PER_MESSAGE },
        };
      }
      if (new Set(body.items.map((i) => i.mediaId)).size !== n) {
        return { code: "error.feed_media_duplicate" };
      }
      let caption: RichText | null = null;
      if (body.caption !== null && body.caption.trim() !== "") {
        const parsed = richText(body.caption);
        if (isRejection(parsed)) return parsed;
        caption = parsed;
      }
      return { kind: "media", items: body.items, caption };
    }
    case "voice": {
      const { duration } = body;
      if (
        Temporal.Duration.compare(
            duration,
            Temporal.Duration.from({ seconds: 0 }),
          ) <= 0 ||
        Temporal.Duration.compare(duration, MAX_VOICE_DURATION) > 0
      ) {
        return {
          code: "error.feed_voice_duration",
          params: { max: MAX_VOICE_DURATION.toString() },
        };
      }
      return body;
    }
    case "location": {
      const { lat, lon } = body.point;
      if (
        !Number.isFinite(lat) || !Number.isFinite(lon) ||
        Math.abs(lat) > 90 || Math.abs(lon) > 180
      ) return { code: "error.feed_location_invalid" };
      const label = body.label?.trim() ?? "";
      if (
        [...label].length > MAX_LABEL_LENGTH ||
        hasControl(label, false)
      ) return { code: "error.feed_location_label_invalid" };
      return {
        kind: "location",
        point: { lat, lon },
        label: label === "" ? null : label,
      };
    }
  }
}

function mentionsOf(
  state: PlayState,
  mentions: readonly MembershipId[],
  recipients: readonly MembershipId[] | null,
): { ids: MembershipId[] } | Rejection {
  const ids = [...new Set(mentions)];
  if (ids.length > MAX_MENTIONS) return { code: "error.feed_mentions_invalid" };
  const allowed = recipients ??
    activePlayers(state.game).map((m) => m.id);
  if (!ids.every((id) => allowed.includes(id))) {
    return { code: "error.feed_mentions_invalid" };
  }
  return { ids };
}

// ---------------------------------------------------------------------------
// Decide

/** Decides a feed intent. `ctx.actor` is the sender's membership. */
export function decideFeed(
  state: PlayState,
  intent: FeedIntent,
  ctx: DecideContext,
): Decision<PlayEvent> {
  if (intent.type === "ReportMediaReady") {
    if (ctx.actor !== "system") return no("error.system_only");
    return reportMediaReady(state, intent);
  }
  if (ctx.actor === "system" || ctx.actor === "timer") {
    return no("error.system_only");
  }
  const actor = member(state.game, ctx.actor);
  if (actor === undefined || state.game.leftMembers.includes(actor.id)) {
    return no("error.feed_not_a_member");
  }
  // Chat stays open during pauses and rests: players use it for safety.
  const status = state.game.status;
  if (status !== "in_progress" && status !== "completed") {
    return no("error.feed_unavailable");
  }
  switch (intent.type) {
    case "PostMessage":
      return post(state, intent, actor);
    case "EditMessage":
      return edit(state, intent, ctx, actor);
    case "DeleteMessage":
      return remove(state, intent, actor);
    case "AddReaction":
      return react(state, intent, actor, true);
    case "RemoveReaction":
      return react(state, intent, actor, false);
    case "MarkChannelRead":
      return markRead(state, intent, actor);
    case "MarkVoicePlayed":
      return markPlayed(state, intent, actor);
  }
}

function post(
  state: PlayState,
  intent: FeedIntentOf<"PostMessage">,
  actor: RosterMember,
): Decision<PlayEvent> {
  const { payload } = intent;
  const feed = feedOf(state);
  const messageId = `msg_${intent.intentId}` as MessageId;
  // A retry of an intent that went through.
  if (feed.messages[messageId] !== undefined) return accept<PlayEvent>();

  if (!isPlayer(state, actor)) return no("error.feed_read_only");
  const channel = parseChannel(payload.channel);
  if (channel === null) return no("error.feed_channel_unknown");
  const audience = postAudience(state, actor, channel);
  if (audience === null) {
    return no("error.feed_channel_forbidden", { channel: payload.channel });
  }

  const body = newBody(
    state,
    payload.body,
    payload.mentions ?? [],
    audience.recipients,
  );
  if ("code" in body) return no(body.code, body.params);

  const side: Side = sideOf(state.game, actor);
  if (
    body.kind === "location" && side === "hider_team" &&
    channel.kind === "everyone" && !hiderMayShareLocation(state)
  ) {
    return no("error.feed_hider_location_private");
  }

  let override: SoftBlockOverride | null = null;
  const block = chatSoftBlock(state, actor, channel);
  if (block !== null) {
    if (payload.overrideSoftBlock !== true) {
      return no("error.feed_soft_block", {
        curse: block.ruleId,
        ...(block.until === null ? {} : { until: block.until.toString() }),
      });
    }
    override = { curseId: block.curseId, ruleId: block.ruleId };
  }

  if (payload.replyTo !== undefined) {
    const parent = feed.messages[payload.replyTo];
    if (
      parent === undefined || parent.channel !== payload.channel ||
      parent.deleted || !canSee(state, actor.id, parent)
    ) return no("error.feed_reply_unknown");
  }

  return accept<PlayEvent>(draft("MessagePosted", {
    messageId,
    channel: payload.channel,
    recipients: audience.recipients,
    author: actor.id,
    body,
    replyTo: payload.replyTo ?? null,
    softBlockOverridden: override,
  }, currentRun(state)?.id));
}

function visibleMessage(
  state: PlayState,
  id: MessageId,
  who: MembershipId,
): FeedMessage | undefined {
  const message = feedOf(state).messages[id];
  return message !== undefined && canSee(state, who, message)
    ? message
    : undefined;
}

function edit(
  state: PlayState,
  intent: FeedIntentOf<"EditMessage">,
  ctx: DecideContext,
  actor: RosterMember,
): Decision<PlayEvent> {
  const message = visibleMessage(state, intent.payload.messageId, actor.id);
  if (message === undefined) return no("error.feed_message_unknown");
  if (message.author !== actor.id) return no("error.feed_not_author");
  if (message.deleted) return no("error.feed_message_deleted");
  if (message.kind !== "text" && message.kind !== "media") {
    return no("error.feed_not_editable");
  }
  const age = message.at.until(ctx.now);
  if (Temporal.Duration.compare(age, EDIT_WINDOW) > 0) {
    return no("error.feed_edit_window_over", {
      window: EDIT_WINDOW.toString(),
    });
  }

  let body: EditedBody;
  if (message.kind === "text") {
    const text = richText(intent.payload.text);
    if (isRejection(text)) return no(text.code, text.params);
    body = { kind: "text", ...text };
  } else if (intent.payload.text.trim() === "") {
    body = { kind: "media", caption: null };
  } else {
    const caption = richText(intent.payload.text);
    if (isRejection(caption)) return no(caption.code, caption.params);
    body = { kind: "media", caption };
  }
  return accept<PlayEvent>(draft("MessageEdited", {
    messageId: message.id,
    channel: message.channel,
    recipients: message.recipients,
    author: message.author,
    body,
  }));
}

function remove(
  state: PlayState,
  intent: FeedIntentOf<"DeleteMessage">,
  actor: RosterMember,
): Decision<PlayEvent> {
  const message = visibleMessage(state, intent.payload.messageId, actor.id);
  if (message === undefined) return no("error.feed_message_unknown");
  if (message.author !== actor.id) return no("error.feed_not_author");
  if (message.deleted) return accept<PlayEvent>();
  return accept<PlayEvent>(draft("MessageDeleted", {
    messageId: message.id,
    channel: message.channel,
    recipients: message.recipients,
    author: message.author,
  }));
}

function react(
  state: PlayState,
  intent: FeedIntentOf<"AddReaction" | "RemoveReaction">,
  actor: RosterMember,
  add: boolean,
): Decision<PlayEvent> {
  const message = visibleMessage(state, intent.payload.messageId, actor.id);
  if (message === undefined) return no("error.feed_message_unknown");
  if (!isPlayer(state, actor)) return no("error.feed_read_only");
  const { emoji } = intent.payload;
  if (!isEmoji(emoji)) return no("error.feed_emoji_invalid");
  if (message.deleted) return no("error.feed_message_deleted");
  const mine = (message.reactions[emoji] ?? []).includes(actor.id);
  if (add === mine) return accept<PlayEvent>();
  if (
    add && !(emoji in message.reactions) &&
    Object.keys(message.reactions).length >= MAX_REACTIONS_PER_MESSAGE
  ) return no("error.feed_reaction_limit");
  if (
    add &&
    Object.values(message.reactions).filter((by) => by.includes(actor.id))
        .length >= MAX_REACTIONS_PER_MEMBER
  ) return no("error.feed_reaction_limit");
  return accept<PlayEvent>(draft(add ? "ReactionAdded" : "ReactionRemoved", {
    messageId: message.id,
    channel: message.channel,
    recipients: message.recipients,
    emoji,
    by: actor.id,
  }));
}

function markRead(
  state: PlayState,
  intent: FeedIntentOf<"MarkChannelRead">,
  actor: RosterMember,
): Decision<PlayEvent> {
  const message = visibleMessage(state, intent.payload.upTo, actor.id);
  if (message === undefined || message.channel !== intent.payload.channel) {
    return no("error.feed_message_unknown");
  }
  const read = feedOf(state).reads[actor.id]?.[message.channel] ?? 0;
  if (read >= message.n) return accept<PlayEvent>();
  return accept<PlayEvent>(draft("ChannelRead", {
    membershipId: actor.id,
    channel: message.channel,
    upTo: message.id,
  }));
}

function markPlayed(
  state: PlayState,
  intent: FeedIntentOf<"MarkVoicePlayed">,
  actor: RosterMember,
): Decision<PlayEvent> {
  const message = visibleMessage(state, intent.payload.messageId, actor.id);
  if (message === undefined) return no("error.feed_message_unknown");
  if (message.kind !== "voice") return no("error.feed_not_voice");
  if (message.deleted || message.author === actor.id) {
    return accept<PlayEvent>();
  }
  if (message.played.includes(actor.id)) return accept<PlayEvent>();
  // The sender sees who listened, but only on their own side: a hider who
  // plays a seeker's voice message would otherwise show the seekers that they
  // are online and listening.
  const sender = member(state.game, message.author);
  const sameSide = sender !== undefined && isPlayer(state, sender) &&
    isPlayer(state, actor) &&
    sideOf(state.game, sender) === sideOf(state.game, actor);
  return accept<PlayEvent>(draft("VoicePlayed", {
    messageId: message.id,
    by: actor.id,
    author: message.author,
    notify: sameSide ? [actor.id, message.author] : [actor.id],
  }));
}

function reportMediaReady(
  state: PlayState,
  intent: FeedIntentOf<"ReportMediaReady">,
): Decision<PlayEvent> {
  const feed = feedOf(state);
  const { payload } = intent;
  const id = feed.media[payload.mediaId];
  if (id === undefined || feed.ready.includes(payload.mediaId)) {
    return accept<PlayEvent>();
  }
  const message = feed.messages[id]!;
  return accept<PlayEvent>({
    ...draft("MediaReady", {
      messageId: message.id,
      channel: message.channel,
      recipients: message.recipients,
      mediaId: payload.mediaId,
      width: payload.width,
      height: payload.height,
      duration: payload.duration,
      waveform: payload.waveform,
    }),
    actor: "system",
  } as Draft);
}
