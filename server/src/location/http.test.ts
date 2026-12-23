// `POST /v1/games/{gameId}/locations`: the HTTP side of the uplink.
import { assertEquals } from "@std/assert";
import {
  ago,
  fix,
  GAME,
  gzip,
  locationApp,
  locationHarness,
} from "./testing.ts";

const post = (
  body: BodyInit,
  headers: Record<string, string> = {},
  token = "tok-cy",
) =>
  new Request(`http://localhost/v1/games/${GAME}/locations`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      ...headers,
    },
    body,
  });

Deno.test("a batch over HTTP gets the same answer as over the socket, without an idempotency key", async () => {
  const h = await locationHarness();
  const app = locationApp(h);
  const fixes = [fix(ago(h, 2), 47.1, 8.1), fix(ago(h, 1), 47.2, 8.2)];
  const first = await app.handler(post(JSON.stringify({ batchSeq: 0, fixes })));
  assertEquals(first.status, 200);
  assertEquals(await first.json(), { accepted: 2, dropped: 0, sharing: true });
  // A retry of the same batch is harmless: the fixes are the same rows.
  const again = await app.handler(post(JSON.stringify({ batchSeq: 0, fixes })));
  assertEquals(again.status, 200);
  h.loc.flush();
  assertEquals(h.loc.store.count(), 2);
  await h.stop();
});

Deno.test("while paused the uploader is told to stop sampling", async () => {
  const h = await locationHarness();
  h.change({
    game: {
      pauses: [{
        id: "p" as never,
        reason: "safety",
        pausedBy: "ada" as never,
        pausedAt: h.sim.clock.now().subtract({ seconds: 30 }),
        resumedAt: null,
        closedBy: null,
        approvals: [],
        forcedResumeBy: null,
        resumePositions: [],
      }],
    },
  });
  const response = await locationApp(h).handler(
    post(JSON.stringify({ batchSeq: 0, fixes: [fix(ago(h, 1), 47.1, 8.1)] })),
  );
  assertEquals(await response.json(), {
    accepted: 0,
    dropped: 1,
    sharing: false,
  });
  await h.stop();
});

Deno.test("gzip bodies are inflated, and bad ones are refused", async () => {
  const h = await locationHarness();
  const app = locationApp(h);
  const body = JSON.stringify({
    batchSeq: 0,
    fixes: [fix(ago(h, 1), 47.1, 8.1)],
  });
  const ok = await app.handler(
    post(await gzip(body), { "content-encoding": "gzip" }),
  );
  assertEquals(ok.status, 200);

  const corrupt = await app.handler(
    post(new Uint8Array([1, 2, 3, 4]), { "content-encoding": "gzip" }),
  );
  assertEquals(corrupt.status, 400);
  const brotli = await app.handler(
    post(await gzip(body), { "content-encoding": "br" }),
  );
  assertEquals(brotli.status, 400);
  // 2 MiB of zeros compress to a few KB.
  const bomb = await gzip(" ".repeat(2 * 1024 * 1024));
  const refused = await app.handler(
    post(bomb, { "content-encoding": "gzip" }),
  );
  assertEquals(refused.status, 400);
  await h.stop();
});

Deno.test("invalid batches and outsiders are refused", async () => {
  const h = await locationHarness();
  const app = locationApp(h);
  const empty = await app.handler(
    post(JSON.stringify({ batchSeq: 0, fixes: [] })),
  );
  assertEquals(empty.status, 422);
  const tooMany = await app.handler(post(JSON.stringify({
    batchSeq: 0,
    fixes: Array.from({ length: 121 }, (_, i) => fix(ago(h, i), 47.1, 8.1)),
  })));
  assertEquals(tooMany.status, 422);
  const badTime = await app.handler(post(JSON.stringify({
    batchSeq: 0,
    fixes: [fix("yesterday", 47.1, 8.1)],
  })));
  assertEquals(badTime.status, 422);

  h.verifier.add("zed");
  const one = JSON.stringify({
    batchSeq: 0,
    fixes: [fix(ago(h, 1), 47.1, 8.1)],
  });
  assertEquals((await app.handler(post(one, {}, "tok-zed"))).status, 403);
  // A spectator is a member but has no position to share.
  assertEquals((await app.handler(post(one, {}, "tok-eve"))).status, 403);
  assertEquals(
    (await app.handler(post(one, {}, "tok-nobody"))).status,
    401,
  );
  await h.stop();
});
