// The controller of the Feed tab (03 §6, §9.3, §9.9). It follows the open
// game and the outbox, folds the chat in the viewer's streams into the items
// the list draws, and sends what the viewer does through the outbox: messages,
// edits, deletes, reactions and the read and played markers. Media goes with
// the message record and uploads when the record is sent (`MediaService`).
//
// It belongs to the game shell, not to the tab: a voice message keeps playing
// when the viewer goes to another tab, the "while you were offline" card is
// kept, and the tab bar shows the unread count.
//
// A hider writing to a channel seekers read attaches pictures through the
// page (`attachFiles`), not the bridge, so the redactor can hide details
// before they go out: the original file stays here and the picture that is
// sent is made from it with the marks burned in.
import type { StreamItem } from "@jetlag/api/realtime";
import { isBridgeError } from "@jetlag/bridge";
import type { AudioRecording, MediaFile } from "@jetlag/bridge";
import type { SyncState } from "@jetlag/client";
import {
  activeRun,
  chatSoftBlock,
  type MembershipId,
  parseChannel,
  plainText,
  type PlayState,
} from "@jetlag/rules";
import type {
  AttachmentItem,
  ComposerVoice,
  FeedItem,
  FeedPosition,
  MediaItem,
  RecordedVoice,
  RedactMark,
  ReplyPreview,
  SystemItem,
  TextContent,
} from "@jetlag/ui";
import type { SeekerQuestion } from "@jetlag/ui";
import { ref } from "../screens.ts";
import { bridgeRecorder, type RecorderBridge } from "./bridge-recorder.ts";
import {
  awayFor,
  CATCH_UP_AFTER,
  catchUpOf,
  type ChannelFile,
  channelsOf,
  type ChatLog,
  feedItemsOf,
  fileFailureOf,
  isMarkerRecord,
  isSoftBlock,
  mediaOfChannel,
  messageIdOf,
  nameOrUnknown,
  type OfflineWindow,
  parseChat,
  type Participant,
  pendingOf,
  readMark,
  type ShownMessage,
  shownMessages,
  systemLinesOf,
  unreadByChannel,
} from "./feed-model.ts";
import { effectiveRead, readThrough, unreadAtVisit } from "./feed-read.ts";
import type { GameController, GameReady } from "./game.ts";
import type { MediaService } from "./media-service.ts";
import { BUBBLE_WIDTH } from "./media-variants.ts";
import { type PreparedPhoto, preparePhoto, releasePhoto } from "./photo.ts";
import {
  memoryReminder,
  type RedactChange,
  RedactDraft,
  type RedactReminder,
} from "./redact.ts";
import { deriveCurses } from "./curse-model.ts";
import { seekerView } from "./questions-model.ts";
import { userText } from "./user-text.ts";
import type { VoicePlayer } from "./voice-player.ts";
import type { FeedCurse, FeedViewState, ViewerView } from "../../views/feed.ts";

export type FeedReady = FeedViewState & {
  readonly kind: "ready";
  /** This device's outbox items for this game. */
  readonly waiting: number;
};

export type FeedSnapshot = { readonly kind: "loading" } | FeedReady;

export interface FeedBridge extends RecorderBridge {
  capturePhoto(options: {
    lens: "default";
    maxEdge: number;
    quality: number;
  }): Promise<MediaFile>;
  pickFromLibrary(options: {
    kinds: ("image" | "video")[];
    multiple: boolean;
    maxEdge: number;
    quality: number;
  }): Promise<MediaFile[]>;
}

export interface FeedControllerOptions {
  game: GameController;
  media: MediaService;
  bridge: FeedBridge;
  /** `media.audio.v1` is there. */
  canRecord: boolean;
  /** `media.audioPause.v1` is there. */
  canPause?: boolean;
  connectivity: {
    state(): SyncState;
    onChange(listener: (state: SyncState) => void): () => void;
  };
  now(): Temporal.Instant;
  /** One clock sample from the server, so time after an outage is right. */
  syncClock(): Promise<void>;
  player: VoicePlayer;
  /** The viewer's position, once. `undefined`: it cannot be had. */
  locate(): Promise<{ lat: number; lon: number } | undefined>;
  openExternal(url: string): void;
  copy(text: string): Promise<void>;
  mono(): number;
  /** The hider's one-off voice hint. */
  hint: { seen(): boolean; markSeen(): void };
  /** Going to the Map tab. */
  openMap(): void;
  /** `true`: iOS maps links. */
  appleMaps: boolean;
  /** Whether the redactor's reminder was shown in a run. */
  reminder?: RedactReminder;
}

/** A picture the page attached, kept on this device until it is sent. */
interface HeldPicture {
  /** The file as picked. It never leaves the device. */
  readonly original: Blob;
  readonly prepared: PreparedPhoto;
  /** The redactor's marks, kept for the next time it opens. */
  edit: RedactDraft | undefined;
}

/** The largest edge of a picture sent in chat. */
const MAX_EDGE = 1600;
/** How long, after the connection is back, the length of the gap is judged. */
const GAP_JUDGED_FOR_MS = 15_000;
/** A return of the connection takes a new clock sample at most this often. */
const CLOCK_SYNC_EVERY = Temporal.Duration.from({ seconds: 30 });
const QUALITY = 0.8;

type Listener = () => void;

export class FeedController {
  readonly #o: FeedControllerOptions;
  readonly #listeners = new Set<Listener>();
  readonly #drafts = new Map<string, string>();
  #channel = "everyone";
  #unwatch: (() => void)[] = [];
  #snapshot: FeedSnapshot = { kind: "loading" };
  #log: ChatLog | undefined;
  #logKey = "";
  #replyTo: string | undefined;
  #editing: string | undefined;
  #attachments: MediaFile[] = [];
  readonly #held = new Map<string, HeldPicture>();
  /** The attachment open in the redactor, and its marks when it opened. */
  #redacting: { id: string; before: readonly RedactMark[] } | undefined;
  #heldCount = 0;
  readonly #fallbackReminder = memoryReminder();
  /** The message the media viewer was opened from, and the file it shows. */
  #viewer: { id: string; file: string | undefined } | undefined;
  #notice: TextContent | undefined;
  #failure: string | undefined;
  #restore: { n: number; channel: string; text: string } | undefined;
  #micDenied = false;
  /** The Feed tab is the one on screen. */
  #active = false;
  /** Counts the times the viewer came to the Feed tab. */
  #visit = 0;
  /** Where the unread line stays while the viewer is in a channel. */
  #anchor: { channel: string; first: string } | undefined;
  /**
   * Channels the viewer has come into during this visit: the line was decided
   * for them. A new visit decides again, from what is unread then.
   */
  readonly #decided = new Set<string>();
  /** What was read in a channel when the visit's line was decided. */
  readonly #readAtVisit = new Map<string, number>();
  /** Where the list opens in a channel, decided with the line. */
  readonly #starts = new Map<string, FeedPosition>();
  /** Where the viewer was in each channel when they last scrolled. */
  readonly #positions = new Map<string, FeedPosition>();
  /**
   * The newest message of a channel this device has shown the viewer, until
   * the server's marker catches up (it waits for a connection).
   */
  readonly #seen = new Map<string, { id: string; n: number }>();
  #lostAt: Temporal.Instant | undefined;
  #clockSyncedAt: Temporal.Instant | undefined;
  /** Media ids the log has said are ready. */
  readonly #readyMedia = new Set<string>();
  #window: OfflineWindow | undefined;
  /** The connection came back and how long it was away is being judged. */
  #gap: { readonly from: Temporal.Instant } | undefined;
  #gapTimer: ReturnType<typeof setTimeout> | undefined;
  /** The `n` last sent as a read marker, by channel. */
  readonly #marked = new Map<string, number>();
  #stopped = false;
  #outboxAttached = false;

  constructor(options: FeedControllerOptions) {
    this.#o = options;
  }

  snapshot(): FeedSnapshot {
    return this.#snapshot;
  }

  onChange(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  start(): void {
    const { game, media, player, connectivity } = this.#o;
    this.#unwatch.push(
      game.onChange(() => this.#recompute()),
      media.onChange(() => this.#recompute()),
      player.onChange(() => this.#recompute()),
      connectivity.onChange((state) => this.#connection(state)),
    );
    this.#recompute();
  }

  /** The outbox of the game exists once it is open: listen to it then. */
  #attachOutbox(): void {
    if (this.#outboxAttached) return;
    this.#outboxAttached = true;
    const { game } = this.#o;
    this.#unwatch.push(
      game.onOutboxEvent((event) => {
        // A refused edit, delete or reaction rolls back. Say so once.
        if (event.kind !== "rejected") return;
        const type = event.record.type;
        if (type === "PostMessage") return;
        if (type === "EditMessage" || type === "DeleteMessage") {
          this.#notice = ref("game.feed.notice.rolledBack");
        }
        void game.dismiss(event.record.requestId);
        this.#recompute();
      }),
    );
  }

  stop(): void {
    this.#stopped = true;
    clearTimeout(this.#gapTimer);
    for (const stop of this.#unwatch) stop();
    this.#unwatch = [];
    this.#o.player.dispose();
    this.#listeners.clear();
  }

  // -- reading ---------------------------------------------------------------

  /** Moves to another channel. An unknown one is Everyone. */
  selectChannel(id: string): void {
    const ready = this.#snapshot.kind === "ready" ? this.#snapshot : undefined;
    const known = ready?.channels.some((c) => c.id === id) ?? id === "everyone";
    const next = known ? id : "everyone";
    if (next === this.#channel) return;
    this.#channel = next;
    this.#replyTo = undefined;
    this.#editing = undefined;
    this.#releaseHeld(this.#attachments.map((f) => f.id));
    this.#attachments = [];
    this.#anchor = undefined;
    this.#decided.delete(next);
    this.#notice = undefined;
    this.#recompute();
  }

  get channel(): string {
    return this.#channel;
  }

  /**
   * The Feed tab comes on screen or goes away. Each time it comes, the line of
   * "new messages" is decided again, from the messages that are unread now:
   * what an earlier visit showed has been read, and is not new again. Messages
   * only count as read while the tab is on screen.
   */
  setActive(active: boolean): void {
    if (active === this.#active) return;
    this.#active = active;
    this.#anchor = undefined;
    this.#decided.clear();
    if (active) this.#visit += 1;
    if (!active) this.#sendMarks();
    this.#recompute();
  }

  /** Where the viewer is in the list, for the next time it opens. */
  rememberPosition(position: FeedPosition): void {
    if (!this.#active) return;
    this.#positions.set(this.#channel, position);
  }

  draftOf(channel: string): string {
    return this.#drafts.get(channel) ?? "";
  }

  setDraft(channel: string, text: string): void {
    if (text === "") this.#drafts.delete(channel);
    else this.#drafts.set(channel, text);
  }

  /**
   * The viewer has had the list scrolled so this item, and the ones above it,
   * were on screen. The newest message among them is the read marker. Nothing
   * is read while the tab is not on screen.
   */
  viewed(itemId: string): void {
    if (!this.#active) return;
    const game = this.#game();
    if (game === undefined || this.#snapshot.kind !== "ready") return;
    const channel = this.#channel;
    const messages = game.state.feed.messages;
    const through = readThrough(
      this.#snapshot.items.map((i) => i.id),
      itemId,
      (id) => {
        const m = messages[id];
        return m === undefined || m.channel !== channel || m.deleted
          ? undefined
          : m.n;
      },
    );
    if (through === undefined) return;
    if ((this.#seen.get(channel)?.n ?? 0) < through.n) {
      this.#seen.set(channel, through);
    }
    this.#sendMarks();
  }

  /** Sends the markers the server has not got yet, when there is a connection. */
  #sendMarks(): void {
    const game = this.#game();
    if (game === undefined) return;
    // Nobody waits for a marker: it is sent when there is a connection.
    if (this.#o.connectivity.state().kind === "offline") return;
    for (const [channel, seen] of this.#seen) {
      if (seen.n <= readMark(game.state, game.facts.viewer, channel)) {
        this.#seen.delete(channel);
        continue;
      }
      if ((this.#marked.get(channel) ?? 0) >= seen.n) continue;
      this.#marked.set(channel, seen.n);
      void this.#o.game.submit({
        type: "MarkChannelRead",
        payload: { channel, upTo: seen.id },
      }).catch((error: unknown) => console.error(error));
    }
  }

  // -- writing ---------------------------------------------------------------

  /** Sends the composer's text with what is attached. */
  async send(text: string, options: { override: boolean }): Promise<void> {
    const game = this.#game();
    if (game === undefined) return;
    const channel = this.#channel;
    this.#notice = undefined;
    if (this.#editing !== undefined) {
      const messageId = this.#editing;
      this.#editing = undefined;
      this.#drafts.delete(channel);
      await this.#o.game.submit({
        type: "EditMessage",
        payload: { messageId, text },
      });
      this.#recompute();
      return;
    }
    const files = this.#attachments;
    const body = files.length === 0 ? { kind: "text", text } : {
      kind: "media",
      files: files.map((f) => ({ id: f.id, kind: f.kind })),
      ...(text.trim() === "" ? {} : { caption: text }),
    };
    this.#attachments = [];
    this.#releaseHeld(files.map((f) => f.id), { keepUpload: true });
    this.#drafts.delete(channel);
    const replyTo = this.#replyTo;
    this.#replyTo = undefined;
    await this.#o.game.submit({
      type: "PostMessage",
      payload: {
        channel,
        body,
        ...(replyTo === undefined ? {} : { replyTo }),
        ...(options.override ? { overrideSoftBlock: true } : {}),
      },
    });
    this.#recompute();
  }

  /** A voice message the recorder finished. */
  async sendVoice(voice: RecordedVoice): Promise<void> {
    const uri = "uri" in voice.file ? voice.file.uri : undefined;
    const file = uri === undefined ? undefined : this.#recordings.get(uri);
    if (file === undefined) return;
    this.#recordings.delete(file.id);
    this.#o.media.remember(file);
    const channel = this.#channel;
    const replyTo = this.#replyTo;
    this.#replyTo = undefined;
    const block = this.#softBlockOf(channel);
    await this.#o.game.submit({
      type: "PostMessage",
      payload: {
        channel,
        body: {
          kind: "voice",
          file: { id: file.id, kind: "audio" },
          duration: voice.duration.toString(),
        },
        ...(replyTo === undefined ? {} : { replyTo }),
        ...(block === undefined ? {} : { overrideSoftBlock: true }),
      },
    });
    this.#recompute();
  }

  readonly #recordings = new Map<string, AudioRecording>();

  /** The recorder source and what it needs from the composer. */
  voice(): ComposerVoice | undefined {
    if (!this.#o.canRecord) return undefined;
    const source = bridgeRecorder({
      bridge: this.#o.bridge,
      maxDuration: Temporal.Duration.from({ minutes: 5 }),
      pausable: this.#o.canPause === true,
      mono: () => this.#o.mono(),
      onFile: (file) => this.#recordings.set(file.id, file),
    });
    return {
      source,
      // The browser or the shell asks when recording starts. Once it has
      // said no, pressing the mic says how to allow it.
      permission: this.#micDenied ? "denied" : "granted",
      onNeedPermission: () => {
        this.#notice = ref("game.feed.notice.micDenied");
        this.#recompute();
      },
      onRecorded: (voice) => void this.sendVoice(voice),
      onError: () => {
        this.#micDenied = true;
        this.#notice = ref("game.feed.notice.micDenied");
        this.#recompute();
      },
      onDiscard: (reason) => {
        if (reason === "failed") {
          this.#micDenied = true;
          this.#notice = ref("game.feed.notice.micDenied");
          this.#recompute();
        }
      },
    };
  }

  /** The hider has seen the voice hint. */
  dismissVoiceHint(): void {
    this.#o.hint.markSeen();
    this.#recompute();
  }

  // -- attachments -----------------------------------------------------------

  async capture(): Promise<void> {
    try {
      const file = await this.#o.bridge.capturePhoto({
        lens: "default",
        maxEdge: MAX_EDGE,
        quality: QUALITY,
      });
      this.#attach([file]);
    } catch (error) {
      // Cancelling the camera is not a failure; anything else is said.
      this.#attachFailed(error);
    }
  }

  async pick(): Promise<void> {
    try {
      const files = await this.#o.bridge.pickFromLibrary({
        kinds: ["image", "video"],
        multiple: true,
        maxEdge: MAX_EDGE,
        quality: QUALITY,
      });
      this.#attach(files);
    } catch (error) {
      // Cancelling the picker is not a failure; anything else is said.
      this.#attachFailed(error);
    }
  }

  #attachFailed(error: unknown): void {
    if (isBridgeError(error, "cancelled")) return;
    console.error(error);
    this.#notice = ref("game.feed.notice.attachFailed");
    this.#recompute();
  }

  #attach(files: readonly MediaFile[]): void {
    for (const file of files) this.#o.media.remember(file);
    this.#attachments = [...this.#attachments, ...files].slice(0, 10);
    this.#recompute();
  }

  removeAttachment(id: string): void {
    this.#attachments = this.#attachments.filter((f) => f.id !== id);
    this.#releaseHeld([id]);
    void this.#o.media.drop(id);
    this.#recompute();
  }

  /**
   * Pictures picked on the page. Each is re-encoded here, which drops its
   * metadata, and the original is kept for the redactor.
   */
  async attachFiles(files: readonly File[]): Promise<void> {
    for (const file of files) {
      if (!file.type.startsWith("image/")) continue;
      let prepared: PreparedPhoto;
      try {
        prepared = await preparePhoto(file, {
          maxSide: MAX_EDGE,
          quality: QUALITY,
        });
      } catch (error) {
        console.error(error);
        this.#notice = ref("game.feed.notice.unreadable");
        this.#recompute();
        continue;
      }
      if (this.#stopped) {
        releasePhoto(prepared);
        return;
      }
      const media = this.#heldFile(prepared);
      this.#held.set(media.id, { original: file, prepared, edit: undefined });
      this.#o.media.rememberHeld(media, prepared.blob, prepared.thumb.blob);
      this.#attachments = [...this.#attachments, media].slice(0, 10);
    }
    this.#recompute();
  }

  #heldFile(prepared: PreparedPhoto): MediaFile {
    this.#heldCount += 1;
    return {
      id: `page-${prepared.sha256.slice(0, 16)}-${this.#heldCount}`,
      kind: "image",
      mime: prepared.blob.type,
      bytes: prepared.blob.size,
      sha256: prepared.sha256,
      thumbSha256: prepared.thumb.sha256,
      width: prepared.width,
      height: prepared.height,
    };
  }

  #releaseHeld(
    ids: readonly string[],
    options: { keepUpload?: boolean } = {},
  ): void {
    for (const id of ids) {
      const held = this.#held.get(id);
      if (held === undefined) continue;
      this.#held.delete(id);
      releasePhoto(held.prepared);
      held.edit?.release();
      if (!options.keepUpload) void this.#o.media.drop(id);
      if (this.#redacting?.id === id) this.#redacting = undefined;
    }
  }

  /** Opens the redactor on an attached picture. */
  openRedact(id: string): void {
    const held = this.#held.get(id);
    const game = this.#game();
    if (held === undefined || game === undefined) return;
    const run = activeRun(game.state)?.id;
    held.edit ??= RedactDraft.open(
      held.original,
      this.#o.reminder ?? this.#fallbackReminder,
      run === undefined ? undefined : `${game.model.gameId}:${run}`,
    );
    this.#redacting = { id, before: held.edit.marks };
    this.#recompute();
  }

  redact(change: RedactChange): void {
    const edit = this.#redactDraft();
    if (edit === undefined || edit.busy) return;
    edit.apply(change);
    this.#recompute();
  }

  /** Leaves the redactor; the marks go back to what they were. */
  cancelRedact(): void {
    const edit = this.#redactDraft();
    if (edit === undefined || edit.busy) return;
    edit.marks = this.#redacting!.before;
    edit.reminder = false;
    this.#redacting = undefined;
    this.#recompute();
  }

  /** Makes the picture again from the original with the marks burned in. */
  async applyRedact(): Promise<void> {
    const open = this.#redacting;
    const held = open === undefined ? undefined : this.#held.get(open.id);
    const edit = held?.edit;
    if (
      open === undefined || held === undefined || edit === undefined ||
      edit.busy
    ) return;
    edit.busy = true;
    this.#recompute();
    let prepared: PreparedPhoto;
    try {
      prepared = await preparePhoto(held.original, {
        marks: edit.marks,
        maxSide: MAX_EDGE,
        quality: QUALITY,
      });
    } catch (error) {
      console.error(error);
      edit.busy = false;
      this.#notice = ref("game.feed.notice.unreadable");
      this.#redacting = undefined;
      this.#recompute();
      return;
    }
    edit.busy = false;
    edit.reminder = false;
    this.#redacting = undefined;

    // The attachment went out or was removed meanwhile.
    const at = this.#attachments.findIndex((f) => f.id === open.id);
    if (this.#stopped || at < 0) {
      releasePhoto(prepared);
      this.#recompute();
      return;
    }
    const media = this.#heldFile(prepared);
    this.#held.delete(open.id);
    releasePhoto(held.prepared);
    void this.#o.media.drop(open.id);
    this.#held.set(media.id, { original: held.original, prepared, edit });
    this.#o.media.rememberHeld(media, prepared.blob, prepared.thumb.blob);
    this.#attachments = this.#attachments.map((f, i) => i === at ? media : f);
    this.#recompute();
  }

  #redactDraft(): RedactDraft | undefined {
    const open = this.#redacting;
    return open === undefined ? undefined : this.#held.get(open.id)?.edit;
  }

  async shareLocation(): Promise<void> {
    const fix = await this.#o.locate();
    if (fix === undefined) {
      this.#notice = ref("game.feed.notice.noLocation");
      this.#recompute();
      return;
    }
    const channel = this.#channel;
    await this.#o.game.submit({
      type: "PostMessage",
      payload: {
        channel,
        body: { kind: "location", point: { lat: fix.lat, lon: fix.lon } },
      },
    });
    this.#recompute();
  }

  // -- actions on messages ---------------------------------------------------

  reply(id: string): void {
    this.#editing = undefined;
    this.#replyTo = id;
    this.#recompute();
  }

  clearReply(): void {
    this.#replyTo = undefined;
    this.#recompute();
  }

  startEdit(id: string): void {
    this.#replyTo = undefined;
    this.#editing = id;
    this.#recompute();
  }

  cancelEdit(): void {
    this.#editing = undefined;
    this.#recompute();
  }

  /** The text of a message as an editor shows it. */
  #textOf(id: string): string | undefined {
    const message = this.#message(id);
    if (message === undefined) return undefined;
    const { body } = message;
    return body.kind === "text"
      ? body.text
      : body.kind === "media"
      ? body.caption?.text ?? ""
      : undefined;
  }

  async copy(id: string): Promise<void> {
    const text = this.#textOf(id);
    if (text !== undefined && text !== "") await this.#o.copy(text);
  }

  async remove(id: string): Promise<void> {
    await this.#o.game.submit({
      type: "DeleteMessage",
      payload: { messageId: id },
    });
    this.#recompute();
  }

  async react(id: string, emoji: string): Promise<void> {
    const message = this.#message(id);
    if (message === undefined) return;
    const viewer = this.#game()?.facts.viewer;
    const own = viewer !== undefined &&
      (message.reactions.get(emoji) ?? []).includes(viewer);
    await this.#o.game.submit({
      type: own ? "RemoveReaction" : "AddReaction",
      payload: { messageId: id, emoji },
    });
    this.#recompute();
  }

  /** "Retry now" on a message: sends again, with a new key if it was refused. */
  /**
   * "Try again" on one file of a message. A file of a message that is not
   * delivered yet is the message's retry. A file of a delivered message,
   * which the server could not process, is looked at again.
   */
  async retryFile(id: string, index: number): Promise<void> {
    const message = this.#message(id);
    const item = this.#itemsOf(id)[index];
    const delivered = message?.delivery === undefined ||
      message.delivery.state === "delivered";
    if (delivered && item !== undefined && item.mediaId.startsWith("med_")) {
      this.#o.media.recheck(item.mediaId);
      return;
    }
    await this.retry(id);
  }

  async retry(id: string): Promise<void> {
    const game = this.#o.game;
    const requestId = this.#message(id)?.requestId;
    if (requestId === undefined) return;
    const record = game.record(requestId);
    if (record === undefined) return;
    // The same file would fail the same way: say what can be done instead.
    if (fileFailureOf(record) !== undefined) {
      this.showFailure(id);
      return;
    }
    if (record.status === "rejected") {
      const payload = record.payload as Record<string, unknown>;
      // After a soft block "send anyway" is a new message with a new key: the
      // old key only repeats the refusal (SEC-01c).
      await game.submit({
        type: record.type,
        payload: isSoftBlock(record)
          ? { ...payload, overrideSoftBlock: true }
          : payload as never,
      });
      await game.dismiss(requestId);
    } else {
      game.retryNow();
    }
    this.#recompute();
  }

  async discard(id: string): Promise<void> {
    const requestId = this.#message(id)?.requestId;
    if (requestId === undefined) return;
    const game = this.#o.game;
    // The files of a message that will not go are not kept.
    const record = game.record(requestId);
    const body = (record?.payload as {
      body?: {
        kind?: string;
        files?: { id: string }[];
        file?: { id: string };
      };
    } | undefined)?.body;
    for (
      const file of body?.files ?? (body?.file === undefined ? [] : [body.file])
    ) {
      void this.#o.media.drop(file.id);
    }
    await game.cancel(requestId);
    this.#recompute();
  }

  showFailure(id: string): void {
    this.#failure = id;
    this.#recompute();
  }

  /**
   * From the outbox: a post whose file failed opens its choices in the feed.
   * Returns the channel to show, or `undefined` for any other record.
   */
  openFileFailure(requestId: string): string | undefined {
    const record = this.#o.game.record(requestId);
    if (record === undefined || fileFailureOf(record) === undefined) {
      return undefined;
    }
    const channel = (record.payload as { channel?: string }).channel ??
      "everyone";
    this.#failure = messageIdOf(requestId);
    this.#recompute();
    return channel;
  }

  /** The refused post behind a message whose file failed, and how. */
  #fileFailure(id: string) {
    const requestId = this.#message(id)?.requestId;
    const record = requestId === undefined
      ? undefined
      : this.#o.game.record(requestId);
    const failure = record === undefined ? undefined : fileFailureOf(record);
    return record === undefined || failure === undefined
      ? undefined
      : { record, failure };
  }

  /**
   * "Add it again": the message goes back into the composer, its words and
   * its other files kept, and the picker, the camera or the recorder is
   * where the failed file is added again. The refused record is dropped.
   */
  async reattach(id: string): Promise<void> {
    const found = this.#fileFailure(id);
    if (found === undefined) return;
    const { record, failure } = found;
    const payload = record.payload as {
      channel?: string;
      replyTo?: string;
      body?: { kind?: string; caption?: string; files?: { id: string }[] };
    };
    const channel = payload.channel ?? this.#channel;
    const kept = (payload.body?.files ?? [])
      .filter((f) => f.id !== failure.file)
      .map((f) => this.#o.media.fileOf(f.id))
      .filter((f) => f !== undefined);
    if (failure.file !== undefined) void this.#o.media.drop(failure.file);
    await this.#o.game.cancel(record.requestId);
    this.#failure = undefined;
    this.#attachments = [...this.#attachments, ...kept].slice(0, 10);
    if (payload.replyTo !== undefined) this.#replyTo = payload.replyTo;
    const caption = payload.body?.caption ?? "";
    if (caption !== "") {
      const draft = this.draftOf(channel);
      const text = draft === "" ? caption : `${draft}\n${caption}`;
      this.setDraft(channel, text);
      this.#restore = { n: (this.#restore?.n ?? 0) + 1, channel, text };
    }
    if (failure.kind === "audio") {
      this.#notice = ref("game.feed.notice.recordAgain");
    }
    this.#recompute();
    if (failure.kind === "image" || failure.kind === "video") {
      await this.pick();
    }
  }

  /** "Send without it": the same message, less the file that failed. */
  async sendWithout(id: string): Promise<void> {
    const found = this.#fileFailure(id);
    if (found === undefined || !found.failure.canSendWithout) return;
    const { record, failure } = found;
    const payload = record.payload as Record<string, unknown> & {
      body: { files: { id: string; kind: string }[]; caption?: string };
    };
    const files = payload.body.files.filter((f) => f.id !== failure.file);
    const body = files.length > 0
      ? { ...payload.body, files }
      : { kind: "text", text: payload.body.caption ?? "" };
    this.#failure = undefined;
    await this.#o.game.submit({
      type: "PostMessage",
      payload: { ...payload, body } as never,
    });
    if (failure.file !== undefined) void this.#o.media.drop(failure.file);
    await this.#o.game.cancel(record.requestId);
    this.#recompute();
  }

  closeFailure(): void {
    this.#failure = undefined;
    this.#recompute();
  }

  dismissNotice(): void {
    this.#notice = undefined;
    this.#recompute();
  }

  // -- voice messages --------------------------------------------------------

  play(id: string): void {
    const message = this.#message(id);
    if (message === undefined || message.body.kind !== "voice") return;
    void this.#o.player.play(id, message.body.mediaId);
  }

  pause(): void {
    this.#o.player.pause();
  }

  seek(id: string, position: Temporal.Duration): void {
    this.#o.player.seek(id, position);
  }

  setRate(rate: 1 | 1.5 | 2): void {
    this.#o.player.setRate(rate);
  }

  /** First play of a message from somebody else: the sender gets to know. */
  played(messageId: string): void {
    const game = this.#game();
    const message = this.#message(messageId);
    if (game === undefined || message === undefined) return;
    if (message.author === game.facts.viewer) return;
    if (this.#o.connectivity.state().kind === "offline") return;
    void this.#o.game.submit({
      type: "MarkVoicePlayed",
      payload: { messageId },
    }).catch((error: unknown) => console.error(error));
  }

  // -- media viewer, places --------------------------------------------------

  openMedia(id: string, index: number): void {
    const file = this.#itemsOf(id)[index]?.mediaId;
    this.#viewer = { id, file };
    this.#recompute();
    this.#fetchAround(file);
  }

  /** The viewer moved to the file at `index` of the conversation's media. */
  pageMedia(index: number): void {
    if (this.#viewer === undefined) return;
    const file = this.#channelMedia()[index]?.mediaId;
    if (file === undefined) return;
    this.#viewer = { ...this.#viewer, file };
    this.#recompute();
    this.#fetchAround(file);
  }

  /**
   * The files load as the viewer comes to them: the one it shows and the
   * neighbours a swipe lands on next, through the media service, so they go
   * to and come from its cache. A picture comes as its largest size, a video
   * as its file. The bubble's picture is what shows meanwhile.
   */
  #fetchAround(file: string | undefined): void {
    const media = this.#channelMedia();
    const at = media.findIndex((m) => m.mediaId === file);
    if (at < 0) return;
    for (const m of media.slice(Math.max(0, at - 1), at + 2)) {
      if (m.kind === "video") void this.#o.media.fetchDownload(m.mediaId);
      else this.#o.media.large(m.mediaId);
    }
  }

  /** Every file of the channel the viewer is in, in feed order. */
  #channelMedia(): ChannelFile[] {
    const game = this.#game();
    if (game === undefined || this.#log === undefined) return [];
    return mediaOfChannel(
      shownMessages(this.#log, game.records, game.facts.viewer),
      this.#channel,
    );
  }

  closeMedia(): void {
    this.#viewer = undefined;
    this.#recompute();
  }

  openLocation(): void {
    this.#o.openMap();
  }

  directions(id: string): void {
    const message = this.#message(id);
    if (message === undefined || message.body.kind !== "location") return;
    const { lat, lon } = message.body.point;
    this.#o.openExternal(
      this.#o.appleMaps
        ? `https://maps.apple.com/?daddr=${lat},${lon}&dirflg=w`
        : `geo:${lat},${lon}?q=${lat},${lon}`,
    );
  }

  // -- the outbox ------------------------------------------------------------

  /** Everything waiting on this device, as the outbox screen lists it. */
  pending() {
    const game = this.#game();
    if (game === undefined) return [];
    const name = (channel: string): TextContent =>
      this.#channelLabel(channel, game);
    // Delivered records are done; markers are nobody's business; a refused
    // message stays until the viewer retries or drops it.
    return game.records
      .filter((r) =>
        !isMarkerRecord(r) && r.status !== "delivered" &&
        (r.status !== "rejected" || r.type === "PostMessage")
      )
      .map((r) => pendingOf(r, name, this.#o.now()));
  }

  // -- internals -------------------------------------------------------------

  #game(): GameReady | undefined {
    const snapshot = this.#o.game.snapshot();
    return snapshot.kind === "ready" ? snapshot : undefined;
  }

  #message(id: string): ShownMessage | undefined {
    const game = this.#game();
    if (game === undefined || this.#log === undefined) return undefined;
    return shownMessages(this.#log, game.records, game.facts.viewer)
      .find((m) => m.id === id);
  }

  #itemsOf(
    messageId: string,
  ): readonly { mediaId: string; kind: "image" | "video" }[] {
    const message = this.#message(messageId);
    return message?.body.kind === "media" ? message.body.items : [];
  }

  #softBlockOf(
    channel: string,
  ): { until: Temporal.Instant | null } | undefined {
    const game = this.#game();
    const parsed = parseChannel(channel);
    if (game === undefined || parsed === null) return undefined;
    // Only seekers are held back from talking.
    if (game.model.role !== "seeker") return undefined;
    const me = game.state.game.config.roster.members.find((m) =>
      m.id === (game.facts.viewer as MembershipId)
    );
    if (me === undefined) return undefined;
    const block = chatSoftBlock(game.state, me, parsed);
    return block === null ? undefined : { until: block.until };
  }

  #connection(state: SyncState): void {
    const offline = state.kind === "offline";
    // Markers that waited for a connection go now.
    if (!offline) this.#sendMarks();
    if (offline && this.#lostAt === undefined) {
      this.#lostAt = this.#o.now();
    } else if (
      !offline && this.#lostAt !== undefined &&
      (state.kind === "live" || state.kind === "catching_up")
    ) {
      // How long the gap was is judged for a little while, as the server's
      // time and the events of the gap come in (see `#judgeGap`).
      this.#gap = { from: this.#lostAt };
      this.#lostAt = undefined;
      // One clock sample per return is plenty: a connection that flaps must
      // not turn into a stream of `server.status` calls.
      const now = this.#o.now();
      const recent = this.#clockSyncedAt !== undefined &&
        Temporal.Instant.compare(
            this.#clockSyncedAt.add(CLOCK_SYNC_EVERY),
            now,
          ) > 0;
      if (!recent) this.#clockSyncedAt = now;
      void (recent ? Promise.resolve() : this.#o.syncClock())
        .catch(() => undefined).then(() => {
          this.#judgeGap();
          this.#recompute();
        });
      this.#gapTimer = setTimeout(() => {
        this.#gap = undefined;
      }, GAP_JUDGED_FOR_MS);
    }
    this.#recompute();
  }

  /**
   * A gap counts once it is long enough: by the server's time after a clock
   * sample, or by the newest event the device holds, which is at least as new
   * as the server's clock. The card keeps its window once it is made.
   */
  #judgeGap(): void {
    const gap = this.#gap;
    if (gap === undefined || this.#window?.from.equals(gap.from) === true) {
      return;
    }
    const newest = this.#o.game.items().at(-1);
    let to = this.#o.now();
    if (newest !== undefined) {
      const at = Temporal.Instant.from(newest.at);
      if (Temporal.Instant.compare(at, to) > 0) to = at;
    }
    if (Temporal.Duration.compare(gap.from.until(to), CATCH_UP_AFTER) >= 0) {
      this.#window = { from: gap.from, to };
    }
  }

  #channelLabel(channel: string, game: GameReady): TextContent {
    const parsed = parseChannel(channel);
    if (parsed?.kind === "seekers") return ref("game.feed.channel.seekers");
    if (parsed?.kind === "team") return ref("game.feed.channel.team");
    void game;
    return ref("game.feed.channel.everyone");
  }

  #people(game: GameReady): Map<string, Participant> {
    const people = new Map<string, Participant>();
    const hiders = game.model.run?.hiderTeamId;
    for (const member of game.facts.members) {
      people.set(member.membershipId, {
        id: member.membershipId,
        name: nameOrUnknown(member.displayName),
        teamId: member.teamId,
        side: hiders === undefined || member.teamId === null
          ? undefined
          : member.teamId === hiders
          ? "hider"
          : "seeker",
      });
    }
    return people;
  }

  #chat(items: readonly StreamItem[]): ChatLog {
    const last = items.at(-1);
    const key = `${items.length}:${last?.seq ?? 0}:${last?.at ?? ""}`;
    if (this.#log === undefined || key !== this.#logKey) {
      this.#log = parseChat(items);
      this.#logKey = key;
      // A file the server just finished: its own copy is asked for now, for
      // the sender and everyone else, without a reload.
      for (const mediaId of this.#log.media.keys()) {
        if (this.#readyMedia.has(mediaId)) continue;
        this.#readyMedia.add(mediaId);
        this.#o.media.refresh(mediaId);
      }
    }
    return this.#log;
  }

  #recompute(): void {
    if (this.#stopped) return;
    const game = this.#game();
    if (game === undefined) return;
    this.#attachOutbox();
    this.#judgeGap();
    const viewer = game.facts.viewer;
    const specs = channelsOf(game.state, viewer, game.model.role);
    if (!specs.some((c) => c.id === this.#channel)) this.#channel = "everyone";
    const channel = this.#channel;
    const seen = new Map(
      [...this.#seen].map(([id, mark]) => [id, mark.n] as const),
    );
    const unread = unreadByChannel(game.state, viewer, seen);
    const items = this.#o.game.items();
    const log = this.#chat(items);
    // The line goes where the viewer was when they came into the channel, and
    // stays there while they read. Messages that come while they are at the
    // bottom are not "new" to them, so the line is decided once, on arrival.
    // It is decided for each visit to the tab: a visit starts from what is
    // unread then, so what the viewer has seen is not new again. With nothing
    // unread the list opens where the viewer left it.
    if (this.#active && !this.#decided.has(channel)) {
      this.#decided.add(channel);
      const found = unread.get(channel);
      this.#anchor = found === undefined
        ? undefined
        : { channel, first: found.first };
      this.#readAtVisit.set(
        channel,
        effectiveRead(
          readMark(game.state, viewer, channel),
          this.#seen.get(channel),
        ),
      );
      this.#starts.set(
        channel,
        found === undefined
          ? this.#positions.get(channel) ?? { kind: "latest" }
          : { kind: "latest" },
      );
    } else if (this.#anchor !== undefined && this.#anchor.channel !== channel) {
      this.#anchor = undefined;
    }
    // After a gap in the connection the line goes before the first message
    // that came in it, whatever the read marker says by now.
    if (this.#window !== undefined) {
      const { from } = this.#window;
      const current = this.#anchor?.channel === channel
        ? log.byId.get(this.#anchor.first)
        : undefined;
      if (
        current === undefined || Temporal.Instant.compare(current.at, from) <= 0
      ) {
        const first = log.messages.find((m) =>
          m.channel === channel && m.author !== viewer && !m.deleted &&
          Temporal.Instant.compare(m.at, from) > 0 &&
          unreadAtVisit(
            game.state.feed.messages[m.id]?.n,
            this.#readAtVisit.get(channel),
          )
        );
        if (first !== undefined) this.#anchor = { channel, first: first.id };
      }
    }
    const messages = shownMessages(log, game.records, viewer);
    const people = this.#people(game);
    const questions = new Map<string, SeekerQuestion>();
    const curses = new Map<string, FeedCurse>();
    const extras: FeedItem[] = [];
    const ranks = new Map<string, number>();
    // The "new messages" line says how long the viewer was away when what is
    // new came in during the gap: one line, not a line and a card.
    const firstUnread = this.#anchor === undefined
      ? undefined
      : log.byId.get(this.#anchor.first);
    const unreadCount = firstUnread === undefined
      ? 0
      : log.messages.filter((m) =>
        m.channel === channel && m.author !== viewer && !m.deleted &&
        m.rank >= firstUnread.rank
      ).length;
    const away = this.#window !== undefined && firstUnread !== undefined &&
        Temporal.Instant.compare(firstUnread.at, this.#window.from) > 0
      ? awayFor(this.#window.from, this.#window.to)
      : undefined;
    if (channel === "everyone") {
      for (const line of systemLinesOf(items, people)) {
        extras.push(line.item);
        ranks.set(line.item.id, line.rank);
      }
      const asked = new Map<string, number>();
      for (const [rank, entry] of items.entries()) {
        const id = entry.type === "QuestionAsked"
          ? (entry.data as { questionId?: string } | null)?.questionId
          : undefined;
        if (id !== undefined) asked.set(`question-${id}`, rank);
        const cast = entry.type === "CurseCast"
          ? (entry.data as { curseId?: string } | null)?.curseId
          : undefined;
        if (cast !== undefined) asked.set(`curse-${cast}`, rank);
      }
      for (const card of this.#cards(game, people, questions, curses)) {
        extras.push(card);
        const rank = asked.get(card.id);
        if (rank !== undefined) ranks.set(card.id, rank);
      }
      if (this.#window !== undefined) {
        const window = this.#window;
        const base = feedItemsOf({
          viewer,
          channel,
          people,
          log,
          messages,
          urls: this.#o.media,
          uploads: { of: (id) => this.#o.media.uploadOf(id) },
          offline: this.#o.connectivity.state().kind === "offline",
          playing: this.#o.player.state(),
          played: new Set(),
          unreadFrom: undefined,
          extras,
          ranks,
        });
        const card = catchUpOf(window, items, viewer, base, away !== undefined);
        // What else happened (questions, curses, lines of the game) still
        // gets its card; a gap with only messages has just the line.
        if ((card.counts ?? []).some((c) => c.count > 0)) {
          extras.push(card as SystemItem);
        }
      }
    }
    const played = new Set(
      messages.filter((m) => m.playedBy.includes(viewer)).map((m) => m.id),
    );
    const feed = feedItemsOf({
      viewer,
      channel,
      people,
      log,
      messages,
      urls: this.#o.media,
      uploads: { of: (id) => this.#o.media.uploadOf(id) },
      offline: this.#o.connectivity.state().kind === "offline",
      playing: this.#o.player.state(),
      played,
      unreadFrom: this.#anchor === undefined || unreadCount === 0
        ? undefined
        : {
          id: this.#anchor.first,
          count: unreadCount,
          ...(away === undefined ? {} : { away }),
        },
      extras,
      ranks,
    });

    const spec = specs.find((c) => c.id === channel)!;
    const block = spec.canPost ? this.#softBlockOf(channel) : undefined;
    const reply = this.#replyTo === undefined
      ? undefined
      : this.#replyPreview(this.#replyTo, messages, people);
    const editing = this.#editing === undefined
      ? undefined
      : { id: this.#editing, text: this.#textOf(this.#editing) ?? "" };
    const failed = this.#failure === undefined
      ? undefined
      : messages.find((m) => m.id === this.#failure)?.delivery?.problem;
    const failedFile = this.#failure === undefined
      ? undefined
      : this.#fileFailure(this.#failure)?.failure;
    const hider = game.model.role === "hider";
    this.#snapshot = {
      kind: "ready",
      channels: specs.map((c) => ({
        id: c.id,
        kind: c.kind,
        unread: unread.get(c.id)?.count ?? 0,
      })),
      channel,
      items: feed,
      questions,
      curses,
      canPost: spec.canPost,
      disabledReason: spec.canPost ? undefined : ref("game.feed.spectator"),
      softBlock: block === undefined ? undefined : {
        reason: ref("game.feed.softBlock.reason"),
        ...(block.until === null ? {} : { until: block.until }),
      },
      offline: this.#o.connectivity.state().kind === "offline",
      replyTo: reply,
      editing,
      attachments: this.#attachments.map((file): AttachmentItem => ({
        id: file.id,
        ...(this.#held.has(file.id)
          ? {
            src: this.#held.get(file.id)!.prepared.previewUrl,
            redactable: hider,
            redacted: (this.#held.get(file.id)!.edit?.marks.length ?? 0) > 0,
          }
          : {}),

        kind: file.kind === "video" ? "video" : "image",
        name: ref(
          file.kind === "video"
            ? "game.feed.attachment.video"
            : "game.feed.attachment.image",
        ),
        // The picture or the video's first frame, from this device.
        ...(this.#o.media.thumb(file.id) === undefined
          ? {}
          : { src: this.#o.media.thumb(file.id)! }),
        ...(this.#o.media.uploadOf(file.id) === undefined
          ? {}
          : { upload: this.#o.media.uploadOf(file.id)! }),
      })),
      // Seekers read Everyone and the Seekers channel; the hider's team does not.
      voiceHint: hider && channel === "everyone" && !this.#o.hint.seen(),
      // The same channels take pictures through the page, for the redactor.
      pageAttach: hider && channel === "everyone",
      redactor: this.#redactDraft()?.view(),

      viewer: this.#viewerView(messages, people),
      notice: this.#notice,
      failure: this.#failure === undefined || failed === undefined
        ? undefined
        : {
          id: this.#failure,
          text: failed,
          ...(failedFile === undefined
            ? {}
            : { file: { canSendWithout: failedFile.canSendWithout } }),
        },
      restore: this.#restore,
      waiting:
        game.records.filter((r) =>
          r.status === "queued" || r.status === "sending" ||
          r.status === "courier"
        ).length,
      canShareLocation: !(hider && channel === "everyone"),
      start: this.#starts.get(channel) ?? { kind: "latest" },
      visit: this.#visit,
    };
    for (const listener of [...this.#listeners]) listener();
  }

  #replyPreview(
    id: string,
    messages: readonly ShownMessage[],
    people: ReadonlyMap<string, Participant>,
  ): ReplyPreview | undefined {
    const target = messages.find((m) => m.id === id);
    if (target === undefined) return undefined;
    const excerpt: TextContent = target.deleted
      ? ref("feed.message.deleted")
      : target.body.kind === "text"
      ? userText(plainText(target.body.blocks as never))
      : target.body.kind === "media"
      ? target.body.caption === null
        ? ref("game.feed.reply.media")
        : userText(plainText(target.body.caption.blocks as never))
      : target.body.kind === "voice"
      ? ref("game.feed.reply.voice")
      : ref("game.feed.reply.location");
    return {
      id,
      author: userText(people.get(target.author)?.name ?? "?"),
      excerpt,
    };
  }

  #viewerView(
    messages: readonly ShownMessage[],
    people: ReadonlyMap<string, Participant>,
  ): ViewerView | undefined {
    if (this.#viewer === undefined) return undefined;
    const message = messages.find((m) => m.id === this.#viewer!.id);
    if (message?.body.kind !== "media") return undefined;
    // Every file of the conversation, in feed order, not just this message's.
    const media = mediaOfChannel(messages, message.channel);
    const index = media.findIndex((m) => m.mediaId === this.#viewer!.file);
    if (index < 0) return undefined;
    const items: MediaItem[] = media.map((item, at) => {
      const author = userText(people.get(item.author)?.name ?? "?");
      // A picture the viewer is on or a swipe away: the largest size, over the
      // bubble's own picture until it has loaded. Further ones keep to the
      // bubble's, so paging through a long chat does not load all of it. A
      // video plays its file, with the preview as its poster.
      const large = item.kind === "image" && Math.abs(at - index) <= 1
        ? this.#o.media.large(item.mediaId)
        : undefined;
      const still = this.#o.media.picture(item.mediaId, BUBBLE_WIDTH);
      const src = large === undefined
        ? this.#o.media.download(item.mediaId) ?? still.src ?? still.placeholder
        : large.src;
      const shown = src ?? large?.placeholder;
      return {
        id: item.mediaId,
        kind: item.kind,
        src: src ?? "",
        ...(large?.placeholder === undefined || src !== undefined
          ? {}
          : { placeholder: large.placeholder }),
        ...(item.kind === "video" &&
            (still.src ?? still.placeholder) !== undefined
          ? { poster: (still.src ?? still.placeholder)! }
          : {}),
        alt: ref(
          item.kind === "video"
            ? "game.feed.media.altVideo"
            : "game.feed.media.altImage",
          { author },
        ),
        // A file with no address yet has nothing to show.
        withheld: shown === undefined,
      };
    });
    return { items, index };
  }

  /** The rich cards of the Everyone feed: the questions of every run. */
  #cards(
    game: GameReady,
    people: ReadonlyMap<string, Participant>,
    into: Map<string, SeekerQuestion>,
    curses: Map<string, FeedCurse>,
  ): FeedItem[] {
    const out: FeedItem[] = [];
    const state: PlayState = game.state;
    // The curses of the run in play: everyone sees a cast curse (01 §9).
    const model = deriveCurses(state, {
      size: game.facts.settings.size,
      now: this.#o.now(),
    });
    const viewer = game.model.role === "hider" ? "hider" : "seeker";
    for (const curse of model.curses) {
      const id = `curse-${curse.id}`;
      curses.set(id, {
        name: curse.name,
        text: curse.text,
        state: curse.state,
        timers: curse.timers,
        viewer,
      });
      out.push({
        type: "card",
        id,
        kind: "curse",
        bare: true,
        at: curse.castAt,
        title: curse.name,
        summary: ref("game.feed.card.curseSummary", { name: curse.name }),
      });
    }
    // The Time Traps are public: where one was placed, and what it paid.
    const names = game.stations.kind === "ready" ? game.stations.list : [];
    for (const run of state.runs) {
      for (const trap of run.timeTraps) {
        const station = names.find((s) => s.id === trap.stationId)?.name;
        const where = station === undefined
          ? ref("game.trap.unnamed")
          : userText(station);
        out.push({
          type: "card",
          id: `trap-${trap.id}`,
          kind: "timeTrap",
          at: trap.placedAt,
          title: ref("game.feed.card.trapPlaced", { station: where }),
          summary: ref("game.feed.card.trapPlaced", { station: where }),
        });
        if (trap.triggeredAt !== null && trap.valueAtTrigger !== null) {
          out.push({
            type: "card",
            id: `trap-hit-${trap.id}`,
            kind: "timeTrap",
            at: trap.triggeredAt,
            title: ref("game.feed.card.trapTriggered", { station: where }),
            detail: ref("game.feed.card.trapValue", {
              value: trap.valueAtTrigger,
            }),
            summary: ref("game.feed.card.trapTriggered", { station: where }),
          });
        }
      }
      for (const record of run.questions) {
        const view = seekerView(record, run, {
          state,
          now: this.#o.now(),
          nameOf: (id) => people.get(id)?.name ?? "?",
          mapVersion: game.facts.mapVersionId.replace(/^mv_/, "").slice(-6),
          placeName: () => undefined,
        });
        const id = `question-${record.id}`;
        into.set(id, view);
        out.push({
          type: "card",
          id,
          kind: "question",
          bare: true,
          at: record.askedAt,
          title: ref("game.feed.card.questionTitle"),
          summary: ref("game.feed.card.questionSummary", {
            asker: userText(people.get(record.askedBy)?.name ?? "?"),
          }),
        });
      }
    }
    return out;
  }
}
