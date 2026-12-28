// The intent outbox (05 §4.6.3, 03 §9.3, 01 §8.6).
//
// Every mutation that can wait becomes a record in the durable store before
// anything else happens. Per game the records are sent first in, first out,
// one at a time. The record's id is the idempotency key, so a retry after a
// lost answer, a restart or a courier delivery is harmless: the server returns
// the first outcome. A failure that carries no answer keeps the record queued
// and retries with backoff. A refusal from the server ends it as rejected,
// and it is never sent again. A file that does not reach the bucket while the
// api answers is not "offline": it backs off, and after a few tries the
// record ends as rejected with `feed.upload_failed`, which the screen offers
// to retry.
//
// When the connection comes back, a lane that waits because nothing answered
// tries once at once; if that fails the same way, it waits out its backoff.
// So a connection that flaps between offline and online cannot drive a lane
// in a tight loop.
//
// Classes (intent-class.ts):
//   optimistic  shown in the pending overlay at once, rolled back if rejected
//   queued      shown as "not yet delivered", no state change until the server confirms
//   online_only refused with a catalog message while offline, and never stored
import { ApiProblemError } from "../problems.ts";
import { TransferError } from "./media-errors.ts";
import { uuidv7 } from "../ids.ts";
import {
  backoffDelay,
  type BackoffOptions,
  type Cancel,
  DEFAULT_BACKOFF,
  type LocalClock,
  type Random,
  systemLocalClock,
  systemRandom,
  systemTimers,
  type Timers,
} from "../runtime.ts";
import type { ServerClock } from "../server-clock.ts";
import type { Connectivity } from "./connectivity.ts";
import {
  copy,
  type Durable,
  type DurableOp,
  type JsonValue,
  keyOf,
  TABLE,
} from "./durable.ts";
import {
  type IntentClassifier,
  type IntentInfo,
  OfflineRefusal,
  onlineOnlyClassifier,
} from "./intent-class.ts";

export type RecordStatus =
  | "queued"
  | "sending"
  /** Handed to the native courier (05 §4.6.4); its result arrives later. */
  | "courier"
  | "delivered"
  | "rejected";

export interface ProblemInfo {
  code: string;
  params: Record<string, string | number | boolean>;
}

export interface OutboxRecord {
  /** UUIDv7. The idempotency key and the intent id. */
  requestId: string;
  game: string | null;
  /** The intent type, such as `SendAnswer`. */
  type: string;
  payload: JsonValue;
  class: "optimistic" | "queued";
  critical: boolean;
  cancelable: boolean;
  /** Position in this device's outbox. Orders sends. */
  order: number;
  /** Server time as the device estimated it. For display; never judged. */
  createdAt: string;
  /** The last event seq the client had applied when the intent was made. */
  basedOnSeq: number;
  /** After this, the server will judge the intent too late. It is still sent. */
  notAfter?: string;
  /** The deadline this intent races (an answer's), for `deadlineRisk`. */
  deadline?: string;
  /** What it is about (a question id), for `deadlineRisk`. */
  subject?: string;
  status: RecordStatus;
  attempts: number;
  /** Tries whose files did not reach the bucket while the api answered. */
  transferFailures?: number;
  /** Server receipt time, once delivered. */
  receivedAt?: string;
  /** The stream position the intent's events landed at, when the server says. */
  streamSeq?: number;
  /** The stream `streamSeq` is a position in. */
  stream?: string;
  /** An event that carries this intent's id has been applied. */
  confirmed?: boolean;
  problem?: ProblemInfo;
}

export interface IntentInput {
  game?: string | null;
  type: string;
  payload: JsonValue;
  notAfter?: Temporal.Instant;
  deadline?: Temporal.Instant;
  subject?: string;
}

/** The server judged an online-only intent and refused it. */
export class IntentRejectedError extends Error {
  readonly problem: ProblemInfo;

  constructor(problem: ProblemInfo) {
    super(problem.code);
    this.name = "IntentRejectedError";
    this.problem = problem;
  }
}

/** What the server said to a delivered intent. */
export type SendResult =
  | {
    ok: true;
    receivedAt: Temporal.Instant;
    streamSeq?: number;
    /** The stream `streamSeq` counts in. Without it, any stream's cursor counts. */
    stream?: string;
  }
  /** The server judged the intent and refused it (a 200 with a rejection). */
  | { ok: false; problem: ProblemInfo };

export interface SendContext {
  /** Pass as `context.idempotencyKey` to the HTTP client. */
  idempotencyKey: string;
  signal: AbortSignal;
}

/**
 * Sends one intent. Throws `ApiProblemError` for a refusal or an HTTP error
 * status, anything else for "no answer".
 */
export type Send = (
  record: Readonly<OutboxRecord>,
  context: SendContext,
) => Promise<SendResult>;

export type DeliveryState =
  | { kind: "queued" }
  | { kind: "sending" }
  | { kind: "courier" }
  | { kind: "delivered"; receivedAt: Temporal.Instant; late: boolean }
  | { kind: "rejected"; code: string; params: ProblemInfo["params"] }
  | { kind: "expired" };

export interface OutboxSummary {
  /** Not yet delivered: queued, sending or with the courier. */
  pending: number;
  rejected: number;
  byClass: { optimistic: number; queued: number };
  oldest?: OutboxRecord;
}

export interface DeadlineRisk {
  requestId: string;
  deadline: Temporal.Instant;
  /** Time left; zero once the deadline has passed. */
  remaining: Temporal.Duration;
  overdue: boolean;
  delivered: false;
}

export type OutboxEvent =
  | { kind: "delivered"; record: OutboxRecord; late: boolean }
  | { kind: "rejected"; record: OutboxRecord }
  /** The outbox emptied after delivering something that had waited. */
  | { kind: "flushed"; delivered: number; rejected: number };

export interface OutboxOptions {
  durable: Durable;
  send: Send;
  classify?: IntentClassifier;
  serverClock: ServerClock;
  connectivity: Connectivity;
  /** The last applied event seq of a game, for `basedOnSeq`. */
  basedOn?: (game: string | null) => number;
  local?: LocalClock;
  timers?: Timers;
  random?: Random;
  backoff?: BackoffOptions;
  /** For critical intents: retried faster (03 §9.2 "aggressive retry"). */
  criticalBackoff?: BackoffOptions;
  /**
   * After this many tries whose files did not reach the bucket, the record
   * ends as rejected (`feed.upload_failed`). Default 5.
   */
  maxTransferFailures?: number;
}

/** The code of a record given up after its files failed to upload. */
export const UPLOAD_FAILED = "feed.upload_failed";
const DEFAULT_MAX_TRANSFER_FAILURES = 5;

const DEFAULT_CRITICAL_BACKOFF: BackoffOptions = {
  base: Temporal.Duration.from({ milliseconds: 500 }),
  cap: Temporal.Duration.from({ seconds: 5 }),
};

/** Delivered records are kept this long for the "Delivered 12:07:31" display. */
const KEEP_DELIVERED = Temporal.Duration.from({ hours: 24 });
/** `deadlineRisk` starts this long before the deadline (05 §4.6.8). */
const RISK_WINDOW = Temporal.Duration.from({ minutes: 2 });

const NO_GAME = "";

export class Outbox {
  readonly #o: OutboxOptions;
  readonly #classify: IntentClassifier;
  readonly #local: LocalClock;
  readonly #timers: Timers;
  readonly #random: Random;
  readonly #records = new Map<string, OutboxRecord>();
  readonly #changeListeners = new Set<() => void>();
  readonly #eventListeners = new Set<(event: OutboxEvent) => void>();
  readonly #lanes = new Map<string, Lane>();
  #nextOrder = 1;
  #running = true;
  /** Paused after the server refused our credentials. */
  #authHold = false;
  /** Counted for the `flushed` event. */
  #settled = { delivered: 0, rejected: 0 };
  #stopped = new AbortController();

  private constructor(options: OutboxOptions) {
    this.#o = options;
    this.#classify = options.classify ?? onlineOnlyClassifier;
    this.#local = options.local ?? systemLocalClock;
    this.#timers = options.timers ?? systemTimers;
    this.#random = options.random ?? systemRandom;
  }

  /** Loads the records the durable store holds. Anything mid-send is queued again. */
  static async open(options: OutboxOptions): Promise<Outbox> {
    const outbox = new Outbox(options);
    const stored = await options.durable.list(TABLE.outbox);
    const reset: DurableOp[] = [];
    for (const { value } of stored) {
      const record = value as unknown as OutboxRecord;
      if (record.status === "sending") {
        // The answer was lost with the page. The same key asks again safely.
        record.status = "queued";
        reset.push(put(record));
      }
      outbox.#records.set(record.requestId, record);
      outbox.#nextOrder = Math.max(outbox.#nextOrder, record.order + 1);
    }
    await options.durable.commit(reset);
    await outbox.#prune();
    return outbox;
  }

  // -- submitting ------------------------------------------------------------

  /**
   * Takes an intent. Optimistic and queued intents are stored and sent when a
   * connection allows; the returned record is the stored one. An online-only
   * intent is refused with `OfflineRefusal` while offline, and otherwise sent
   * at once: it returns the delivered record or throws the server's refusal.
   */
  async submit(input: IntentInput): Promise<OutboxRecord> {
    const info = this.#classify(input.type);
    if (info.class === "online_only") return this.#submitOnline(input, info);
    const record = this.#newRecord(input, info);
    this.#records.set(record.requestId, record);
    await this.#o.durable.commit([put(record)]);
    this.#changed();
    this.#kick(laneOf(record), true);
    return copyRecord(record);
  }

  async #submitOnline(
    input: IntentInput,
    info: IntentInfo,
  ): Promise<OutboxRecord> {
    const reason = info.reason ?? "needs_connection";
    if (!this.#o.connectivity.canReach()) {
      throw new OfflineRefusal(input.type, reason);
    }
    const record = this.#newRecord(input, info);
    record.status = "sending";
    let result: SendResult;
    try {
      result = await this.#o.send(record, {
        idempotencyKey: record.requestId,
        signal: this.#stopped.signal,
      });
    } catch (error) {
      if (!(error instanceof ApiProblemError)) {
        // Never stored, so the user is told and decides.
        this.#o.connectivity.noteNoAnswer();
        throw new OfflineRefusal(input.type, reason);
      }
      this.#o.connectivity.noteContact();
      throw error;
    }
    this.#o.connectivity.noteContact();
    if (!result.ok) {
      throw new IntentRejectedError(result.problem);
    }
    record.status = "delivered";
    record.receivedAt = result.receivedAt.toString({
      fractionalSecondDigits: 3,
    });
    return record;
  }

  #newRecord(input: IntentInput, info: IntentInfo): OutboxRecord {
    const game = input.game ?? null;
    const record: OutboxRecord = {
      requestId: uuidv7(this.#local, this.#random),
      game,
      type: input.type,
      payload: copy(input.payload),
      class: info.class === "optimistic" ? "optimistic" : "queued",
      critical: info.critical ?? false,
      cancelable: info.cancelable ?? true,
      order: this.#nextOrder++,
      createdAt: iso(this.#o.serverClock.now()),
      basedOnSeq: this.#o.basedOn?.(game) ?? 0,
      status: "queued",
      attempts: 0,
    };
    if (input.notAfter !== undefined) record.notAfter = iso(input.notAfter);
    if (input.deadline !== undefined) record.deadline = iso(input.deadline);
    if (input.subject !== undefined) record.subject = input.subject;
    return record;
  }

  // -- reading ---------------------------------------------------------------

  /** Records that have not been delivered or rejected, in send order. */
  pending(game?: string | null): OutboxRecord[] {
    return this.#sorted((r) =>
      isPending(r) && (game === undefined || r.game === game)
    );
  }

  /** Everything the outbox holds for a game, in send order. */
  records(game?: string | null): OutboxRecord[] {
    return this.#sorted((r) => game === undefined || r.game === game);
  }

  get(requestId: string): OutboxRecord | undefined {
    const record = this.#records.get(requestId);
    return record === undefined ? undefined : copyRecord(record);
  }

  deliveryState(requestId: string): DeliveryState | undefined {
    const record = this.#records.get(requestId);
    if (record === undefined) return undefined;
    switch (record.status) {
      case "delivered": {
        const receivedAt = Temporal.Instant.from(record.receivedAt!);
        return {
          kind: "delivered",
          receivedAt,
          late: record.deadline !== undefined &&
            Temporal.Instant.compare(
                receivedAt,
                Temporal.Instant.from(record.deadline),
              ) > 0,
        };
      }
      case "rejected":
        return {
          kind: "rejected",
          code: record.problem?.code ?? "request.rejected",
          params: record.problem?.params ?? {},
        };
      default:
        if (
          record.notAfter !== undefined &&
          Temporal.Instant.compare(
              this.#o.serverClock.now(),
              Temporal.Instant.from(record.notAfter),
            ) > 0
        ) return { kind: "expired" };
        return { kind: record.status };
    }
  }

  summary(): OutboxSummary {
    const pending = this.pending();
    const out: OutboxSummary = {
      pending: pending.length,
      rejected:
        [...this.#records.values()].filter((r) => r.status === "rejected")
          .length,
      byClass: {
        optimistic: pending.filter((r) => r.class === "optimistic").length,
        queued: pending.filter((r) => r.class === "queued").length,
      },
    };
    if (pending[0] !== undefined) out.oldest = pending[0];
    return out;
  }

  /**
   * The risk that an undelivered intent about `subject` misses its deadline.
   * Defined once the deadline is within two minutes or past (05 §4.6.8).
   */
  deadlineRisk(subject: string): DeadlineRisk | undefined {
    const now = this.#o.serverClock.now();
    let risk: DeadlineRisk | undefined;
    for (const r of this.pending()) {
      if (r.subject !== subject || r.deadline === undefined) continue;
      const deadline = Temporal.Instant.from(r.deadline);
      const left = now.until(deadline, { largestUnit: "hour" });
      const overdue = left.sign <= 0;
      if (!overdue && Temporal.Duration.compare(left, RISK_WINDOW) > 0) {
        continue;
      }
      const candidate: DeadlineRisk = {
        requestId: r.requestId,
        deadline,
        remaining: overdue ? Temporal.Duration.from({ seconds: 0 }) : left,
        overdue,
        delivered: false,
      };
      // The most urgent one.
      if (
        risk === undefined ||
        Temporal.Instant.compare(deadline, risk.deadline) < 0
      ) risk = candidate;
    }
    return risk;
  }

  /** Called whenever any record changes. */
  onChange(listener: () => void): () => void {
    this.#changeListeners.add(listener);
    return () => this.#changeListeners.delete(listener);
  }

  onEvent(listener: (event: OutboxEvent) => void): () => void {
    this.#eventListeners.add(listener);
    return () => this.#eventListeners.delete(listener);
  }

  // -- acting on records -----------------------------------------------------

  /** "Retry now": sends what is queued without waiting for the backoff. */
  flush(): void {
    this.#authHold = false;
    for (const lane of this.#lanes.values()) {
      lane.retry?.();
      lane.retry = undefined;
      lane.early = false;
    }
    for (const key of this.#laneKeys()) this.#kick(key, true);
  }

  /**
   * The connection is back. A lane that waits because nothing answered tries
   * now, once per streak of such failures; a lane that waits out a backoff
   * the server or the bucket caused keeps waiting.
   */
  connectivityChanged(): void {
    this.#authHold = false;
    for (const key of this.#laneKeys()) this.#reconnect(key);
  }

  #reconnect(key: string): void {
    if (!this.#running) return;
    const lane = this.#lane(key);
    // A send under way decides how it waits when it ends: look then. A plain
    // `wake` would skip the backoff that send is about to set.
    if (lane.running) {
      lane.reconnected = true;
      return;
    }
    if (lane.retry !== undefined) {
      if (lane.waiting !== "connection") return;
      lane.retry();
      lane.retry = undefined;
      lane.early = true;
    }
    this.#kick(key, false);
  }

  /** The session changed: a new sign-in lifts the hold. */
  authChanged(signedIn: boolean): void {
    if (signedIn) this.flush();
  }

  /**
   * The session has a new access token (a refresh, by anyone). A send that
   * a 401 held may go now. Lanes waiting out a backoff keep waiting.
   */
  tokensRenewed(): void {
    if (this.#authHold) this.flush();
  }

  /**
   * Removes a record that has not been sent yet. False when it already left
   * the device or may not be cancelled (a pause, 03 §9.3).
   */
  async cancel(requestId: string): Promise<boolean> {
    const record = this.#records.get(requestId);
    if (record === undefined || record.status !== "queued") return false;
    if (!record.cancelable) return false;
    this.#records.delete(requestId);
    await this.#o.durable.commit([del(record)]);
    this.#changed();
    return true;
  }

  /** Removes a delivered or rejected record the user has seen. */
  async dismiss(requestId: string): Promise<void> {
    const record = this.#records.get(requestId);
    if (record === undefined || isPending(record)) return;
    this.#records.delete(requestId);
    await this.#o.durable.commit([del(record)]);
    this.#changed();
  }

  /**
   * Makes a rejected intent again, as a new intent with a new key: the old key
   * would only return the same refusal. Returns the new record.
   */
  async resubmit(requestId: string): Promise<OutboxRecord | undefined> {
    const old = this.#records.get(requestId);
    if (old === undefined || old.status !== "rejected") return undefined;
    const record = this.#newRecord({
      game: old.game,
      type: old.type,
      payload: old.payload,
      ...(old.deadline === undefined
        ? {}
        : { deadline: Temporal.Instant.from(old.deadline) }),
      ...(old.notAfter === undefined
        ? {}
        : { notAfter: Temporal.Instant.from(old.notAfter) }),
      ...(old.subject === undefined ? {} : { subject: old.subject }),
    }, this.#classify(old.type));
    this.#records.delete(requestId);
    this.#records.set(record.requestId, record);
    await this.#o.durable.commit([del(old), put(record)]);
    this.#changed();
    this.#kick(laneOf(record), true);
    return copyRecord(record);
  }

  /** Events of a game were applied. Marks the intents they came from as confirmed. */
  async confirm(intentIds: readonly string[]): Promise<void> {
    const ops: DurableOp[] = [];
    for (const id of intentIds) {
      const record = this.#records.get(id);
      if (record === undefined || record.confirmed === true) continue;
      record.confirmed = true;
      ops.push(put(record));
    }
    if (ops.length === 0) return;
    await this.#o.durable.commit(ops);
    this.#changed();
  }

  /**
   * The native courier reported (05 §4.6.4). Either path may deliver first;
   * a record that is already settled stays as it is.
   */
  async settleFromCourier(
    requestId: string,
    outcome: SendResult,
  ): Promise<void> {
    const record = this.#records.get(requestId);
    if (record === undefined || !isPending(record)) return;
    await this.#settle(record, outcome);
  }

  /**
   * Marks records as with the courier (05 §4.6.4), once native has them. A
   * record that is mid-send counts too: its answer may be lost with the page,
   * and the courier sends the same key. The outbox sends nothing in this state.
   */
  async markCourier(requestIds: readonly string[]): Promise<void> {
    const ops: DurableOp[] = [];
    for (const id of requestIds) {
      const record = this.#records.get(id);
      if (record?.status !== "queued" && record?.status !== "sending") continue;
      record.status = "courier";
      ops.push(put(record));
    }
    if (ops.length === 0) return;
    await this.#o.durable.commit(ops);
    this.#changed();
  }

  /**
   * The courier gave up on records (or lost them). They are queued again and
   * sent by the outbox with the same key, which is safe if the courier does
   * deliver after all.
   */
  async takeBackFromCourier(requestIds: readonly string[]): Promise<void> {
    const ops: DurableOp[] = [];
    const lanes = new Set<string>();
    for (const id of requestIds) {
      const record = this.#records.get(id);
      if (record?.status !== "courier") continue;
      record.status = "queued";
      ops.push(put(record));
      lanes.add(laneOf(record));
    }
    if (ops.length === 0) return;
    await this.#o.durable.commit(ops);
    this.#changed();
    for (const lane of lanes) this.#kick(lane, true);
  }

  /** Stops sending and timers. Records stay in the store. */
  stop(): void {
    this.#running = false;
    this.#stopped.abort();
    for (const lane of this.#lanes.values()) lane.retry?.();
    this.#lanes.clear();
  }

  // -- sending ---------------------------------------------------------------

  #laneKeys(): string[] {
    return [...new Set([...this.#records.values()].map(laneOf))];
  }

  #lane(key: string): Lane {
    let lane = this.#lanes.get(key);
    if (lane === undefined) this.#lanes.set(key, lane = { running: false });
    return lane;
  }

  /** Starts the lane's loop unless it runs. `now` skips a waiting retry. */
  #kick(key: string, now: boolean): void {
    if (!this.#running) return;
    const lane = this.#lane(key);
    if (now) {
      if (lane.running) {
        lane.wake = true;
        return;
      }
      lane.retry?.();
      lane.retry = undefined;
    }
    if (lane.running || lane.retry !== undefined) return;
    lane.running = true;
    void this.#drain(key, lane);
  }

  /** Sends the lane's queued records one at a time. */
  async #drain(key: string, lane: Lane): Promise<void> {
    try {
      await this.#drainLoop(key, lane);
    } finally {
      lane.running = false;
      // A kick that came while the loop ran may have been for a record the
      // loop had already passed: go again now, and not after the backoff.
      if (lane.wake === true) {
        lane.wake = false;
        lane.reconnected = false;
        this.#kick(key, true);
      } else if (lane.reconnected === true) {
        lane.reconnected = false;
        this.#reconnect(key);
      }
    }
  }

  async #drainLoop(key: string, lane: Lane): Promise<void> {
    for (;;) {
      if (!this.#running || this.#authHold) return;
      // The OS says there is no network. `setNetwork(true)` flushes.
      if (!this.#o.connectivity.networkOn()) return;
      const next = this.#sorted((r) =>
        laneOf(r) === key && r.status === "queued"
      )[0];
      if (next === undefined) {
        this.#maybeFlushed();
        return;
      }
      const record = this.#records.get(next.requestId)!;
      record.status = "sending";
      record.attempts++;
      await this.#o.durable.commit([put(record)]);
      this.#changed();

      let result: SendResult;
      try {
        result = await this.#o.send(record, {
          idempotencyKey: record.requestId,
          signal: this.#stopped.signal,
        });
      } catch (error) {
        if (!this.#running) return;
        const failure = classifyFailure(error);
        if (failure.kind === "rejected") {
          this.#o.connectivity.noteContact();
          await this.#settle(record, { ok: false, problem: failure.problem });
          continue;
        }
        if (failure.kind === "transfer") {
          // The api's own answers were counted where they came in; the
          // bucket says nothing about the connection.
          record.transferFailures = (record.transferFailures ?? 0) + 1;
          const max = this.#o.maxTransferFailures ??
            DEFAULT_MAX_TRANSFER_FAILURES;
          if (record.transferFailures >= max) {
            lane.early = false;
            await this.#settle(record, {
              ok: false,
              problem: {
                code: UPLOAD_FAILED,
                params: {
                  reason: failure.problemCode,
                  ...(failure.fileId === undefined
                    ? {}
                    : { file: failure.fileId }),
                },
              },
            });
            continue;
          }
        } else if (failure.kind === "no_answer") {
          this.#o.connectivity.noteNoAnswer();
        } else {
          this.#o.connectivity.noteContact();
          if (failure.kind === "auth") this.#authHold = true;
        }
        // The courier may have delivered it meanwhile.
        if (record.status === "sending") {
          record.status = "queued";
          await this.#o.durable.commit([put(record)]);
          this.#changed();
        }
        if (failure.kind !== "auth") {
          // Nothing answered: the connection coming back may retry early,
          // unless the last early retry is what just failed.
          const waiting = failure.kind === "no_answer" && lane.early !== true
            ? "connection"
            : "backoff";
          lane.early = false;
          this.#retryLater(key, lane, record, waiting);
        }
        return;
      }
      this.#o.connectivity.noteContact();
      if (!this.#running) return;
      lane.early = false;
      await this.#settle(record, result);
    }
  }

  #retryLater(
    key: string,
    lane: Lane,
    record: OutboxRecord,
    waiting: NonNullable<Lane["waiting"]>,
  ): void {
    const options = record.critical
      ? this.#o.criticalBackoff ?? DEFAULT_CRITICAL_BACKOFF
      : this.#o.backoff ?? DEFAULT_BACKOFF;
    const delay = backoffDelay(
      options,
      Math.max(0, record.attempts - 1),
      this.#random,
    );
    lane.waiting = waiting;
    lane.retry = this.#timers.after(delay, () => {
      lane.retry = undefined;
      this.#kick(key, false);
    });
  }

  async #settle(record: OutboxRecord, result: SendResult): Promise<void> {
    if (result.ok) {
      record.status = "delivered";
      record.receivedAt = iso(result.receivedAt);
      if (result.streamSeq !== undefined) record.streamSeq = result.streamSeq;
      if (result.stream !== undefined) record.stream = result.stream;
      delete record.problem;
      this.#settled.delivered++;
    } else {
      record.status = "rejected";
      record.problem = result.problem;
      this.#settled.rejected++;
    }
    await this.#o.durable.commit([put(record)]);
    this.#changed();
    const snapshot = copyRecord(record);
    if (result.ok) {
      const state = this.deliveryState(record.requestId);
      this.#emit({
        kind: "delivered",
        record: snapshot,
        late: state?.kind === "delivered" && state.late,
      });
    } else {
      this.#emit({ kind: "rejected", record: snapshot });
    }
    await this.#prune();
  }

  #maybeFlushed(): void {
    if (this.pending().length > 0) return;
    const { delivered, rejected } = this.#settled;
    if (delivered + rejected === 0) return;
    this.#settled = { delivered: 0, rejected: 0 };
    this.#emit({ kind: "flushed", delivered, rejected });
  }

  /** Drops delivered records that are old and confirmed. */
  async #prune(): Promise<void> {
    const now = this.#o.serverClock.now();
    const ops: DurableOp[] = [];
    for (const record of [...this.#records.values()]) {
      if (record.status !== "delivered" || record.receivedAt === undefined) {
        continue;
      }
      const age = Temporal.Instant.from(record.receivedAt).until(now);
      if (Temporal.Duration.compare(age, KEEP_DELIVERED) > 0) {
        this.#records.delete(record.requestId);
        ops.push(del(record));
      }
    }
    if (ops.length > 0) {
      await this.#o.durable.commit(ops);
      this.#changed();
    }
  }

  #sorted(keep: (record: OutboxRecord) => boolean): OutboxRecord[] {
    return [...this.#records.values()].filter(keep)
      .sort((a, b) => a.order - b.order).map(copyRecord);
  }

  #changed(): void {
    for (const listener of [...this.#changeListeners]) listener();
  }

  #emit(event: OutboxEvent): void {
    for (const listener of [...this.#eventListeners]) listener(event);
  }
}

interface Lane {
  running: boolean;
  /** A `kick` came while the loop ran: look again when it ends. */
  wake?: boolean;
  retry?: Cancel | undefined;
  /**
   * What the waiting retry waits for. `connection`: nothing answered, and the
   * connection coming back may cut the wait short. `backoff`: only the timer.
   */
  waiting?: "connection" | "backoff";
  /** The send under way is the early retry of a returning connection. */
  early?: boolean;
  /** The connection came back while the loop ran: look again when it ends. */
  reconnected?: boolean;
}

type Failure =
  | { kind: "no_answer" }
  /** The server answered with something that says try again. */
  | { kind: "transient" }
  | { kind: "auth" }
  /** The api answered, the file did not reach the bucket. */
  | { kind: "transfer"; problemCode: string; fileId?: string | undefined }
  | { kind: "rejected"; problem: ProblemInfo };

const TRANSIENT_STATUS = new Set([408, 429, 502, 503, 504]);
/** Sorts a thrown error into what the outbox does next. */
export function classifyFailure(error: unknown): Failure {
  if (error instanceof TransferError) {
    return {
      kind: "transfer",
      problemCode: error.problemCode,
      fileId: error.fileId,
    };
  }
  if (error instanceof ApiProblemError) {
    if (
      TRANSIENT_STATUS.has(error.status) ||
      error.code === "idempotency.in_progress"
    ) return { kind: "transient" };
    if (error.status === 401) return { kind: "auth" };
    return {
      kind: "rejected",
      problem: { code: error.code, params: { ...error.problem.params } },
    };
  }
  // A `NetworkError`, or anything else thrown without an answer.
  return { kind: "no_answer" };
}

const laneOf = (r: OutboxRecord): string => r.game ?? NO_GAME;

export const isPending = (r: OutboxRecord): boolean =>
  r.status === "queued" || r.status === "sending" || r.status === "courier";

const iso = (i: Temporal.Instant): string =>
  i.toString({ fractionalSecondDigits: 3 });

const put = (record: OutboxRecord): DurableOp => ({
  op: "put",
  table: TABLE.outbox,
  key: keyOf(record.requestId),
  value: record as unknown as JsonValue,
});

const del = (record: OutboxRecord): DurableOp => ({
  op: "del",
  table: TABLE.outbox,
  key: keyOf(record.requestId),
});

function copyRecord(record: OutboxRecord): OutboxRecord {
  return JSON.parse(JSON.stringify(record)) as OutboxRecord;
}
