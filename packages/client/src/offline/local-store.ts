// The offline-first layer in one object (05 §4.6.1): the durable store, the
// outbox, connectivity, low-bandwidth mode and one `GameSync` per game, wired
// to the realtime client and the server clock.
import type { StreamPage } from "@jetlag/api/realtime";
import type {
  ConnectionState,
  RealtimeClient,
  Subscription,
} from "../realtime.ts";
import {
  type LocalClock,
  type Random,
  systemLocalClock,
  systemRandom,
  systemTimers,
  type Timers,
} from "../runtime.ts";
import type { ServerClock } from "../server-clock.ts";
import { Connectivity, type SyncState } from "./connectivity.ts";
import { type Durable, type DurableOp, keyOf, TABLE } from "./durable.ts";
import { type GameFold, GameSync, type WireGameView } from "./game-sync.ts";
import type { IntentClassifier } from "./intent-class.ts";
import { LowBandwidth, type LowBandwidthSetting } from "./low-bandwidth.ts";
import { Outbox, type Send } from "./outbox.ts";
import type { BackoffOptions } from "../runtime.ts";

export interface LocalStoreOptions {
  durable: Durable;
  /** The account id. A store written for another account is emptied. */
  owner: string;
  serverClock: ServerClock;
  /** Sends one intent. Bind it to the HTTP client with `context.idempotencyKey`. */
  send: Send;
  /** `http.api.games.streamPage`. */
  streamPage: (input: {
    gameId: string;
    stream: string;
    from: number;
    limit: number;
  }) => Promise<StreamPage>;
  /** `http.api.games.view`, as JSON (see `gameViewLoader`). */
  loadView: (gameId: string) => Promise<WireGameView>;
  classify?: IntentClassifier;
  lowBandwidth?: LowBandwidthSetting;
  /**
   * `http.auth.onTokens`: a new access token lifts the hold a 401 put on the
   * outbox, whoever ran the refresh.
   */
  onTokens?: (listener: () => void) => () => void;
  /** The app's own connectivity, so its banner and the outbox share one. */
  connectivity?: Connectivity;
  local?: LocalClock;
  timers?: Timers;
  random?: Random;
  backoff?: BackoffOptions;
  criticalBackoff?: BackoffOptions;
}

/** Whether the platform promised not to evict the store (03 §9.3 warns if not). */
export type Durability = "persistent" | "best_effort";

/** The clock offset is saved at most this often. */
const SAVE_OFFSET_EVERY = Temporal.Duration.from({ seconds: 60 });

const OWNER = "owner";
const OFFSET = "clockOffset";

export class LocalStore {
  readonly outbox: Outbox;
  readonly connectivity: Connectivity;
  readonly lowBandwidth: LowBandwidth;
  /** True when the store held another account's data and was emptied. */
  readonly wiped: boolean;
  readonly #o: LocalStoreOptions;
  readonly #local: LocalClock;
  readonly #games: Map<string, GameSync<unknown, unknown>>;
  readonly #cleanup: (() => void)[] = [];
  #foreground = true;
  #lastSave: Temporal.Duration | undefined;

  private constructor(
    options: LocalStoreOptions,
    outbox: Outbox,
    connectivity: Connectivity,
    lowBandwidth: LowBandwidth,
    games: Map<string, GameSync<unknown, unknown>>,
    wiped: boolean,
  ) {
    this.#o = options;
    this.#games = games;
    this.#local = options.local ?? systemLocalClock;
    this.outbox = outbox;
    this.connectivity = connectivity;
    this.lowBandwidth = lowBandwidth;
    this.wiped = wiped;
  }

  static async open(options: LocalStoreOptions): Promise<LocalStore> {
    const { durable, owner, serverClock } = options;
    const local = options.local ?? systemLocalClock;
    const timers = options.timers ?? systemTimers;
    const random = options.random ?? systemRandom;

    const stored = await durable.get(TABLE.meta, keyOf(OWNER));
    const wiped = stored !== undefined && stored !== owner;
    if (wiped) await wipeDurable(durable);
    if (stored !== owner) {
      await durable.commit([metaOp(OWNER, owner)]);
    }

    const offset = await durable.get(TABLE.meta, keyOf(OFFSET));
    if (typeof offset === "string") {
      serverClock.restore(Temporal.Duration.from(offset));
    }

    const connectivity = options.connectivity ??
      new Connectivity({ local, timers });
    const lowBandwidth = new LowBandwidth({
      local,
      timers,
      ...(options.lowBandwidth === undefined
        ? {}
        : { setting: options.lowBandwidth }),
    });

    const games = new Map<string, GameSync<unknown, unknown>>();
    const send: Send = async (record, context) => {
      const started = local.mono();
      const result = await options.send(record, context);
      lowBandwidth.recordRoundTrip(local.mono().subtract(started));
      return result;
    };
    const outbox = await Outbox.open({
      durable,
      send,
      serverClock,
      connectivity,
      basedOn: (game) => game === null ? 0 : games.get(game)?.basedOnSeq() ?? 0,
      local,
      timers,
      random,
      ...(options.classify === undefined ? {} : { classify: options.classify }),
      ...(options.backoff === undefined ? {} : { backoff: options.backoff }),
      ...(options.criticalBackoff === undefined
        ? {}
        : { criticalBackoff: options.criticalBackoff }),
    });
    const store = new LocalStore(
      options,
      outbox,
      connectivity,
      lowBandwidth,
      games,
      wiped,
    );
    store.#wire();
    // Records from an earlier run are sent as soon as the network allows.
    outbox.flush();
    return store;
  }

  #wire(): void {
    const { serverClock } = this.#o;
    let lastState: SyncState["kind"] = this.connectivity.state().kind;
    this.#cleanup.push(
      this.connectivity.onChange((state) => {
        // Anything but offline is a reason to try what is waiting.
        if (lastState === "offline" && state.kind !== "offline") {
          this.outbox.connectivityChanged();
        }
        lastState = state.kind;
      }),
      serverClock.onChange(() => void this.#saveOffset()),
    );
    const off = this.#o.onTokens?.(() => this.outbox.tokensRenewed());
    if (off !== undefined) this.#cleanup.push(off);
  }

  async #saveOffset(): Promise<void> {
    const now = this.#local.mono();
    if (
      this.#lastSave !== undefined &&
      Temporal.Duration.compare(
          now.subtract(this.#lastSave),
          SAVE_OFFSET_EVERY,
        ) <
        0
    ) return;
    if (this.#o.serverClock.status() !== "verified") return;
    this.#lastSave = now;
    try {
      await this.#o.durable.commit([
        metaOp(OFFSET, this.#o.serverClock.offset().toString()),
      ]);
    } catch {
      // A full disk loses one estimate. The next sample saves another.
    }
  }

  // -- games -----------------------------------------------------------------

  /** Opens (or returns) the local copy of a game. */
  async game<S, E>(id: string, fold: GameFold<S, E>): Promise<GameSync<S, E>> {
    const existing = this.#games.get(id);
    if (existing !== undefined) return existing as GameSync<S, E>;
    const game = await GameSync.open<S, E>({
      game: id,
      durable: this.#o.durable,
      outbox: this.outbox,
      fold,
      streamPage: this.#o.streamPage,
      loadView: () => this.#o.loadView(id),
      connectivity: this.connectivity,
      lowBandwidth: this.lowBandwidth,
      local: this.#local,
    });
    this.#games.set(id, game as GameSync<unknown, unknown>);
    return game;
  }

  /** Opens a game and follows it on the realtime client from the stored cursors. */
  async follow<S, E>(
    realtime: RealtimeClient,
    id: string,
    fold: GameFold<S, E>,
  ): Promise<{ game: GameSync<S, E>; subscription: Subscription }> {
    const game = await this.game(id, fold);
    return { game, subscription: realtime.subscribe(id, game, game.cursors()) };
  }

  // -- environment -----------------------------------------------------------

  /** Reports the realtime state, and passes low-bandwidth mode to the server. */
  attach(realtime: RealtimeClient): () => void {
    const off = [
      realtime.onState((state: ConnectionState) =>
        this.connectivity.setRealtime(state)
      ),
      this.lowBandwidth.onChange((policy) =>
        realtime.setForeground(this.#foreground, policy.low)
      ),
    ];
    this.connectivity.setRealtime(realtime.state);
    realtime.setForeground(this.#foreground, this.lowBandwidth.policy().low);
    const detach = () => off.forEach((f) => f());
    this.#cleanup.push(detach);
    return detach;
  }

  /** App foreground flag, for presence (05 §7). */
  setForeground(foreground: boolean, realtime?: RealtimeClient): void {
    this.#foreground = foreground;
    realtime?.setForeground(foreground, this.lowBandwidth.policy().low);
  }

  /** The OS says the network came or went. */
  setNetwork(online: boolean): void {
    this.connectivity.setNetwork(online);
    if (online) this.outbox.flush();
  }

  async durability(): Promise<Durability> {
    return (await this.#o.durable.persistent()) ? "persistent" : "best_effort";
  }

  /** Everything this device holds for the account: sign-out and account deletion. */
  async wipe(): Promise<void> {
    this.outbox.stop();
    for (const game of this.#games.values()) game.close();
    this.#games.clear();
    await wipeDurable(this.#o.durable);
  }

  close(): void {
    for (const stop of this.#cleanup) stop();
    this.#cleanup.length = 0;
    this.outbox.stop();
    this.connectivity.stop();
    this.lowBandwidth.stop();
    for (const game of this.#games.values()) game.close();
    this.#games.clear();
    this.#o.durable.close();
  }
}

/**
 * Empties every table of the device's store: what an account left on a device
 * that has not opened its `LocalStore` yet (a sign-out before any game).
 */
export async function wipeDurable(durable: Durable): Promise<void> {
  await durable.commit(
    Object.values(TABLE).map((table): DurableOp => ({
      op: "delPrefix",
      table,
      prefix: "",
    })),
  );
}

function metaOp(key: string, value: string): DurableOp {
  return { op: "put", table: TABLE.meta, key: keyOf(key), value };
}
