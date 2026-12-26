export type PushPlatform = "ios" | "android" | "web";

/** `pushTimeSensitive` maps to `time-sensitive` / `HIGH` / `Urgency: high` (05 §7.1). */
export type PushUrgency = "normal" | "high";

export interface PushTarget {
  platform: PushPlatform;
  /** Device token, or the subscription endpoint for web. Never logged. */
  token: string;
  /** iOS bundle id (`apns-topic`) or Android package name. */
  bundleId?: string;
  /** APNs environment of the token. The driver's default applies when absent. */
  environment?: "sandbox" | "production";
  /** Web Push subscription keys, both base64url. */
  webPush?: { p256dh: string; auth: string };
}

export interface PushMessage {
  title: string;
  body: string;
  urgency: PushUrgency;
  /** Replaces an earlier push with the same id (apns-collapse-id, collapse_key, Topic). */
  collapseId?: string;
  /** Groups pushes of one game (`thread-id`, Android group, web `tag`). */
  threadId?: string;
  /** Android notification channel (`deadlines`, `game`, `chat`). */
  channel?: string;
  /** How long the provider may hold the push. */
  ttl?: Temporal.Duration;
  data?: Record<string, string>;
}

/**
 * `unregistered` means the token is dead and should be deleted (APNs 410,
 * FCM UNREGISTERED, Web Push 404/410). `disabled` means the server has no
 * credentials for the platform: nothing was sent and a retry won't help.
 */
export type PushResult =
  | { status: "delivered" }
  | { status: "unregistered" }
  | { status: "disabled" }
  | { status: "failed"; retryable: boolean };

export interface PushProvider {
  send(target: PushTarget, message: PushMessage): Promise<PushResult>;
}

export interface RecordedPush {
  target: PushTarget;
  message: PushMessage;
  sentAt: Temporal.Instant;
}

/** Records pushes and reports them delivered. For tests (`PUSH=local` under `APP_ENV=test`). */
export class RecordingPushProvider implements PushProvider {
  readonly sent: RecordedPush[] = [];
  readonly #now: () => Temporal.Instant;

  constructor(now: () => Temporal.Instant) {
    this.#now = now;
  }

  send(target: PushTarget, message: PushMessage): Promise<PushResult> {
    this.sent.push({ target, message, sentAt: this.#now() });
    return Promise.resolve({ status: "delivered" });
  }
}
