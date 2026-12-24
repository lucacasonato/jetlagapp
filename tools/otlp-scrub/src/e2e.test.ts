// Runs a real Deno process with OTEL_DENO=true and checks what a fake
// collector receives, with and without the relay in between. This is the test
// for the PLAT-08 finding: Deno's built-in spans carry `url.full` and
// `url.query`. The run without the relay proves the relay is what scrubs.
import { assert } from "@std/assert";
import { createRelay } from "./relay.ts";

const CHILD = new URL("./e2e-child.ts", import.meta.url).pathname;

const SECRETS = [
  "INSECRET",
  "OUTSECRET",
  "35.1234567",
  "139.7654321",
  "lat=",
  "frag",
  "Zz9yXx8wVv7uTt6sRr5qPp4o",
  "Ab3dEf6hIj9lMn2pQr5tUv8x",
];

async function waitFor(condition: () => boolean, ms: number): Promise<void> {
  const deadline = performance.now() + ms;
  while (!condition() && performance.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/** What the collector got from a child process that exports to the relay or straight to it. */
async function run(viaRelay: boolean): Promise<string> {
  const received: string[] = [];
  const collector = Deno.serve(
    { hostname: "127.0.0.1", port: 0, onListen() {} },
    async (request) => {
      if (new URL(request.url).pathname === "/v1/traces") {
        received.push(await request.text());
      }
      return new Response("{}", {
        headers: { "content-type": "application/json" },
      });
    },
  );
  const upstream = `http://127.0.0.1:${collector.addr.port}`;
  const relay = Deno.serve(
    { hostname: "127.0.0.1", port: 0, onListen() {} },
    createRelay({ upstream, log: () => {} }),
  );
  try {
    const command = new Deno.Command("deno", {
      args: ["run", "--allow-net", "--allow-env", CHILD],
      env: {
        OTEL_DENO: "true",
        OTEL_EXPORTER_OTLP_ENDPOINT: viaRelay
          ? `http://127.0.0.1:${relay.addr.port}`
          : upstream,
        OTEL_EXPORTER_OTLP_PROTOCOL: "http/json",
        OTEL_METRICS_EXPORTER: "none",
        OTEL_LOGS_EXPORTER: "none",
        OTEL_BSP_SCHEDULE_DELAY: "100",
        E2E_TARGET: upstream,
      },
      stdout: "null",
      stderr: "piped",
    });
    const child = command.spawn();
    const status = await child.status;
    const stderr = new TextDecoder().decode(
      await new Response(child.stderr).arrayBuffer(),
    );
    assert(status.success, stderr);
    await waitFor(() => received.join("").includes("url.path"), 5000);
  } finally {
    await relay.shutdown();
    await collector.shutdown();
  }
  return received.join("\n");
}

Deno.test("Deno's own spans reach the collector without queries, tokens or coordinates", async () => {
  const text = await run(true);
  // Deno exported spans for the server and the client request.
  assert(text.includes('"url.path"'), "no spans arrived");
  assert(text.includes("/v1/x/"), "the server span is missing");
  assert(text.includes("/outbound/"), "the fetch span is missing");
  for (const secret of SECRETS) {
    assert(!text.includes(secret), `leaked: ${secret}`);
  }
  assert(!text.includes('"url.query"'), "url.query was exported");
  assert(text.includes("[token]"));
});

Deno.test("without the relay the same spans do carry the secrets", async () => {
  const text = await run(false);
  assert(text.includes('"url.path"'), "no spans arrived");
  // Proves the test above is checking something: Deno itself does not scrub.
  assert(text.includes("INSECRET"), "the control run has nothing to scrub");
  assert(text.includes("OUTSECRET"));
  assert(text.includes('"url.query"'));
});
