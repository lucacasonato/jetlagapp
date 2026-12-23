import { assertEquals, assertThrows } from "@std/assert";
import { createRelay, formatAlert, parseRelayConfig } from "./relay.ts";

// Shape of a Railway webhook (docs: type, details, resource, severity, timestamp).
const deployFailed = {
  type: "Deployment.failed",
  severity: "ERROR",
  timestamp: "2026-12-23T17:00:00Z",
  details: { status: "FAILED", branch: "main" },
  resource: {
    project: { id: "p1", name: "jetlagapp" },
    environment: { id: "e1", name: "staging" },
    service: { id: "s1", name: "api" },
  },
};

Deno.test("formatAlert builds a short title and location", () => {
  const alert = formatAlert(deployFailed);
  assertEquals(alert.title, "[ERROR] Deployment.failed");
  assertEquals(alert.priority, 1);
  assertEquals(
    alert.message,
    "jetlagapp / staging / api\n2026-12-23T17:00:00Z\nstatus: FAILED",
  );
});

Deno.test("formatAlert survives unknown payloads", () => {
  assertEquals(formatAlert(null).title, "Unknown event");
  assertEquals(formatAlert([1]).message, "Unknown event");
});

Deno.test("resolved events are quiet", () => {
  assertEquals(formatAlert({ type: "Monitor.resolved" }).priority, -1);
});

function setup(destinationOk = true) {
  const sent: { url: string; body: string; type: string | null }[] = [];
  const fetcher: typeof fetch = (input, init) => {
    const headers = new Headers(init?.headers);
    sent.push({
      url: String(input),
      body: String(init?.body),
      type: headers.get("content-type"),
    });
    return Promise.resolve(
      new Response("", { status: destinationOk ? 200 : 500 }),
    );
  };
  const relay = createRelay({
    secret: "s3cret",
    destination: { kind: "json", url: "http://test.invalid/pager" },
  }, fetcher);
  const post = (body: string, auth = "Bearer s3cret") =>
    relay(
      new Request("http://relay/alert", {
        method: "POST",
        headers: { authorization: auth },
        body,
      }),
    );
  return { sent, post, relay };
}

Deno.test("forced alert reaches the destination", async () => {
  const { sent, post } = setup();
  const res = await post(JSON.stringify(deployFailed));
  assertEquals(res.status, 200);
  assertEquals(sent.length, 1);
  assertEquals(sent[0].url, "http://test.invalid/pager");
  assertEquals(sent[0].type, "application/json");
  assertEquals(JSON.parse(sent[0].body).title, "[ERROR] Deployment.failed");
});

Deno.test("a wrong secret is rejected and nothing is sent", async () => {
  const { sent, post } = setup();
  assertEquals((await post("{}", "Bearer nope")).status, 401);
  assertEquals((await post("{}", "")).status, 401);
  assertEquals(sent.length, 0);
});

Deno.test("bad json is a 400, a failing destination is a 502", async () => {
  assertEquals((await setup().post("{")).status, 400);
  assertEquals((await setup(false).post("{}")).status, 502);
});

Deno.test("pushover destination posts a form", async () => {
  const bodies: string[] = [];
  const relay = createRelay(
    {
      secret: "s",
      destination: {
        kind: "pushover",
        url: "http://p.invalid",
        token: "t",
        user: "u",
      },
    },
    (_input, init) => {
      bodies.push(String(init?.body));
      return Promise.resolve(new Response(""));
    },
  );
  await relay(
    new Request("http://relay/alert", {
      method: "POST",
      headers: { authorization: "Bearer s" },
      body: JSON.stringify(deployFailed),
    }),
  );
  const form = new URLSearchParams(bodies[0]);
  assertEquals(form.get("token"), "t");
  assertEquals(form.get("user"), "u");
  assertEquals(form.get("priority"), "1");
});

Deno.test("health and unknown routes", async () => {
  const { relay } = setup();
  assertEquals((await relay(new Request("http://relay/healthz"))).status, 200);
  assertEquals((await relay(new Request("http://relay/other"))).status, 404);
});

Deno.test("config needs a secret and a destination", () => {
  assertThrows(() => parseRelayConfig({}), Error, "PAGER_RELAY_SECRET");
  assertThrows(
    () =>
      parseRelayConfig({
        PAGER_RELAY_SECRET: "s",
        PAGER_DESTINATION_URL: "u",
        PAGER_DESTINATION_KIND: "pushover",
      }),
    Error,
    "PAGER_PUSHOVER_TOKEN",
  );
  assertEquals(
    parseRelayConfig({ PAGER_RELAY_SECRET: "s", PAGER_DESTINATION_URL: "u" })
      .destination.kind,
    "json",
  );
});
