import { assertEquals, assertRejects } from "@std/assert";
import { SimClockClient } from "./clock.ts";
import { extractCode, MailpitClient } from "./mailpit.ts";
import { ProbeClient } from "./probe.ts";

type Handler = (request: Request) => Response | Promise<Response>;

/** A `fetch` that answers from `routes` (`"METHOD /path?query"`) and records the calls. */
function fakeFetch(routes: Record<string, Handler>) {
  const calls: string[] = [];
  const fn = ((input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const key = `${request.method} ${url.pathname}${url.search}`;
    calls.push(key);
    const handler = routes[key];
    return Promise.resolve(
      handler ? handler(request) : new Response("no route", { status: 404 }),
    );
  }) as typeof fetch;
  return { fn, calls };
}

const jsonResponse = (body: unknown) =>
  new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json" },
  });

Deno.test("extractCode finds six standalone digits", () => {
  assertEquals(extractCode("Your code is 123456."), "123456");
  assertEquals(extractCode("Order 1234567 and code 654321"), "654321");
  assertEquals(extractCode("no code here"), undefined);
  assertEquals(extractCode("PIN: 12-34", /(\d{2}-\d{2})/), "12-34");
});

const summary = (id: string, to: string) => ({
  ID: id,
  Subject: `subject ${id}`,
  Snippet: `snippet ${id}`,
  To: [{ Address: to }],
});

Deno.test("mailpit: waits for a code and skips messages already seen", async () => {
  const query = encodeURIComponent('to:"a@jetlag.test"');
  let polls = 0;
  const { fn } = fakeFetch({
    [`GET /api/v1/search?query=${query}`]: () => {
      polls++;
      // The first poll sees only the old message, the second also a new one.
      return jsonResponse({
        messages: polls === 1
          ? [summary("old", "a@jetlag.test")]
          : [summary("new", "a@jetlag.test"), summary("old", "a@jetlag.test")],
      });
    },
    "GET /api/v1/message/old": () =>
      jsonResponse({
        ...summary("old", "a@jetlag.test"),
        Text: "code 111111",
        HTML: "",
      }),
    "GET /api/v1/message/new": () =>
      jsonResponse({
        ...summary("new", "a@jetlag.test"),
        Text: "code 222222",
        HTML: "",
      }),
  });
  const mail = new MailpitClient("http://mail/", fn);
  const { code, mail: message } = await mail.waitForCode("a@jetlag.test", {
    ignore: new Set(["old"]),
  });
  assertEquals([code, message.id, polls], ["222222", "new", 2]);
});

Deno.test("mailpit: times out when no message has a code", async () => {
  const query = encodeURIComponent('to:"b@jetlag.test"');
  const { fn } = fakeFetch({
    [`GET /api/v1/search?query=${query}`]: () =>
      jsonResponse({ messages: null }),
  });
  await assertRejects(
    () =>
      new MailpitClient("http://mail", fn).waitForCode("b@jetlag.test", {
        timeoutMs: 300,
      }),
    Error,
    "mail to b@jetlag.test",
  );
});

Deno.test("mailpit: inject posts a message, clear deletes all", async () => {
  let sent: unknown;
  const { fn, calls } = fakeFetch({
    "POST /api/v1/send": async (r) => {
      sent = await r.json();
      return jsonResponse({ ID: "x" });
    },
    "DELETE /api/v1/messages": () => jsonResponse({}),
  });
  const mail = new MailpitClient("http://mail", fn);
  await mail.inject({ to: "c@jetlag.test", subject: "s", text: "t" });
  await mail.clear();
  assertEquals(sent, {
    From: { Email: "e2e@jetlag.test" },
    To: [{ Email: "c@jetlag.test" }],
    Subject: "s",
    Text: "t",
  });
  assertEquals(calls, ["POST /api/v1/send", "DELETE /api/v1/messages"]);
});

Deno.test("clock: reads and moves, and reports api errors", async () => {
  const { fn } = fakeFetch({
    "GET /internal/dev/clock": () =>
      jsonResponse({ driver: "sim", now: "2026-06-01T12:00:00Z" }),
    "POST /internal/dev/clock": async (r) => {
      const body = await r.json() as { advance?: string };
      return body.advance === "PT30M"
        ? jsonResponse({ driver: "sim", now: "2026-06-01T12:30:00Z" })
        : new Response('{"code":"request.invalid"}', { status: 400 });
    },
  });
  const clock = new SimClockClient("https://api/", fn);
  assertEquals((await clock.now()).now, "2026-06-01T12:00:00Z");
  assertEquals((await clock.advance("PT30M")).now, "2026-06-01T12:30:00Z");
  await assertRejects(() => clock.advance("P1D"), Error, "400");
});

Deno.test("probe: waits for a platform's state", async () => {
  let polls = 0;
  const { fn } = fakeFetch({
    "GET /internal/dev/probe": () => {
      polls++;
      return jsonResponse({
        probes: polls < 2 ? [] : [{
          seq: 1,
          platform: "ios",
          state: "api reachable",
          receivedAt: "2026-06-01T12:00:00Z",
        }],
      });
    },
  });
  const probe = await new ProbeClient("https://api", fn).waitFor(
    "ios",
    "api reachable",
    5000,
  );
  assertEquals(probe.seq, 1);
  assertEquals(polls, 2);
});
