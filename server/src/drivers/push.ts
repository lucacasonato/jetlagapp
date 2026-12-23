export type PushPlatform = "ios" | "android" | "web";

/** `pushTimeSensitive` maps to `time-sensitive` / `HIGH` / `Urgency: high` (05 §7.1). */
export type PushUrgency = "normal" | "high";

export interface PushTarget {
  platform: PushPlatform;
  /** Device or subscription token. Never logged. */
  token: string;
}

export interface PushMessage {
  title: string;
  body: string;
  urgency: PushUrgency;
  /** Replaces an earlier push with the same id (apns-collapse-id, collapse_key, Topic). */
  collapseId?: string;
  /** How long the provider may hold the push. */
  ttl?: Temporal.Duration;
  data?: Record<string, string>;
}

/**
 * `unregistered` means the token is dead and should be deleted (APNs 410,
 * FCM UNREGISTERED, Web Push 404/410).
 */
export type PushResult =
  | { status: "delivered" }
  | { status: "unregistered" }
  | { status: "failed"; retryable: boolean };

export interface PushProvider {
  send(target: PushTarget, message: PushMessage): Promise<PushResult>;
}

export interface RecordedPush {
  target: PushTarget;
  message: PushMessage;
  sentAt: Temporal.Instant;
}

/**
 * Local driver that records pushes.
 * TODO(SRV-08): `PUSH=local` delivery via `simctl push` and `adb` (05 §17.4).
 */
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
