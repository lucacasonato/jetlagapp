import { assert, assertEquals, assertNotEquals } from "@std/assert";
import { S3ObjectStorage } from "../../../server/src/drivers/s3.ts";
import { FakeS3Server } from "../../../server/src/drivers/s3-testing.ts";
import {
  allDerivedKeys,
  originalKey,
  thumbKey,
} from "../../../server/src/media/keys.ts";
import type {
  ParsedProcessRequest,
  ProcessRequest,
  ProcessResult,
} from "../../../server/src/media/protocol.ts";
import { FakeClock } from "@jetlag/time";
import { createHash } from "node:crypto";
import { createHandler } from "./http.ts";
import { type JobDeps, runJob } from "./job.ts";
import { addJpegMetadata, makePng } from "./fixtures.ts";
import { ffmpegMake, tools, toolTest, withTempDir } from "./testing.ts";
import { Logger } from "../../../server/src/log.ts";

const sha256 = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");

const ID = "med_00000000-0000-4000-8000-000000000001";

interface Harness {
  s3: FakeS3Server;
  deps: JobDeps;
  /** Puts a file where a client upload would be. */
  upload(bytes: Uint8Array): ProcessRequest["sha256"];
  request(
    bytes: Uint8Array,
    kind: ProcessRequest["kind"],
    mime: string,
  ): ParsedProcessRequest;
}

function harness(dir: string): Harness & Disposable {
  const clock = new FakeClock(Temporal.Instant.from("2026-12-23T10:00:00Z"));
  const s3 = FakeS3Server.start(clock);
  const storage = new S3ObjectStorage(s3.config, clock);
  const deps: JobDeps = { storage, tools, workDir: `${dir}/work` };
  return {
    s3,
    deps,
    upload(bytes) {
      s3.put(originalKey(ID), bytes);
      return sha256(bytes);
    },
    request: (bytes, kind, mime) => ({
      mediaId: ID,
      kind,
      mime,
      bytes: bytes.byteLength,
      sha256: sha256(bytes),
      step: "full",
      thumbSha256: null,
    }),
    [Symbol.dispose]() {
      storage.close();
      void s3.close();
    },
  };
}

async function jpegWithGps(dir: string): Promise<Uint8Array> {
  const png = `${dir}/base.png`;
  await Deno.writeFile(png, makePng(800, 600));
  await ffmpegMake(`${dir}/base.jpg`, ["-i", png, "-q:v", "3"]);
  return addJpegMetadata(await Deno.readFile(`${dir}/base.jpg`));
}

toolTest(
  "job: a photo is processed, stored and its upload deleted",
  async () => {
    await withTempDir(async (dir) => {
      using h = harness(dir);
      const bytes = await jpegWithGps(dir);
      h.upload(bytes);
      h.s3.put(thumbKey(ID), new Uint8Array([1, 2, 3]));

      const result = await runJob(
        h.request(bytes, "image", "image/jpeg"),
        h.deps,
      );
      assert(result.outcome === "ready");
      assertEquals(result.mime, "image/jpeg");
      assertEquals([result.width, result.height], [800, 600]);
      assertEquals(result.duration, null);
      assertEquals(result.derived.main, `media/${ID}/2048.jpg`);
      assertEquals(result.derived.thumb, `media/${ID}/320.jpg`);
      for (const key of Object.values(result.derived)) {
        assert(h.s3.objects.has(key), `${key} is in the bucket`);
      }
      // The upload and the client's preview are gone.
      assert(!h.s3.objects.has(originalKey(ID)));
      assert(!h.s3.objects.has(thumbKey(ID)));
      // The bytes in the bucket carry nothing of the original's metadata.
      const stored = h.s3.objects.get(result.derived.main!)!.bytes;
      assertEquals(stored.byteLength, result.bytes);
      assert(!new TextDecoder("latin1").decode(stored).includes("Exif"));
      assertNotEquals(sha256(stored), sha256(bytes));

      // A retry after the answer got lost returns the same answer.
      const again = await runJob(
        h.request(bytes, "image", "image/jpeg"),
        h.deps,
      );
      assertEquals(again, result);
    });
  },
);

toolTest("job: a file that is not the committed one is refused", async () => {
  await withTempDir(async (dir) => {
    using h = harness(dir);
    const bytes = await jpegWithGps(dir);
    const request = h.request(bytes, "image", "image/jpeg");

    // Another file of the same size replaced the upload after `complete`.
    const swapped = bytes.slice();
    swapped[swapped.length - 10] ^= 0xff;
    h.upload(swapped);
    assertEquals(await runJob(request, h.deps), {
      outcome: "rejected",
      reason: "hash_mismatch",
    });
    assert(!h.s3.objects.has(originalKey(ID)), "the refused upload is deleted");

    // A longer file.
    h.upload(new Uint8Array([...bytes, 0]));
    assertEquals(await runJob(request, h.deps), {
      outcome: "rejected",
      reason: "size_mismatch",
    });

    // A shorter one.
    h.upload(bytes.subarray(0, bytes.length - 1));
    assertEquals(await runJob(request, h.deps), {
      outcome: "rejected",
      reason: "size_mismatch",
    });

    // No upload at all, and no stored answer.
    assertEquals(await runJob(request, h.deps), {
      outcome: "rejected",
      reason: "missing",
    });
  });
});

toolTest("job: the real type decides, not the declared one", async () => {
  await withTempDir(async (dir) => {
    using h = harness(dir);
    const png = makePng(64, 64);
    h.upload(png);
    // A PNG sent as a voice message, and as a video.
    for (const kind of ["audio", "video"] as const) {
      h.upload(png);
      assertEquals(await runJob(h.request(png, kind, "audio/mp4"), h.deps), {
        outcome: "rejected",
        reason: "type_mismatch",
      });
    }
    // Text sent as a photo.
    const text = new TextEncoder().encode("<html>not an image</html>");
    h.upload(text);
    assertEquals(await runJob(h.request(text, "image", "image/jpeg"), h.deps), {
      outcome: "rejected",
      reason: "type_mismatch",
    });
  });
});

toolTest("job: a voice message gets a waveform next to it", async () => {
  await withTempDir(async (dir) => {
    using h = harness(dir);
    const path = `${dir}/in.webm`;
    await ffmpegMake(path, [
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=500:duration=2",
      "-c:a",
      "libopus",
    ]);
    const bytes = await Deno.readFile(path);
    h.upload(bytes);
    const result = await runJob(
      h.request(bytes, "audio", "audio/webm"),
      h.deps,
    );
    assert(result.outcome === "ready");
    assertEquals(result.mime, "audio/mp4");
    assertEquals(result.derived, {
      main: `media/${ID}/voice.m4a`,
      waveform: `media/${ID}/waveform.json`,
    });
    assert(result.duration!.startsWith("PT"));
    const waveform = JSON.parse(
      new TextDecoder().decode(
        h.s3.objects.get(result.derived.waveform!)!.bytes,
      ),
    );
    assertEquals(waveform.peaks.length, 100);
    // The derived keys are the names a purge deletes.
    for (const key of Object.values(result.derived)) {
      assert(allDerivedKeys(ID).includes(key));
    }
  });
});

toolTest(
  "job: the work runs in a child process, not on the event loop",
  async () => {
    await withTempDir(async (dir) => {
      using h = harness(dir);
      const png = `${dir}/big.png`;
      await Deno.writeFile(png, makePng(4000, 3000));
      const bytes = await Deno.readFile(png);
      h.upload(bytes);
      // A timer that fires every 10 ms. If the event loop were blocked for a
      // second, the longest gap would show it.
      let longest = 0;
      let last = performance.now();
      const timer = setInterval(() => {
        const now = performance.now();
        longest = Math.max(longest, now - last);
        last = now;
      }, 10);
      const result = await runJob(
        h.request(bytes, "image", "image/png"),
        h.deps,
      );
      clearInterval(timer);
      assertEquals(result.outcome, "ready");
      assert(longest < 500, `the event loop was blocked for ${longest} ms`);
    });
  },
);

Deno.test("http: the worker takes authorised requests, one job at a time", async () => {
  const logger = new Logger({
    clock: new FakeClock(Temporal.Instant.from("2026-12-23T10:00:00Z")),
    sink: () => {},
  });
  const release: (() => void)[] = [];
  const handler = createHandler({
    deps: { workDir: "/nonexistent" } as JobDeps,
    token: "0123456789abcdef",
    logger,
    concurrency: 1,
    run: (_request, _deps) =>
      new Promise<ProcessResult>((resolve) =>
        release.push(() =>
          resolve({ outcome: "rejected", reason: "unreadable" })
        )
      ),
  });
  const body = JSON.stringify({
    mediaId: ID,
    kind: "image",
    mime: "image/jpeg",
    bytes: 10,
    sha256: "a".repeat(64),
  });
  const post = (headers: Record<string, string>, text = body) =>
    handler.handle(
      new Request("http://worker/v1/process", {
        method: "POST",
        headers,
        body: text,
      }),
    );
  const auth = { authorization: "Bearer 0123456789abcdef" };

  assertEquals((await post({})).status, 401);
  assertEquals((await post({ authorization: "Bearer nope" })).status, 401);
  assertEquals((await post(auth, "{}")).status, 400);
  const health = await handler.handle(new Request("http://worker/healthz"));
  assertEquals(health.status, 200);
  await health.body?.cancel();

  const first = post(auth);
  await new Promise((r) => setTimeout(r, 10));
  // A second file while the first is running: not now.
  const busy = await post(auth);
  assertEquals(busy.status, 503);
  await busy.body?.cancel();

  release[0]!();
  const done = await first;
  assertEquals(done.status, 200);
  assertEquals(await done.json(), {
    outcome: "rejected",
    reason: "unreadable",
  });

  // Draining refuses new work.
  await handler.drain();
  const refused = await post(auth);
  assertEquals(refused.status, 503);
  await refused.body?.cancel();
  const ready = await handler.handle(new Request("http://worker/readyz"));
  assertEquals(ready.status, 503);
  await ready.body?.cancel();
});

Deno.test("http: a failing job answers 500 and logs no details", async () => {
  const lines: string[] = [];
  const logger = new Logger({
    clock: new FakeClock(Temporal.Instant.from("2026-12-23T10:00:00Z")),
    sink: (line) => lines.push(line),
  });
  const handler = createHandler({
    deps: { workDir: "/nonexistent" } as JobDeps,
    token: "0123456789abcdef",
    logger,
    concurrency: 1,
    run: () =>
      Promise.reject(new Error("bucket says https://secret.example/x")),
  });
  const response = await handler.handle(
    new Request("http://worker/v1/process", {
      method: "POST",
      headers: { authorization: "Bearer 0123456789abcdef" },
      body: JSON.stringify({
        mediaId: ID,
        kind: "video",
        mime: "video/mp4",
        bytes: 10,
        sha256: "a".repeat(64),
      }),
    }),
  );
  assertEquals(response.status, 500);
  await response.body?.cancel();
  assertEquals(lines.length, 1);
  assert(!lines[0]!.includes("secret.example"));
  assertEquals(JSON.parse(lines[0]!).event, "media.worker.job_failed");
});
