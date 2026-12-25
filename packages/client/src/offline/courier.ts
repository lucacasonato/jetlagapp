// The web side of the native courier (05 §4.6.4).
//
// When the app goes to the background, queued deadline-critical intents are
// handed to the shell, which sends them with the same `Idempotency-Key` while
// the web view is suspended. The outbox marks them `courier` and sends nothing
// for them. On the next resume the courier's results settle the records, and
// anything it gave up on goes back to the outbox, which sends it with the same
// key. Either path may deliver first; the server returns the first outcome.
import { COURIER_UNDELIVERED } from "@jetlag/bridge";
import type { CourierRequest, CourierStatus, Handle } from "@jetlag/bridge";
import type { Cancel, Timers } from "../runtime.ts";
import { systemTimers } from "../runtime.ts";
import type { Outbox, OutboxRecord } from "./outbox.ts";

export { COURIER_UNDELIVERED };

/** The part of `bridge.courier` the handoff uses. */
export interface CourierPort {
  enqueue(request: CourierRequest): Promise<void>;
  status(ids: string[]): Promise<CourierStatus[]>;
  addListener(
    event: "delivered",
    callback: (e: { id: string; receivedAt: string }) => void,
  ): Handle;
  addListener(
    event: "failed",
    callback: (e: { id: string; problemCode: string }) => void,
  ): Handle;
}

/** What the app turns an outbox record into. The handoff adds the rest. */
export interface CourierBody {
  method: CourierRequest["method"];
  path: string;
  /** `Authorization` with the courier token, `Content-Type`. Not the idempotency key. */
  headers: Record<string, string>;
  /** JSON text. */
  body: string | null;
}

export interface CourierHandoffOptions {
  outbox: Outbox;
  courier: CourierPort;
  /** The `app` group of the bridge, when it has `app.stateChange.v1`. */
  app?: {
    addListener(
      event: "stateChange",
      callback: (e: { state: "active" | "inactive" | "background" }) => void,
    ): Handle;
  };
  /**
   * Builds the request for a record, or null when it can't go to the courier
   * (no courier token for its game, a route the courier does not take). Such
   * a record stays in the outbox.
   */
  request(record: Readonly<OutboxRecord>): Promise<CourierBody | null>;
  /** Used when a record has no `notAfter`. Default: 12 hours after the handover. */
  defaultWindow?: Temporal.Duration;
  /** The current instant, for `notAfter` and nothing else. */
  now(): Temporal.Instant;
  /**
   * After a resume, how long the courier gets to report records that it still
   * holds before the outbox takes them back. Default: 20 seconds.
   */
  takeBackAfter?: Temporal.Duration;
  timers?: Timers;
}

const DEFAULT_WINDOW = Temporal.Duration.from({ hours: 12 });
const DEFAULT_TAKE_BACK = Temporal.Duration.from({ seconds: 20 });

export class CourierHandoff {
  readonly #o: CourierHandoffOptions;
  readonly #timers: Timers;
  readonly #handles: Handle[] = [];
  #takeBack: Cancel | undefined;
  #handingOver: Promise<void> | undefined;
  #reconciling: Promise<void> | undefined;

  constructor(options: CourierHandoffOptions) {
    this.#o = options;
    this.#timers = options.timers ?? systemTimers;
  }

  /**
   * Subscribes to the courier's results and to the app state, and settles
   * what the courier did since the last run.
   */
  async start(): Promise<void> {
    this.#handles.push(
      this.#o.courier.addListener("delivered", (e) => {
        void this.#o.outbox.settleFromCourier(e.id, {
          ok: true,
          receivedAt: Temporal.Instant.from(e.receivedAt),
        });
      }),
      this.#o.courier.addListener("failed", (e) => {
        void this.#failed(e.id, e.problemCode);
      }),
    );
    if (this.#o.app) {
      this.#handles.push(
        this.#o.app.addListener("stateChange", ({ state }) => {
          if (state === "background") void this.handOver();
          else if (state === "active") void this.reconcile();
        }),
      );
    }
    await this.reconcile();
  }

  stop(): void {
    for (const handle of this.#handles.splice(0)) handle.remove();
    this.#takeBack?.();
    this.#takeBack = undefined;
  }

  /**
   * Hands the queued deadline-critical records to the shell. Call when the
   * app goes to the background. A record the shell refuses stays queued.
   */
  handOver(): Promise<void> {
    this.#handingOver ??= this.#handOver().finally(() => {
      this.#handingOver = undefined;
    });
    return this.#handingOver;
  }

  async #handOver(): Promise<void> {
    const handed: string[] = [];
    const now = this.#o.now();
    const window = this.#o.defaultWindow ?? DEFAULT_WINDOW;
    for (const record of this.#o.outbox.pending()) {
      if (
        !record.critical ||
        (record.status !== "queued" && record.status !== "sending")
      ) continue;
      try {
        const built = await this.#o.request(record);
        if (built === null) continue;
        await this.#o.courier.enqueue({
          id: record.requestId,
          method: built.method,
          path: built.path,
          headers: {
            ...built.headers,
            "idempotency-key": record.requestId,
          },
          body: built.body,
          notAfter: (record.notAfter === undefined
            ? now.add(window)
            : Temporal.Instant.from(record.notAfter)).toString({
              fractionalSecondDigits: 3,
            }) as CourierRequest["notAfter"],
        });
        handed.push(record.requestId);
      } catch {
        // The shell refused or is unreachable: the outbox keeps the record.
      }
    }
    await this.#o.outbox.markCourier(handed);
  }

  /**
   * Settles records the courier delivered or refused while the web view was
   * away. Records the courier still holds are given `takeBackAfter` to
   * report, and are then sent by the outbox.
   */
  reconcile(): Promise<void> {
    this.#reconciling ??= this.#reconcile().finally(() => {
      this.#reconciling = undefined;
    });
    return this.#reconciling;
  }

  async #reconcile(): Promise<void> {
    const held = this.#o.outbox.records().filter((r) => r.status === "courier");
    if (held.length === 0) return;
    let statuses: CourierStatus[];
    try {
      statuses = await this.#o.courier.status(held.map((r) => r.requestId));
    } catch {
      this.#scheduleTakeBack();
      return;
    }
    const byId = new Map(statuses.map((s) => [s.id, s]));
    const takeBack: string[] = [];
    let waiting = false;
    for (const record of held) {
      const status = byId.get(record.requestId);
      if (status === undefined) {
        // The shell has no memory of it.
        takeBack.push(record.requestId);
      } else if (status.state === "delivered") {
        await this.#o.outbox.settleFromCourier(record.requestId, {
          ok: true,
          receivedAt: Temporal.Instant.from(status.receivedAt),
        });
      } else if (status.state === "failed") {
        await this.#failed(record.requestId, status.problemCode);
      } else {
        waiting = true;
      }
    }
    if (takeBack.length > 0) {
      await this.#o.outbox.takeBackFromCourier(takeBack);
    }
    if (waiting) this.#scheduleTakeBack();
  }

  async #failed(id: string, problemCode: string): Promise<void> {
    // The courier token ran out or its session ended: the outbox has its own.
    if (
      problemCode === COURIER_UNDELIVERED ||
      problemCode === "auth.unauthenticated"
    ) {
      await this.#o.outbox.takeBackFromCourier([id]);
    } else {
      await this.#o.outbox.settleFromCourier(id, {
        ok: false,
        problem: { code: problemCode, params: {} },
      });
    }
  }

  /** One more look after `takeBackAfter`, then the outbox sends what is left. */
  #scheduleTakeBack(): void {
    if (this.#takeBack !== undefined) return;
    this.#takeBack = this.#timers.after(
      this.#o.takeBackAfter ?? DEFAULT_TAKE_BACK,
      () => {
        this.#takeBack = undefined;
        void this.#takeBackRest();
      },
    );
  }

  async #takeBackRest(): Promise<void> {
    await this.reconcile();
    const left = this.#o.outbox.records().filter((r) => r.status === "courier");
    if (left.length > 0) {
      await this.#o.outbox.takeBackFromCourier(left.map((r) => r.requestId));
    }
  }
}
