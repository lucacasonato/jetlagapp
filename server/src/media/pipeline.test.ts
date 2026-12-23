// The whole path of a file: the client commits and uploads, `complete` queues
// the job, the processor hands it to the media worker, and the api records
// what comes back. The worker is the real one (real ffmpeg and libvips), in
// this process behind a `fetch`. Retention deletion runs at the end.
import {
  assert,
  assertEquals,
  assertNotEquals,
  assertRejects,
} from "@std/assert";
import { createHandler } from "../../../workers/media/src/http.ts";
import { runStep } from "../../../workers/media/src/job.ts";
import {
  addJpegMetadata,
  containsText,
  makePng,
  SECRETS,
} from "../../../workers/media/src/fixtures.ts";
import {
  ffmpegMake,
  tools,
  toolTest,
  withTempDir,
} from "../../../workers/media/src/testing.ts";
import { Logger } from "../log.ts";
import { JobQueue } from "./jobs.ts";
import { allDerivedKeys, originalKey, thumbKey } from "./keys.ts";
import { MediaProcessor } from "./processor.ts";
import { MediaRetention } from "./retention.ts";
import { MediaStore } from "./store.ts";
import {
  as,
  createFixture,
  type Fixture,
  GAME,
  HIDER,
  type Json,
  OTHER,
  SEEKER,
  sha256Hex,
} from "./testing.ts";
import { MediaWorkerClient, WorkerError } from "./worker-client.ts";

const TOKEN = "0123456789abcdef";

interface Rig {
  f: Fixture;
  processor: MediaProcessor;
  retention: MediaRetention;
  store: MediaStore;
  queue: JobQueue;
  /** Log lines of the api side. */
  log: string[];
  /** What the worker was asked, in order. */
  asked: string[];
  /** While `blockFull` is set the worker answers the full step with 503. */
  gate: { blockFull: boolean };
}

function rig(
  work: string,
  options: { fetchFn?: typeof fetch } = {},
): Rig {
  // Who sees a file is the feed's rule (it follows the event that names the
  // file, see `server/src/feed`). Here the intent that committed it stands in.
  const f = createFixture({ name: "fake S3", fake: true }, {
    audience: {
      canSee: (_user, file) => Promise.resolve(file.committedAt !== null),
    },
  });
  const store = new MediaStore(f.db.main);
  const queue = new JobQueue(f.db.main);
  const log: string[] = [];
  const logger = new Logger({ clock: f.clock, sink: (l) => log.push(l) });
  const asked: string[] = [];
  const handler = createHandler({
    deps: { storage: f.storage, tools, workDir: work },
    token: TOKEN,
    logger: new Logger({ clock: f.clock, sink: () => {} }),
    concurrency: 2,
    run: (request, deps) => {
      asked.push(request.mediaId);
      return runStep(request, deps);
    },
  });
  const gate = { blockFull: false };
  const worker = new MediaWorkerClient({
    url: "http://media-worker.internal:8080",
    token: TOKEN,
    fetchFn: options.fetchFn ??
      ((input, init) =>
        gate.blockFull && JSON.parse(String(init?.body)).step !== "preview"
          ? Promise.resolve(new Response("{}", { status: 503 }))
          : handler.handle(new Request(input, init))),
  });
  const processor = new MediaProcessor({
    store,
    queue,
    worker,
    storage: f.storage,
    clock: f.clock,
    logger,
    retryDelay: Temporal.Duration.from({ seconds: 10 }),
  });
  const retention = new MediaRetention({
    store,
    storage: f.storage,
    clock: f.clock,
    logger,
  });
  return { f, processor, retention, store, queue, log, asked, gate };
}

/** Commits, uploads and completes a file through the API. */
async function upload(
  { f }: Rig,
  file: Uint8Array,
  mime: string,
  extra: { purpose?: string; thumb?: Uint8Array } = {},
): Promise<string> {
  const created = await f.call("POST", "/v1/media", {
    as: as(HIDER),
    body: {
      purpose: extra.purpose ?? "evidence",
      gameId: GAME,
      mime,
      bytes: file.byteLength,
      sha256: sha256Hex(file),
      ...(extra.thumb === undefined
        ? {}
        : { thumbSha256: sha256Hex(extra.thumb) }),
    },
  });
  assertEquals(created.status, 200, JSON.stringify(created.body));
  const put = async (
    target: { url: string; headers: Record<string, string> },
    body: Uint8Array,
  ) => {
    const res = await f.s3Fetch(target.url, {
      method: "PUT",
      headers: target.headers,
      body: body as BodyInit,
    });
    await res.body?.cancel();
    assertEquals(res.status, 200);
  };
  if (extra.thumb !== undefined) await put(created.body.thumb, extra.thumb);
  await put(created.body.upload, file);
  const done = await f.call(
    "POST",
    `/v1/media/${created.body.mediaId}/complete`,
    {
      as: as(HIDER),
      body: { parts: [] },
    },
  );
  assertEquals(done.body.status, "uploaded", JSON.stringify(done.body));
  return created.body.mediaId;
}

const view = async (f: Fixture, id: string, user = HIDER): Promise<Json> =>
  (await f.call("GET", `/v1/media/${id}`, { as: as(user) })).body;

const fetchBytes = async (f: Fixture, url: string) =>
  new Uint8Array(await (await f.s3Fetch(url)).arrayBuffer());

async function gpsJpeg(dir: string): Promise<Uint8Array> {
  await Deno.writeFile(`${dir}/base.png`, makePng(800, 600));
  await ffmpegMake(`${dir}/base.jpg`, ["-i", `${dir}/base.png`, "-q:v", "3"]);
  return addJpegMetadata(await Deno.readFile(`${dir}/base.jpg`), {
    orientation: 6,
  });
}

toolTest(
  "pipeline: a photo with GPS comes out clean and is served",
  async () => {
    await withTempDir(async (dir) => {
      const r = rig(`${dir}/work`);
      try {
        const { f } = r;
        const photo = await gpsJpeg(dir);
        const thumb = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
        const id = await upload(r, photo, "image/jpeg", { thumb });
        assert(containsText(photo, "FixtureCam"));

        assertEquals(await r.processor.runOnce(), true);
        assertEquals(await r.processor.runOnce(), false, "the job is done");
        assertEquals(r.asked, [id, id], "preview, then full");
        assertEquals(
          f.db.main.prepare("SELECT COUNT(*) AS n FROM jobs").get(),
          {
            n: 0,
          },
        );

        const record = r.store.get(id)!;
        assertEquals(record.status, "ready");
        assertEquals(record.mime, "image/jpeg");
        // Declared hash stays what the client committed to.
        assertEquals(record.declaredSha256, sha256Hex(photo));
        assertEquals([record.width, record.height], [600, 800]);
        assertEquals(record.duration, null);
        assertEquals(Object.keys(record.derivedKeys!).sort(), [
          "avif1024",
          "avif2048",
          "avif320",
          "jpeg1024",
          "main",
          "thumb",
        ]);

        // The raw upload and the client's own preview are gone.
        assertEquals(await f.storage.head(originalKey(id)), null);
        assertEquals(await f.storage.head(thumbKey(id)), null);

        // The owner and a seeker, once the hider's intent committed the file.
        r.store.markCommitted(id, f.clock.now());
        for (const user of [HIDER, SEEKER]) {
          const shown = await view(f, id, user);
          assertEquals(shown.status, "ready");
          assertEquals(shown.mime, "image/jpeg");
          const main = await fetchBytes(f, shown.download.url);
          assertEquals(main.byteLength, record.bytes);
          for (const secret of SECRETS) {
            assert(
              !containsText(main, secret),
              `served file holds "${secret}"`,
            );
          }
          assert(!containsText(main, "Exif"), "served file has an Exif block");
          assertNotEquals(sha256Hex(main), sha256Hex(photo));
          const preview = await fetchBytes(f, shown.thumb.url);
          assert(preview.byteLength > 100, "the processed preview is served");
          assert(!containsText(preview, "Exif"));
        }
        assertEquals(
          (await f.call("GET", `/v1/media/${id}`, { as: as(OTHER) })).status,
          404,
        );

        const lines = r.log.map((l) => JSON.parse(l));
        assertEquals(lines.map((l) => [l.event, l.outcome]), [
          ["media.processed", "ready"],
        ]);
        assert(!r.log.join("\n").includes("52.5"), "no coordinates in logs");
      } finally {
        await r.f.close();
      }
    });
  },
);

toolTest(
  "pipeline: a client thumb with GPS is never served to another member",
  async () => {
    await withTempDir(async (dir) => {
      const r = rig(`${dir}/work`);
      try {
        const { f } = r;
        const photo = await gpsJpeg(dir);
        await ffmpegMake(`${dir}/small.jpg`, [
          "-i",
          `${dir}/base.png`,
          "-vf",
          "scale=160:120",
          "-q:v",
          "3",
        ]);
        const thumb = addJpegMetadata(await Deno.readFile(`${dir}/small.jpg`));
        assert(containsText(thumb, "FixtureCam"), "the thumb carries metadata");
        const id = await upload(r, photo, "image/jpeg", { thumb });
        r.store.markCommitted(id, f.clock.now());

        /** Everything a seeker is served for this file must be free of GPS. */
        const seekerSees = async () => {
          const shown = await view(f, id, SEEKER);
          const served: Uint8Array[] = [];
          for (const part of [shown.thumb, shown.download]) {
            if (part === null) continue;
            const bytes = await fetchBytes(f, part.url);
            served.push(bytes);
            for (const secret of SECRETS) {
              assert(!containsText(bytes, secret), `seeker got "${secret}"`);
            }
            assert(!containsText(bytes, "Exif"), "seeker got an Exif block");
            assertNotEquals(sha256Hex(bytes), sha256Hex(thumb));
            assertNotEquals(sha256Hex(bytes), sha256Hex(photo));
          }
          return { shown, served };
        };

        // Before any processing: nothing, and the state is "processing".
        let { shown } = await seekerSees();
        assertEquals(shown.status, "processing");
        assertEquals([shown.thumb, shown.download], [null, null]);
        // The uploader still sees their own thumb and file.
        const own = await view(f, id, HIDER);
        assertEquals(own.status, "uploaded");
        assert(own.thumb !== null && own.download !== null);

        // The preview step is done, the full step is not: a clean preview.
        r.gate.blockFull = true;
        assertEquals(await r.processor.runOnce(), true);
        assertEquals(r.store.get(id)!.status, "processing");
        ({ shown } = await seekerSees());
        assertEquals(shown.status, "processing");
        assertEquals(shown.download, null);
        assert(shown.thumb !== null, "the preview is shown");
        assert(shown.thumb.url.includes("preview.jpg"));
        assert(await f.storage.head(thumbKey(id)) !== null, "thumb kept");

        // After the full step: worker-made files only.
        r.gate.blockFull = false;
        f.fakeClock!.advance(Temporal.Duration.from({ seconds: 6 }));
        assertEquals(await r.processor.runOnce(), true);
        assertEquals(r.store.get(id)!.status, "ready");
        const after = await seekerSees();
        assertEquals(after.shown.status, "ready");
        assertEquals(after.served.length, 2);
        assert(after.shown.thumb.url.includes("320.jpg"));
        assertEquals(await f.storage.head(thumbKey(id)), null);

        // Someone outside the game sees nothing at all.
        assertEquals(
          (await f.call("GET", `/v1/media/${id}`, { as: as(OTHER) })).status,
          404,
        );
      } finally {
        await r.f.close();
      }
    });
  },
);

toolTest("pipeline: a voice message becomes AAC with a waveform", async () => {
  await withTempDir(async (dir) => {
    const r = rig(`${dir}/work`);
    try {
      await ffmpegMake(`${dir}/v.webm`, [
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:duration=2",
        "-metadata",
        "title=secret title",
        "-c:a",
        "libopus",
      ]);
      const raw = await Deno.readFile(`${dir}/v.webm`);
      const id = await upload(r, raw, "audio/webm", { purpose: "chat" });
      assertEquals(await r.processor.runOnce(), true);

      const record = r.store.get(id)!;
      assertEquals(record.status, "ready");
      assertEquals(record.mime, "audio/mp4");
      assertEquals(record.width, null);
      const seconds = record.duration!.total("seconds");
      assert(seconds > 1.9 && seconds < 2.2, `duration ${seconds}`);
      assertEquals(Object.keys(record.derivedKeys!).sort(), [
        "main",
        "waveform",
      ]);
      const waveform = JSON.parse(
        new TextDecoder().decode(
          await fetchBytes(
            r.f,
            (await r.f.storage.presignGet(record.derivedKeys!.waveform!, {
              expires: Temporal.Duration.from({ minutes: 1 }),
            })).url,
          ),
        ),
      );
      assertEquals(waveform.peaks.length, 100);
      const shown = await view(r.f, id);
      const m4a = await fetchBytes(r.f, shown.download.url);
      assert(!containsText(m4a, "secret title"));
      assertEquals(shown.thumb, null, "a voice message has no preview");
    } finally {
      await r.f.close();
    }
  });
});

toolTest(
  "pipeline: files that can't be processed are refused for good",
  async () => {
    await withTempDir(async (dir) => {
      const r = rig(`${dir}/work`);
      try {
        // The bytes are hashed right, but they are text, not a photo.
        const text = new TextEncoder().encode(
          "this is not a photo ".repeat(50),
        );
        const id = await upload(r, text, "image/jpeg");
        await r.processor.runOnce();
        assertEquals(r.store.get(id)!.status, "rejected");
        assertEquals(await r.f.storage.head(originalKey(id)), null);
        assertEquals(
          (await view(r.f, id)).download,
          null,
          "nothing is served for a refused file",
        );
        const line = JSON.parse(r.log.at(-1)!);
        assertEquals([line.event, line.outcome, line.reason], [
          "media.processed",
          "rejected",
          "type_mismatch",
        ]);
        // The job is gone: it isn't tried again.
        assertEquals(await r.processor.runOnce(), false);
      } finally {
        await r.f.close();
      }
    });
  },
);

toolTest(
  "pipeline: an upload swapped after `complete` is caught by the worker",
  async () => {
    await withTempDir(async (dir) => {
      const r = rig(`${dir}/work`);
      try {
        const photo = await gpsJpeg(dir);
        const id = await upload(r, photo, "image/jpeg");
        // The presigned URL of the client is still valid after `complete`.
        const other = await gpsJpeg(dir);
        other[other.length - 20] ^= 0x55;
        r.f.fakeS3!.put(originalKey(id), other);
        await r.processor.runOnce();
        assertEquals(r.store.get(id)!.status, "rejected");
        assertEquals(JSON.parse(r.log.at(-1)!).reason, "hash_mismatch");
      } finally {
        await r.f.close();
      }
    });
  },
);

Deno.test("processor: a worker that is down is retried with backoff, then the file is refused", async () => {
  const dir = await Deno.makeTempDir();
  try {
    let calls = 0;
    const r = rig(dir, {
      fetchFn: () => {
        calls++;
        return Promise.reject(new Error("connection refused"));
      },
    });
    try {
      const file = new Uint8Array(1000).fill(7);
      const id = await upload(r, file, "image/jpeg");

      for (let attempt = 1; attempt <= 5; attempt++) {
        assertEquals(await r.processor.runOnce(), true, `attempt ${attempt}`);
        assertEquals(calls, attempt);
        if (attempt < 5) {
          // Not due yet: the delay is 10 s, 20 s, 40 s, 80 s.
          assertEquals(await r.processor.runOnce(), false);
          assertEquals(r.store.get(id)!.status, "processing");
          r.f.fakeClock!.advance(
            Temporal.Duration.from({ seconds: 10 * 2 ** (attempt - 1) }),
          );
        }
      }
      assertEquals(r.store.get(id)!.status, "rejected");
      assertEquals(await r.f.storage.head(originalKey(id)), null);
      assertEquals(await r.processor.runOnce(), false);
      const failures = r.log.map((l) => JSON.parse(l)).filter((l) =>
        l.event === "media.process_failed"
      );
      assertEquals(failures.map((l) => [l.attempt, l.willRetry]), [
        [1, true],
        [2, true],
        [3, true],
        [4, true],
        [5, false],
      ]);
    } finally {
      await r.f.close();
    }
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("processor: a busy worker is asked again without using up a try", async () => {
  const dir = await Deno.makeTempDir();
  try {
    let busy = true;
    const r = rig(dir, {
      fetchFn: () =>
        Promise.resolve(
          busy
            ? new Response("{}", { status: 503 })
            : Response.json({ outcome: "rejected", reason: "unreadable" }),
        ),
    });
    try {
      const id = await upload(r, new Uint8Array(500).fill(1), "image/jpeg");
      for (let i = 0; i < 8; i++) {
        assertEquals(await r.processor.runOnce(), true);
        r.f.fakeClock!.advance(Temporal.Duration.from({ seconds: 6 }));
      }
      assertEquals(r.store.get(id)!.status, "processing");
      assertEquals(
        r.f.db.main.prepare("SELECT attempts FROM jobs").get(),
        { attempts: 0 },
      );
      busy = false;
      await r.processor.runOnce();
      assertEquals(r.store.get(id)!.status, "rejected");
    } finally {
      await r.f.close();
    }
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("processor: a job whose file was deleted meanwhile is dropped", async () => {
  const dir = await Deno.makeTempDir();
  try {
    const r = rig(dir);
    try {
      const id = await upload(r, new Uint8Array(500).fill(1), "image/jpeg");
      r.store.markDeleted(id);
      assertEquals(await r.processor.runOnce(), true);
      assertEquals(r.asked, []);
      assertEquals(await r.processor.runOnce(), false);
    } finally {
      await r.f.close();
    }
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("processor: the lease of a crashed run runs out and the job is taken again", async () => {
  const dir = await Deno.makeTempDir();
  try {
    const r = rig(dir);
    try {
      await upload(r, new Uint8Array(500).fill(1), "image/jpeg");
      const first = r.queue.claim(
        ["media.process"],
        r.f.clock.now(),
        Temporal.Duration.from({ minutes: 15 }),
      );
      assert(first !== undefined);
      // Leased: nobody else gets it.
      assertEquals(await r.processor.runOnce(), false);
      r.f.fakeClock!.advance(Temporal.Duration.from({ minutes: 16 }));
      assertEquals(await r.processor.runOnce(), true);
    } finally {
      await r.f.close();
    }
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("retention: files past `delete_after` are deleted, originals and derivatives, once", async () => {
  const dir = await Deno.makeTempDir();
  try {
    const r = rig(dir);
    try {
      const { f } = r;
      const ids = [] as string[];
      for (const n of [1, 2, 3]) {
        const file = new Uint8Array(500).fill(n);
        ids.push(
          await upload(r, file, "image/jpeg", {
            thumb: new Uint8Array([n]),
          }),
        );
      }
      // The first is processed. The others are still raw uploads.
      const [ready, raw, later] = ids as [string, string, string];
      r.store.markReady(ready, {
        mime: "image/jpeg",
        bytes: 10,
        width: 1,
        height: 1,
        duration: null,
        derivedKeys: { main: `media/${ready}/2048.jpg` },
      });
      for (const key of allDerivedKeys(ready)) {
        f.fakeS3!.put(key, new Uint8Array([1]));
      }
      await f.storage.delete(originalKey(ready));
      // A file the worker wrote that the row doesn't list is deleted, too.
      f.fakeS3!.put(`media/${raw}/waveform.json`, new Uint8Array([1]));

      const deadline = f.clock.now().add({ hours: 720 });
      r.store.setDeleteAfter(ready, deadline);
      r.store.setDeleteAfter(raw, deadline);
      r.store.setDeleteAfter(later, deadline.add({ hours: 1 }));

      // Nothing happens before the deadline.
      assertEquals(await r.retention.purgeDue(), 0);
      assertEquals(r.store.get(ready)!.status, "ready");

      f.fakeClock!.advance(Temporal.Duration.from({ hours: 720 }));
      assertEquals(await r.retention.purgeDue(), 2);
      for (const id of [ready, raw]) {
        assertEquals(r.store.get(id)!.status, "deleted");
        assertEquals(r.store.get(id)!.derivedKeys, null);
        for (
          const key of [originalKey(id), thumbKey(id), ...allDerivedKeys(id)]
        ) {
          assertEquals(await f.storage.head(key), null, key);
        }
        // Gone for everybody, the owner included.
        assertEquals(
          (await f.call("GET", `/v1/media/${id}`, { as: as(HIDER) })).status,
          404,
        );
      }
      // The third file is not due yet and keeps its files.
      assert(await f.storage.head(originalKey(later)) !== null);
      assertEquals(r.store.get(later)!.status, "uploaded");

      // Running it again changes nothing, and does not touch the bucket.
      const before = f.fakeS3!.requests.length;
      assertEquals(await r.retention.purgeDue(), 0);
      assertEquals(await r.retention.purge(ready), false);
      assertEquals(f.fakeS3!.requests.length, before);

      // A purge that failed half way is finished by the next one.
      f.fakeClock!.advance(Temporal.Duration.from({ hours: 1 }));
      const real = f.storage.delete.bind(f.storage);
      let failing = true;
      f.storage.delete = (key) =>
        failing ? Promise.reject(new Error("bucket down")) : real(key);
      assertEquals(await r.retention.purgeDue(), 0);
      assertEquals(r.store.get(later)!.status, "uploaded");
      failing = false;
      assertEquals(await r.retention.purgeDue(), 1);
      assertEquals(r.store.get(later)!.status, "deleted");
      assertEquals(await f.storage.head(originalKey(later)), null);
      assert(r.log.some((l) => l.includes("media.purge_failed")));
      assert(!r.log.some((l) => l.includes("bucket down")));
    } finally {
      await r.f.close();
    }
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("retention: a game's media get one deadline", async () => {
  const dir = await Deno.makeTempDir();
  try {
    const r = rig(dir);
    try {
      const a = await upload(r, new Uint8Array(100).fill(1), "image/jpeg");
      const b = await upload(r, new Uint8Array(100).fill(2), "image/jpeg");
      const at = r.f.clock.now().add({ hours: 720 });
      r.store.setDeleteAfterForGame(GAME, at);
      assertEquals(r.store.get(a)!.deleteAfter?.equals(at), true);
      assertEquals(r.store.get(b)!.deleteAfter?.equals(at), true);
    } finally {
      await r.f.close();
    }
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("worker client: failures carry a status and no URL", async () => {
  const client = new MediaWorkerClient({
    url: "http://secret-host.internal:8080",
    token: TOKEN,
    fetchFn: () =>
      Promise.reject(new Error("boom http://secret-host.internal")),
  });
  const error = await assertRejects(
    () =>
      client.process({
        mediaId: "med_00000000-0000-4000-8000-000000000001",
        kind: "image",
        mime: "image/jpeg",
        bytes: 1,
        sha256: "a".repeat(64),
      }),
    WorkerError,
  );
  assertEquals(error.status, 0);
  assert(!error.message.includes("secret-host"));
});
