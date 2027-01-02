import { assertEquals, assertRejects } from "@std/assert";
import {
  catchUp,
  parseState,
  ReplicationClient,
  ReplicationError,
  sequencePath,
} from "./replication.ts";
import { USER_AGENT } from "../sources.ts";

const DAY0 = Temporal.Instant.from("2026-12-01T00:00:00Z");

const stateText = (seq: number) =>
  `#Fri Jan 01 00:18:08 UTC 2027\nsequenceNumber=${seq}\ntimestamp=${
    DAY0.add({ hours: 24 * (seq - 5000) }).toString().replaceAll(":", "\\:")
  }\n`;

Deno.test("parseState reads the sequence and the escaped timestamp", () => {
  const s = parseState(
    "#Fri Jan 01 00:18:08 UTC 2027\nsequenceNumber=5224\ntimestamp=2027-01-01T00\\:00\\:00Z\n",
  );
  assertEquals(s.sequence, 5224);
  assertEquals(s.timestamp.toString(), "2027-01-01T00:00:00Z");
});

Deno.test("sequencePath pads to three groups", () => {
  assertEquals(sequencePath(5224), "000/005/224");
  assertEquals(sequencePath(0), "000/000/000");
  assertEquals(sequencePath(123456789), "123/456/789");
});

Deno.test("catchUp batches the missed sequences", () => {
  assertEquals(catchUp(10, 10, 7), []);
  assertEquals(catchUp(10, 12, 7), [[11, 12]]);
  assertEquals(catchUp(10, 25, 7), [
    [11, 12, 13, 14, 15, 16, 17],
    [18, 19, 20, 21, 22, 23, 24],
    [25],
  ]);
});

/** A replication server with states 5000..latest, counting requests. */
function server(latest: number, fail: Record<string, number[]> = {}) {
  const asked: string[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const fetchFn =
    (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const path = url.replace("https://repl.test/day/", "");
      asked.push(path);
      assertEquals(new Headers(init?.headers).get("user-agent"), USER_AGENT);
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 1));
      inFlight--;
      const queued = fail[path];
      if (queued && queued.length > 0) {
        const status = queued.shift()!;
        return new Response("no", {
          status,
          headers: status === 429 ? { "retry-after": "3" } : {},
        });
      }
      if (path === "state.txt") return new Response(stateText(latest));
      const m = /^(\d{3})\/(\d{3})\/(\d{3})\.(state\.txt|osc\.gz)$/.exec(path);
      const seq = m ? Number(m[1]! + m[2]! + m[3]!) : -1;
      if (seq < 5000 || seq > latest) return new Response("", { status: 404 });
      return new Response(
        m![4] === "state.txt" ? stateText(seq) : `osc ${seq}`,
      );
    }) as typeof fetch;
  return { fetchFn, asked, maxInFlight: () => maxInFlight };
}

Deno.test("sequenceAt finds the newest state not after the planet", async () => {
  const s = server(5224);
  const sleeps: number[] = [];
  const client = new ReplicationClient({
    base: "https://repl.test/day",
    fetchFn: s.fetchFn,
    sleep: (ms) => (sleeps.push(ms), Promise.resolve()),
  });
  // Planet of 2026-12-28T00:00:00Z minus a second: state 5026 is at 12-27.
  const at = Temporal.Instant.from("2026-12-27T23:59:59Z");
  assertEquals((await client.sequenceAt(at)).sequence, 5026);
  // Exactly on a state: that state.
  assertEquals(
    (await client.sequenceAt(Temporal.Instant.from("2026-12-28T00:00:00Z")))
      .sequence,
    5027,
  );
  // Newer than the newest: the newest.
  assertEquals(
    (await client.sequenceAt(Temporal.Instant.from("2030-01-01T00:00:00Z")))
      .sequence,
    5224,
  );
  assertEquals(sleeps, []);
});

Deno.test("requests go one at a time and back off on errors", async () => {
  const s = server(5010, {
    "000/005/005.osc.gz": [503, 429],
    "000/005/006.osc.gz": [403],
  });
  const sleeps: number[] = [];
  const client = new ReplicationClient({
    base: "https://repl.test/day",
    fetchFn: s.fetchFn,
    sleep: (ms) => (sleeps.push(ms), Promise.resolve()),
  });
  const dir = await Deno.makeTempDir();
  try {
    await Promise.all([
      client.download(5004, `${dir}/a`),
      client.download(5005, `${dir}/b`),
      client.state(5004),
    ]);
    assertEquals(s.maxInFlight(), 1);
    assertEquals(await Deno.readTextFile(`${dir}/b`), "osc 5005");
    // 503: the first wait; 429 with Retry-After: 3 s.
    assertEquals(sleeps, [5_000, 3_000]);
    // A 4xx other than 429 is final.
    const e = await assertRejects(
      () => client.download(5006, `${dir}/c`),
      ReplicationError,
    );
    assertEquals(e.status, 403);
    await assertRejects(() => client.state(6000), ReplicationError);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("a server that keeps failing gives up after the tries", async () => {
  const s = server(5010, { "state.txt": [500, 500, 500] });
  const client = new ReplicationClient({
    base: "https://repl.test/day",
    fetchFn: s.fetchFn,
    sleep: () => Promise.resolve(),
    tries: 3,
  });
  const e = await assertRejects(() => client.latest(), ReplicationError);
  assertEquals(e.status, 500);
});
