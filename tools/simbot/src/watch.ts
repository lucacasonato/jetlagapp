// A bot's realtime side: it follows the game over the WebSocket as the app
// does, keeps the position it has applied in every stream, and counts what it
// received. At the end the cursors are compared with the HTTP view, so a
// missing or doubled event shows up.
import { RealtimeClient, type Subscription } from "@jetlag/client";
import type { Bot } from "./bot.ts";

export interface WatchReport {
  bot: string;
  /** Events applied, by stream class. */
  events: number;
  /** Position updates of other members that arrived. */
  locations: number;
  /** Times the socket dropped and came back. */
  reconnects: number;
  /** Streams whose position differs from the view's. */
  behind: string[];
}

export class Watcher {
  readonly #bot: Bot;
  readonly #client: RealtimeClient;
  #sub: Subscription | undefined;
  #events = 0;
  #locations = 0;
  #reconnects = 0;

  constructor(
    bot: Bot,
    apiUrl: string,
    openSocket: (url: string) => WebSocket,
  ) {
    this.#bot = bot;
    this.#client = new RealtimeClient({
      url: `${apiUrl.replace(/^http/, "ws")}/v1/ws`,
      client: "android/0.0.0",
      openSocket,
      http: bot.http,
      log: (event) => {
        if (event === "ws.lost") this.#reconnects++;
      },
    });
  }

  start(gameId: string): void {
    this.#client.start();
    this.#sub = this.#client.subscribe(gameId, {
      apply: ({ items }) => {
        this.#events += items.length;
      },
      resync: async ({ stream }) => {
        const view = await this.#bot.view(gameId);
        return view.streams.find((s) => s.stream === stream)?.head ?? 0;
      },
      locations: (items) => {
        this.#locations += items.length;
      },
    });
  }

  /** Waits for the socket to catch up with the view, then reports. */
  async finish(gameId: string): Promise<WatchReport> {
    const view = await this.#bot.view(gameId);
    const heads = new Map(view.streams.map((s) => [s.stream, s.head]));
    const behind = (): string[] => {
      const cursors = new Map(
        (this.#sub?.cursors() ?? []).map((c) => [c.stream, c.seq]),
      );
      return [...heads].filter(([stream, head]) =>
        (cursors.get(stream) ?? 0) < head
      ).map(([stream]) => stream);
    };
    const deadline = performance.now() + 3_000;
    while (behind().length > 0 && performance.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    const report: WatchReport = {
      bot: this.#bot.name,
      events: this.#events,
      locations: this.#locations,
      reconnects: this.#reconnects,
      behind: behind(),
    };
    this.#sub?.close();
    this.#client.stop();
    return report;
  }
}
