// The push service (05 §7.2). It subscribes to the game actors. For each
// committed projected event it asks the policy what the event's viewer class
// should be told, writes one `push_outbox` row per recipient device, renders
// the text in the device's locale, and sends it through the `PushProvider`.
// Failed sends retry with backoff until `not_after`. A token the provider
// calls dead is removed.
//
// Everything is derived from `StreamEntry`, the per-viewer projection the
// actor already wrote (D6). The service never sees a domain event.
//
// `foreground` is the realtime gateway's presence (`RealtimeGateway.foreground`):
// a device whose foreground socket answers within 2 s gets no push (05 §7.2).
import type { DatabaseSync } from "node:sqlite";
import type { NotificationSettings } from "@jetlag/api";
import {
  clockStateOf,
  type GameState,
  type ProjectedEvent,
  sideOf,
} from "@jetlag/rules";
import type { Clock, TimeZoneId } from "@jetlag/time";
import type { Scheduler } from "../game/scheduler.ts";
import type { Logger } from "../log.ts";
import type { PushMessage, PushProvider } from "../drivers/push.ts";
import {
  type Notification,
  notificationPolicy,
  type PushViewer,
  ttlOf,
} from "./policy.ts";
import { PUSH_MESSAGES, type PushId } from "./messages.ts";
import { deliverable, type PushRouting, pushRouting } from "./settings.ts";
import { type OutboxRow, PushOutbox } from "./outbox.ts";
import {
  clearPush,
  deviceById,
  devicesOf,
  type PushDevice,
} from "./registry.ts";
import { PushRenderer, type RoomContext } from "./render.ts";

/** Seconds to wait before attempt 2, 3, ...; the last value repeats. */
const BACKOFF = [5, 15, 45, 120].map((seconds) =>
  Temporal.Duration.from({ seconds })
);
const MAX_ATTEMPTS = 8;

/** What the service needs from a `GameActor`. */
export interface CommitSource<S> {
  readonly gameId: string;
  readonly state: S;
  subscribe(listener: (commit: CommittedStreams) => void): () => void;
}

/** The part of an actor `Commit` the service reads: the projected stream entries. */
export interface CommittedStreams {
  streams: readonly { stream: string; event: ProjectedEvent }[];
}

export interface PushServiceOptions {
  main: DatabaseSync;
  ephemeral: DatabaseSync;
  provider: PushProvider;
  clock: Clock;
  scheduler: Scheduler;
  /** The account behind a membership, or `undefined` if there is none. */
  userOf: (gameId: string, membershipId: string) => string | undefined;
  renderer?: PushRenderer;
  /** Units and time zone for text. Defaults to the game's time zone. */
  roomContext?: (gameId: string, game: GameState) => RoomContext;
  /**
   * The user's notification settings (03 §7.4). A push in a category the user
   * switched off, or inside their quiet hours, is not queued at all. Without
   * it every push is sent.
   */
  settings?: (userId: string) => NotificationSettings;
  /** The user's "hide notification details" setting (03 §7.1, 05 §7.3). Defaults to the settings'. */
  hideDetails?: (userId: string) => boolean;
  /**
   * `true` when the device has the app open and a push is not needed. May
   * answer later (the gateway waits for the socket's ack); the push is held
   * until then.
   */
  foreground?: (deviceId: string) => boolean | Promise<boolean>;
  logger?: Logger;
  /** Row ids. Defaults to random UUIDs. */
  newId?: () => string;
}

const VIEWERS: ReadonlySet<string> = new Set(["hider_team", "seeker_side"]);

export class PushService {
  readonly #o: PushServiceOptions;
  readonly #outbox: PushOutbox;
  readonly #renderer: PushRenderer;
  readonly #inflight = new Set<Promise<void>>();
  readonly #timers = new Map<string, () => void>();
  /** Pushes waiting for a presence answer, by collapse key. */
  readonly #checks = new Map<string, Set<{ dropped: boolean }>>();
  #stopped = false;

  constructor(options: PushServiceOptions) {
    this.#o = options;
    this.#outbox = new PushOutbox(options.ephemeral);
    this.#renderer = options.renderer ??
      new PushRenderer(undefined, options.logger);
  }

  get outbox(): PushOutbox {
    return this.#outbox;
  }

  /**
   * Follows a game actor. `gameOf` picks the lifecycle state out of the
   * actor's state. Returns the unsubscribe function.
   */
  attach<S>(
    actor: CommitSource<S>,
    gameOf: (state: S) => GameState,
  ): () => void {
    return actor.subscribe((commit) =>
      this.handleCommit(actor.gameId, gameOf(actor.state), commit)
    );
  }

  /** Turns one commit into outbox rows and starts sending them. */
  handleCommit(
    gameId: string,
    game: GameState,
    commit: CommittedStreams,
  ): void {
    if (this.#stopped) return;
    for (const entry of commit.streams) {
      if (!VIEWERS.has(entry.stream)) continue;
      const viewer = entry.stream as PushViewer;
      const event = entry.event;
      // Only a full view. Redacted and revealed views never push.
      if (event.view !== "full") continue;
      const notification = decide(event, viewer);
      if (notification === undefined) continue;
      for (const member of game.config.roster.members) {
        if (
          member.role !== "player" || member.teamId === null ||
          game.leftMembers.includes(member.id) ||
          sideOf(game, member) !== viewer
        ) continue;
        if (!notification.notifyActor && event.actor === member.id) continue;
        const userId = this.#o.userOf(gameId, member.id);
        if (userId === undefined) continue;
        this.#enqueueFor(userId, gameId, game, notification);
      }
    }
  }

  /**
   * Sends one notification to every device of a member, outside the event
   * policy (a server-side condition such as a stale tracker). The caller
   * decides who may be told. Nothing is sent for a member without an account.
   */
  notifyMember(
    gameId: string,
    game: GameState,
    membershipId: string,
    notification: Notification,
  ): void {
    if (this.#stopped) return;
    const userId = this.#o.userOf(gameId, membershipId);
    if (userId === undefined) return;
    this.#enqueueFor(userId, gameId, game, notification);
  }

  /**
   * Sends one notification to every device of each user, outside any game
   * (an operator alert such as a frozen rollout). The caller decides who may
   * be told. A device with the app open gets it too: there is nothing in the
   * app that would show it.
   */
  notifyUsers(userIds: Iterable<string>, notification: Notification): void {
    if (this.#stopped) return;
    const now = this.#o.clock.now();
    const routing = this.#routing(notification, null);
    for (const userId of userIds) {
      if (!this.#allowed(userId, routing, null, false, now)) continue;
      for (const device of devicesOf(this.#o.main, userId)) {
        this.#enqueueDevice(device, null, notification, routing, {}, now);
      }
    }
  }

  /**
   * Sends the test notification of the settings to every device of a user, and
   * says how many that is. It ignores the settings: the person asked for it to
   * see that notifications reach them.
   */
  sendTest(userId: string): number {
    if (this.#stopped) return 0;
    const now = this.#o.clock.now();
    const test: Notification = {
      id: "test_notification",
      level: "push",
      subject: "test",
      channel: "game",
    };
    const routing = this.#routing(test, null);
    const devices = devicesOf(this.#o.main, userId);
    for (const device of devices) {
      this.#enqueueDevice(device, null, test, routing, {}, now);
    }
    return devices.length;
  }

  /** Where the push opens and the category the person can switch. */
  #routing(notification: Notification, gameId: string | null): PushRouting {
    return pushRouting(notification.id, {
      ...(gameId === null ? {} : { gameId }),
      ...notification.ids,
    });
  }

  /** Whether the person's settings let this push through (03 §7.4). */
  #allowed(
    userId: string,
    routing: PushRouting,
    gameId: string | null,
    gameDayActive: boolean,
    now: Temporal.Instant,
  ): boolean {
    const settings = this.#o.settings?.(userId);
    return settings === undefined || deliverable(settings, {
      category: routing.category,
      gameId,
      gameDayActive,
      now,
    });
  }

  /** Enqueues one notification for every device of a user. */
  #enqueueFor(
    userId: string,
    gameId: string,
    game: GameState,
    notification: Notification,
  ): void {
    const now = this.#o.clock.now();
    const routing = this.#routing(notification, gameId);
    const state = clockStateOf(game);
    const gameDayActive = state !== null && state !== "resting";
    if (!this.#allowed(userId, routing, gameId, gameDayActive, now)) return;
    const context = this.#o.roomContext?.(gameId, game) ?? {
      timeZone: game.config.timeZone as TimeZoneId,
    };
    const collapseKey = `${gameId}:${notification.subject}`;
    for (const device of devicesOf(this.#o.main, userId)) {
      const foreground = this.#o.foreground?.(device.deviceId) ?? false;
      if (foreground === true) continue;
      if (foreground === false) {
        this.#enqueueDevice(
          device,
          gameId,
          notification,
          routing,
          context,
          now,
        );
        continue;
      }
      this.#enqueueAfterPresence(
        foreground,
        collapseKey,
        () =>
          this.#enqueueDevice(
            device,
            gameId,
            notification,
            routing,
            context,
            now,
          ),
      );
    }
  }

  /** Holds a push until the device's presence is known. A resolved subject drops it. */
  #enqueueAfterPresence(
    presence: Promise<boolean>,
    collapseKey: string,
    enqueue: () => void,
  ): void {
    const check = { dropped: false };
    let checks = this.#checks.get(collapseKey);
    if (checks === undefined) {
      checks = new Set();
      this.#checks.set(collapseKey, checks);
    }
    const group = checks;
    group.add(check);
    // Like a retry timer, the wait is not part of `idle()`: the send is.
    void presence.catch(() => false).then((foreground) => {
      group.delete(check);
      if (group.size === 0) this.#checks.delete(collapseKey);
      if (!foreground && !check.dropped && !this.#stopped) enqueue();
    });
  }

  #enqueueDevice(
    device: PushDevice,
    gameId: string | null,
    notification: Notification,
    routing: PushRouting,
    context: RoomContext,
    now: Temporal.Instant,
  ): void {
    // Without the iOS permission a time-sensitive push is a normal one.
    const urgent = notification.level === "pushTimeSensitive" &&
      (device.platform !== "ios" || device.timeSensitiveEnabled);
    const collapseKey = `${gameId ?? "system"}:${notification.subject}`;
    const row: Omit<OutboxRow, "status" | "attempts"> = {
      id: this.#o.newId?.() ?? crypto.randomUUID(),
      deviceId: device.deviceId,
      gameId,
      messageKey: `push.${notification.id}`,
      args: { ...notification.args },
      locale: this.#renderer.resolveLocale(device.locales),
      collapseKey,
      notAfter: now.add(ttlOf(notification)),
      urgency: urgent ? "high" : "normal",
      channel: notification.channel,
      context,
      data: gameId === null
        ? { route: routing.route, subject: notification.subject }
        : { route: routing.route, gameId, subject: notification.subject },
    };
    this.#outbox.enqueue(row);
    this.#start(row.id);
  }

  /**
   * The subject is resolved (a deadline was met, a pause ended): pending
   * pushes for it are dropped and not retried.
   */
  resolveSubject(gameId: string, subject: string): void {
    for (const check of this.#checks.get(`${gameId}:${subject}`) ?? []) {
      check.dropped = true;
    }
    for (const id of this.#outbox.expireCollapseKey(`${gameId}:${subject}`)) {
      this.#timers.get(id)?.();
      this.#timers.delete(id);
    }
  }

  /** Sends what a restart left pending (05 §7.2 step 5). */
  resume(): void {
    for (const row of this.#outbox.pending()) this.#start(row.id);
  }

  /** Resolves when every send in progress has finished. Retries that wait on a timer are not waited for. */
  async idle(): Promise<void> {
    while (this.#inflight.size > 0) {
      await Promise.allSettled([...this.#inflight]);
    }
  }

  stop(): void {
    this.#stopped = true;
    for (const cancel of this.#timers.values()) cancel();
    this.#timers.clear();
  }

  #start(id: string): void {
    if (this.#stopped) return;
    const task: Promise<void> = this.#deliver(id).catch((error) => {
      this.#o.logger?.error("push.failed", {
        deviceId: this.#outbox.get(id)?.deviceId,
        errorName: error instanceof Error ? error.name : "unknown",
      });
    }).finally(() => this.#inflight.delete(task));
    this.#inflight.add(task);
  }

  async #deliver(id: string): Promise<void> {
    this.#timers.delete(id);
    const row = this.#outbox.get(id);
    if (row === undefined || row.status !== "pending") return;
    const now = this.#o.clock.now();
    if (
      row.notAfter !== null && Temporal.Instant.compare(now, row.notAfter) >= 0
    ) {
      this.#outbox.finish(id, "expired");
      return;
    }
    const device = deviceById(this.#o.main, row.deviceId);
    if (device === undefined) {
      // The token was removed since the row was written.
      this.#outbox.finish(id, "failed");
      return;
    }

    const message = this.#message(row, device, now);
    const attempts = this.#outbox.attempt(id);
    const result = await this.#o.provider.send(device.target, message);
    this.#o.logger?.debug("push.result", {
      ...(row.gameId === null ? {} : { gameId: row.gameId }),
      deviceId: device.deviceId,
      platform: device.platform,
      status: result.status,
      attempts,
    });

    switch (result.status) {
      case "delivered":
        this.#outbox.finish(id, "sent");
        return;
      case "unregistered":
        // Keep a token the device refreshed while this was in flight.
        if (
          deviceById(this.#o.main, device.deviceId)?.target.token ===
            device.target.token
        ) {
          clearPush(this.#o.main, device.deviceId);
          this.#o.logger?.info("push.token_removed", {
            deviceId: device.deviceId,
            platform: device.platform,
          });
        }
        this.#outbox.finish(id, "failed");
        return;
      case "disabled":
        // No credentials for this platform: skipped, never retried.
        this.#outbox.finish(id, "failed");
        return;
      case "failed": {
        if (!result.retryable || attempts >= MAX_ATTEMPTS) {
          this.#outbox.finish(id, "failed");
          return;
        }
        const retryAt = this.#o.clock.now().add(
          BACKOFF[Math.min(attempts - 1, BACKOFF.length - 1)]!,
        );
        if (
          row.notAfter !== null &&
          Temporal.Instant.compare(retryAt, row.notAfter) >= 0
        ) {
          this.#outbox.finish(id, "expired");
          return;
        }
        if (this.#stopped) return;
        this.#timers.set(
          id,
          this.#o.scheduler.at(retryAt, () => this.#start(id)),
        );
      }
    }
  }

  #hidesDetails(userId: string): boolean {
    return this.#o.hideDetails?.(userId) ??
      this.#o.settings?.(userId).hideDetails ?? false;
  }

  #message(
    row: OutboxRow,
    device: PushDevice,
    now: Temporal.Instant,
  ): PushMessage {
    const id = row.messageKey.slice("push.".length) as PushId;
    const known = Object.hasOwn(PUSH_MESSAGES, id);
    const rendered = this.#renderer.render({
      id: known ? id : "generic",
      locale: row.locale,
      args: row.args,
      context: row.context,
      hideDetails: !known || this.#hidesDetails(device.userId),
    });
    const remaining = row.notAfter === null
      ? undefined
      : now.until(row.notAfter, { largestUnit: "hour" });
    return {
      title: rendered.title,
      body: rendered.body,
      urgency: row.urgency,
      ...(row.collapseKey === null ? {} : { collapseId: row.collapseKey }),
      ...(row.gameId === null ? {} : { threadId: row.gameId }),
      channel: row.channel,
      ...(remaining === undefined ? {} : { ttl: remaining }),
      data: { ...row.data, notification: id },
    };
  }
}

/** What the policy says for `event` as `viewer` sees it, if it is a push. */
export function decide(
  event: ProjectedEvent,
  viewer: PushViewer,
): Notification | undefined {
  const rules = Object.hasOwn(notificationPolicy, event.type)
    ? (notificationPolicy as unknown as Record<
      string,
      Partial<Record<PushViewer, (payload: unknown) => unknown>>
    >)[event.type]
    : undefined;
  const result = rules?.[viewer]?.(event.payload);
  return typeof result === "object" && result !== null
    ? result as Notification
    : undefined;
}
