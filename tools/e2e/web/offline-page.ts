// The page the offline scenarios drive (CLI-02b). It is the client's offline
// layer on a real browser: IndexedDB, the browser's online and offline events,
// and `fetch`. There is no game screen yet (SCR-07a), so the page shows the
// state as text and exposes `window.jl` for the spec.
//
// The chat is the optimistic class, an answer the queued class, a curse the
// online-only class (01 §8.6). `TODO(SRV-13)`: the real intent route replaces
// `POST /v1/intents` and the real stream route replaces the fake one.
import {
  type GameFold,
  idbDurable,
  type IntentClassifier,
  LocalStore,
} from "../../../packages/client/src/offline/index.ts";
import {
  ApiProblemError,
  NetworkError,
  problemOfResponse,
} from "../../../packages/client/src/problems.ts";
import { ServerClock } from "../../../packages/client/src/server-clock.ts";
import { systemLocalClock } from "../../../packages/client/src/runtime.ts";
import type { StreamItem } from "../../../packages/api/src/realtime.ts";

const params = new URLSearchParams(location.search);
const api = params.get("api") ?? "";
const dbName = params.get("db") ?? "e2e";

interface Chat {
  lines: string[];
  answers: number;
}
type ChatEvent = { type: "Chat"; text: string } | { type: "Answered" };

const fold: GameFold<Chat, ChatEvent> = {
  initial: () => ({ lines: [], answers: 0 }),
  evolve: (state, event) =>
    event.type === "Chat"
      ? { ...state, lines: [...state.lines, event.text] }
      : { ...state, answers: state.answers + 1 },
  decode(item) {
    const data = item.data as { text?: string };
    if (item.type === "Chat") return { type: "Chat", text: data.text ?? "" };
    if (item.type === "Answered") return { type: "Answered" };
    return undefined;
  },
  predict: (record) =>
    record.type === "Chat"
      ? [{
        type: "Chat",
        text: String((record.payload as { text: string }).text),
      }]
      : [],
};

const classify: IntentClassifier = (type) => {
  switch (type) {
    case "Chat":
      return { class: "optimistic" };
    case "Answer":
      return { class: "queued", critical: true };
    case "CastCurse":
      return { class: "online_only", reason: "curse_conditions" };
    default:
      return { class: "online_only", reason: "needs_connection" };
  }
};

async function main(): Promise<void> {
  const store = await LocalStore.open({
    durable: await idbDurable(`jetlag-${dbName}`),
    owner: "e2e-user",
    serverClock: new ServerClock(systemLocalClock),
    classify,
    // Fast retries: the scenarios do not wait for a 30 s backoff.
    backoff: {
      base: Temporal.Duration.from({ milliseconds: 50 }),
      cap: Temporal.Duration.from({ milliseconds: 200 }),
    },
    criticalBackoff: {
      base: Temporal.Duration.from({ milliseconds: 50 }),
      cap: Temporal.Duration.from({ milliseconds: 200 }),
    },
    async send(record, { idempotencyKey, signal }) {
      let response: Response;
      try {
        response = await fetch(`${api}/v1/intents`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "idempotency-key": idempotencyKey,
          },
          body: JSON.stringify({
            game: record.game,
            type: record.type,
            payload: record.payload,
            basedOnSeq: record.basedOnSeq,
          }),
          signal,
        });
      } catch (error) {
        throw new NetworkError(error);
      }
      if (!response.ok) throw await problemOfResponse(response);
      const body = await response.json() as {
        receivedAt: string;
        streamSeq: number;
      };
      return {
        ok: true,
        receivedAt: Temporal.Instant.from(body.receivedAt),
        streamSeq: body.streamSeq,
      };
    },
    async streamPage({ gameId, stream, from }) {
      const response = await fetch(
        `${api}/v1/games/${gameId}/streams/${stream}?from=${from}`,
      );
      if (!response.ok) throw await problemOfResponse(response);
      return await response.json();
    },
    // The stand-in server has no `/view`; its scenarios never resync.
    loadView: () => Promise.reject(new Error("no view in this harness")),
  });
  const game = await store.game("g1", fold);

  addEventListener("online", () => store.setNetwork(true));
  addEventListener("offline", () => store.setNetwork(false));
  store.setNetwork(navigator.onLine);

  const view = () => ({
    lines: game.rendered().lines,
    confirmed: game.confirmed().lines,
    answers: game.rendered().answers,
    cursors: game.cursors(),
    pending: store.outbox.pending("g1").map((r) => ({
      id: r.requestId,
      type: r.type,
      status: r.status,
    })),
    rejected: store.outbox.records("g1").filter((r) => r.status === "rejected")
      .map((r) => ({ id: r.requestId, code: r.problem?.code })),
    sync: store.connectivity.state().kind,
  });
  const show = () => {
    document.getElementById("state")!.textContent = JSON.stringify(view());
  };
  game.onChange(show);
  store.outbox.onChange(show);
  store.connectivity.onChange(show);
  show();

  async function submit(
    type: string,
    payload: unknown,
  ): Promise<{ id: string } | { refused: string }> {
    try {
      const record = await store.outbox.submit({
        game: "g1",
        type,
        payload: payload as never,
      });
      return { id: record.requestId };
    } catch (error) {
      if (error instanceof Error && "messageKey" in error) {
        return {
          refused: String((error as { messageKey: string }).messageKey),
        };
      }
      if (error instanceof ApiProblemError) return { refused: error.code };
      throw error;
    }
  }

  /** Reads what the server has after the cursors, as the realtime client would. */
  async function pull(): Promise<void> {
    const cursor = game.cursors().find((c) => c.stream === "s")?.seq ?? 0;
    const page = await store.game("g1", fold).then(() =>
      fetch(`${api}/v1/games/g1/streams/s?from=${cursor}`).then((r) => r.json())
    ) as { items: StreamItem[] };
    await game.apply({ stream: "s", items: page.items });
  }

  (globalThis as unknown as { jl: unknown }).jl = {
    submit,
    pull,
    view,
    retryNow: () => store.outbox.flush(),
    deliveryState: (id: string) => {
      const s = store.outbox.deliveryState(id);
      return s === undefined ? null : JSON.parse(JSON.stringify(s));
    },
    durability: () => store.durability(),
  };
  document.documentElement.dataset["ready"] = "true";
}

void main();
