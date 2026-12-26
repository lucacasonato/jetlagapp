// Check page, built with JETLAG_NATIVE_WEB=check (scripts/build-web.sh). A manual check of the deadline
// courier (NAT-07b) on a simulator or emulator. It needs the stand-in of
// `tools/dev-stack/src/native-check-server.ts` at `JETLAG_COURIER_CHECK` (the
// shells' `JETLAG_API_HOST` has to point at it too: the courier sends to the
// host it was built with).
//
// The page builds the real outbox and the courier handoff of `@jetlag/client`
// and holds the web layer offline, so a queued answer can only leave through
// the courier. Then:
//
//   1. it submits an answer, which the outbox queues;
//   2. the tester sends the app to the background (the handoff gives the
//      answer to the shell) and, after ten seconds or so, opens it again;
//   3. on resume the outbox settles the answer from the courier's result.
//
// The courier sends to `/v1/games/{id}/courier/intents`, the route that takes
// a courier token. With the stand-in alone the page uses a fixed game and
// token. With a real local api (`JETLAG_API_HOST` pointing at it), the
// stand-in's `/__courier-config` gives a real game, a courier token for it
// and an intent that the game takes.
//
// The stand-in server logs when the intent was applied and how often the key
// was seen: once means no second send. `?` after the key in the log line
// says the web layer sent it too.
import type { JetlagBridge } from "@jetlag/bridge";
import {
  Connectivity,
  CourierHandoff,
  memoryDurable,
  Outbox,
  ServerClock,
  systemLocalClock,
} from "@jetlag/client";
import type { CourierBody, JsonValue, SendResult } from "@jetlag/client";

type Say = (line: string) => void;

interface CourierConfig {
  game: string;
  token: string;
  type: string;
  payload: { [key: string]: JsonValue };
  real: boolean;
}

/** A real game from the stand-in, or its own fixed one. */
async function courierConfig(base: string): Promise<CourierConfig> {
  try {
    const response = await fetch(`${base}/__courier-config`);
    if (response.ok) {
      return { ...(await response.json() as CourierConfig), real: true };
    }
  } catch {
    // No real game: the stand-in's own.
  }
  return {
    game: "g1",
    token: "courier-token",
    type: "SendAnswer",
    payload: { question: "q1", answer: "yes" },
    real: false,
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function runCourierCheck(
  bridge: JetlagBridge,
  base: string,
  say: Say,
): Promise<void> {
  say(`courier capability ${bridge.capabilities.has("courier.v1")}`);
  const clock = new ServerClock(systemLocalClock);
  const connectivity = new Connectivity();
  const durable = memoryDurable();

  const config = await courierConfig(base);
  say(`game ${config.game} (${config.real ? "real api" : "stand-in"})`);

  const body = (record: { type: string; payload: unknown }) =>
    JSON.stringify({ type: record.type, payload: record.payload });
  const headers = {
    authorization: `Bearer ${config.token}`,
    "content-type": "application/json",
  };

  const outbox = await Outbox.open({
    durable,
    serverClock: clock,
    connectivity,
    classify: () => ({ class: "queued", critical: true }),
    // The web path. A line here means the web layer sent it.
    send: async (record, context): Promise<SendResult> => {
      say(`WEB SEND ${record.requestId}`);
      const response = await fetch(
        `${base}/v1/games/${config.game}/courier/intents`,
        {
          method: "POST",
          headers: { ...headers, "idempotency-key": context.idempotencyKey },
          body: body(record),
        },
      );
      const answer = await response.json() as { receivedAt: string };
      return { ok: true, receivedAt: Temporal.Instant.from(answer.receivedAt) };
    },
  });
  outbox.onEvent((event) => {
    if (event.kind === "delivered") {
      say(
        `OUTBOX DELIVERED ${event.record.requestId} receivedAt ${event.record.receivedAt}`,
      );
    }
  });

  const handoff = new CourierHandoff({
    outbox,
    courier: bridge.courier,
    app: bridge.app,
    now: () => clock.now(),
    takeBackAfter: Temporal.Duration.from({ seconds: 20 }),
    request: (record): Promise<CourierBody> =>
      Promise.resolve({
        method: "POST",
        path: `/v1/games/${record.game}/courier/intents`,
        headers,
        body: body(record),
      }),
  });
  await handoff.start();

  // The web layer is offline: nothing leaves except through the courier.
  connectivity.setNetwork(false);
  const record = await outbox.submit({
    game: config.game,
    type: config.type,
    payload: config.payload,
    notAfter: clock.now().add({ minutes: 10 }),
  });
  say(`queued ${record.requestId}: ${outbox.get(record.requestId)?.status}`);
  say("SEND THE APP TO THE BACKGROUND NOW, wait 10 s, then open it again");

  bridge.app.addListener("stateChange", ({ state }) => {
    say(`app state ${state}`);
    if (state === "active") {
      // Give the resume handler a moment, then look at the record.
      void sleep(1500).then(async () => {
        const now = outbox.get(record.requestId);
        say(
          `after resume: ${now?.status} receivedAt ${now?.receivedAt ?? "-"}`,
        );
        // The link is back: whatever the outbox still held would go out now.
        connectivity.setNetwork(true);
        outbox.connectivityChanged();
        await sleep(3000);
        say(
          `final: ${
            outbox.get(record.requestId)?.status
          } (server log: attempts per key at ${base}/__intents)`,
        );
      });
    }
  });
}
