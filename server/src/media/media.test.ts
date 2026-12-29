import { assert, assertEquals, assertNotEquals } from "@std/assert";
import { verifiedUser } from "../api/testing.ts";
import {
  as,
  bytesOf,
  createFixture,
  type Fixture,
  GAME,
  HIDER,
  type Json,
  MiB,
  OTHER,
  s3Targets,
  SEEKER,
  sha256Hex,
} from "./testing.ts";

/** Runs one test per S3 target, each with a fresh fixture. */
function test(
  name: string,
  run: (f: Fixture, target: { fake: boolean }) => Promise<void>,
  options: Parameters<typeof createFixture>[1] = {},
): void {
  for (const target of s3Targets()) {
    Deno.test(`media: ${name} (${target.name})`, async () => {
      const f = createFixture(target, options);
      try {
        await run(f, target);
      } finally {
        await f.close();
      }
    });
  }
}

const IMAGE = "image/jpeg";

function createBody(
  file: Uint8Array,
  extra: Record<string, unknown> = {},
  thumb?: Uint8Array,
) {
  return {
    purpose: "evidence",
    gameId: GAME,
    mime: IMAGE,
    bytes: file.byteLength,
    sha256: sha256Hex(file),
    ...(thumb === undefined ? {} : { thumbSha256: sha256Hex(thumb) }),
    ...extra,
  };
}

async function create(
  f: Fixture,
  file: Uint8Array,
  extra: Record<string, unknown> = {},
  thumb?: Uint8Array,
  user = HIDER,
) {
  const res = await f.call("POST", "/v1/media", {
    as: as(user),
    body: createBody(file, extra, thumb),
  });
  assertEquals(res.status, 200, JSON.stringify(res.body));
  return res.body;
}

async function put(
  f: Fixture,
  request: { url: string; headers?: Record<string, string> },
  body: Uint8Array,
): Promise<Response> {
  return await f.s3Fetch(request.url, {
    method: "PUT",
    headers: request.headers ?? {},
    body: body as BodyInit,
  });
}

/** PUTs a part and returns its ETag. */
async function putPart(
  f: Fixture,
  url: string,
  body: Uint8Array,
): Promise<string> {
  const res = await put(f, { url }, body);
  await res.body?.cancel();
  assertEquals(res.status, 200);
  return res.headers.get("etag")!.replaceAll('"', "");
}

const complete = (
  f: Fixture,
  id: string,
  parts: unknown[] = [],
  user = HIDER,
) =>
  f.call("POST", `/v1/media/${id}/complete`, { as: as(user), body: { parts } });

const problemCode = (res: { body: Json }): string => res.body.code;

function jobs(f: Fixture): { kind: string; payload: string }[] {
  return f.db.main.prepare("SELECT kind, payload FROM jobs").all() as {
    kind: string;
    payload: string;
  }[];
}

function statusOf(f: Fixture, id: string): string {
  return (f.db.main.prepare("SELECT status FROM media_objects WHERE id = ?")
    .get(id) as { status: string }).status;
}

test("single upload: commit, upload thumb and file, complete, download", async (f) => {
  const file = bytesOf(300_000, 1);
  const thumb = bytesOf(9_000, 2);
  const made = await create(f, file, {}, thumb);
  assertEquals(made.status, "pending");
  assertEquals(made.upload.kind, "single");
  assert(made.mediaId.startsWith("med_"));

  // The checksum header is part of the signature.
  assertEquals(
    Object.keys(made.upload.headers),
    ["x-amz-checksum-sha256"],
  );
  assert(made.thumb !== null);
  assertEquals((await put(f, made.thumb, thumb)).status, 200);
  assertEquals((await put(f, made.upload, file)).status, 200);

  const done = await complete(f, made.mediaId);
  assertEquals(done.status, 200, JSON.stringify(done.body));
  assertEquals(done.body, { mediaId: made.mediaId, status: "uploaded" });
  assertEquals(jobs(f).length, 1);
  assertEquals(jobs(f)[0]!.kind, "media.process");
  assertEquals(JSON.parse(jobs(f)[0]!.payload), { mediaId: made.mediaId });

  // A retry with a new idempotency key is harmless and queues nothing more.
  const again = await complete(f, made.mediaId);
  assertEquals(again.body.status, "uploaded");
  assertEquals(jobs(f).length, 1);

  const view = await f.call("GET", `/v1/media/${made.mediaId}`, {
    as: as(HIDER),
  });
  assertEquals(view.status, 200);
  assertEquals(view.body.status, "uploaded");
  assertEquals(view.body.mime, IMAGE);
  assertEquals(view.body.bytes, file.byteLength);
  assert(view.body.thumb && view.body.download);
  const thumbBytes = new Uint8Array(
    await (await f.s3Fetch(view.body.thumb.url)).arrayBuffer(),
  );
  assertEquals(sha256Hex(thumbBytes), sha256Hex(thumb));
  const fileBytes = new Uint8Array(
    await (await f.s3Fetch(view.body.download.url)).arrayBuffer(),
  );
  assertEquals(sha256Hex(fileBytes), sha256Hex(file));
});

test("the bucket refuses a PUT whose body doesn't match the committed hash", async (f) => {
  const file = bytesOf(50_000, 3);
  const made = await create(f, file);
  const res = await put(f, made.upload, bytesOf(50_000, 4));
  assertEquals(res.status, 400);
  assert((await res.text()).includes("BadDigest"));
  // Sending the right body without the signed header fails too.
  const bare = await put(f, { url: made.upload.url }, file);
  assertEquals(bare.status, 403);
  await bare.body?.cancel();
  // Nothing is stored, so complete says the file is missing.
  const done = await complete(f, made.mediaId);
  assertEquals(done.status, 409);
  assertEquals(problemCode(done), "media.incomplete");
});

test("complete rejects an object that doesn't match its hash, and deletes it", async (f) => {
  const file = bytesOf(50_000, 5);
  const made = await create(f, file);
  // Written with a URL that carries no checksum, as a hostile client could.
  const loose = await f.storage.presignPut(
    `quarantine/${made.mediaId}/original`,
    {
      expires: Temporal.Duration.from({ minutes: 5 }),
    },
  );
  assertEquals((await put(f, loose, bytesOf(50_000, 6))).status, 200);

  const done = await complete(f, made.mediaId);
  assertEquals(done.status, 422);
  assertEquals(problemCode(done), "media.hash_mismatch");
  assertEquals(done.body.params, { part: "file" });
  assertEquals(statusOf(f, made.mediaId), "rejected");
  assertEquals(
    await f.storage.head(`quarantine/${made.mediaId}/original`),
    null,
  );
  assertEquals(jobs(f).length, 0);

  // Rejection is final.
  const retry = await complete(f, made.mediaId);
  assertEquals(retry.status, 409);
  assertEquals(problemCode(retry), "media.state_invalid");
});

test("complete rejects an object of the wrong size", async (f) => {
  const file = bytesOf(50_000, 7);
  const made = await create(f, file);
  const loose = await f.storage.presignPut(
    `quarantine/${made.mediaId}/original`,
    {
      expires: Temporal.Duration.from({ minutes: 5 }),
    },
  );
  assertEquals((await put(f, loose, bytesOf(49_999, 7))).status, 200);
  const done = await complete(f, made.mediaId);
  assertEquals(problemCode(done), "media.size_mismatch");
  assertEquals(statusOf(f, made.mediaId), "rejected");
});

test("complete checks the thumbnail hash too, and wants it uploaded", async (f) => {
  const file = bytesOf(10_000, 8);
  const thumb = bytesOf(2_000, 9);
  const made = await create(f, file, {}, thumb);
  assertEquals((await put(f, made.upload, file)).status, 200);

  const missing = await complete(f, made.mediaId);
  assertEquals(missing.status, 409);
  assertEquals(problemCode(missing), "media.incomplete");
  assertEquals(missing.body.params, { part: "thumb" });
  assertEquals(statusOf(f, made.mediaId), "pending");

  const loose = await f.storage.presignPut(`quarantine/${made.mediaId}/thumb`, {
    expires: Temporal.Duration.from({ minutes: 5 }),
  });
  assertEquals((await put(f, loose, bytesOf(2_000, 10))).status, 200);
  const bad = await complete(f, made.mediaId);
  assertEquals(problemCode(bad), "media.hash_mismatch");
  assertEquals(bad.body.params, { part: "thumb" });
  assertEquals(statusOf(f, made.mediaId), "rejected");
});

test(
  "multipart upload interrupted at 50% resumes with ListParts and completes",
  async (f) => {
    // Four parts of 5 MiB. The upload stops after two of them.
    const file = bytesOf(4 * 5 * MiB, 11);
    const thumb = bytesOf(3_000, 12);
    const made = await create(f, file, { mime: "video/mp4" }, thumb);
    assertEquals(made.upload.kind, "multipart");
    assertEquals(made.upload.partSize, 5 * MiB);
    assertEquals(made.upload.parts.map((p: Json) => p.n), [1, 2, 3, 4]);
    assertEquals((await put(f, made.thumb, thumb)).status, 200);

    const part = (n: number) =>
      file.subarray((n - 1) * 5 * MiB, Math.min(n * 5 * MiB, file.byteLength));
    const urls = new Map<number, string>(
      made.upload.parts.map((p: Json) => [p.n, p.url]),
    );

    // Upload parts 1 and 2, then the app dies.
    await putPart(f, urls.get(1)!, part(1));
    await putPart(f, urls.get(2)!, part(2));

    // Hours later the old URLs have expired (the fake can show that).
    f.fakeClock?.advance(Temporal.Duration.from({ hours: 7 }));
    if (f.fakeClock) {
      const stale = await put(f, { url: urls.get(3)! }, part(3));
      assertEquals(stale.status, 403);
      await stale.body?.cancel();
    }

    // The app restarts and asks what the bucket has.
    const resumed = await f.call("GET", `/v1/media/${made.mediaId}/upload`, {
      as: as(HIDER),
    });
    assertEquals(resumed.status, 200, JSON.stringify(resumed.body));
    assertEquals(resumed.body.status, "uploading");
    assertEquals(resumed.body.upload.kind, "multipart");
    assertEquals(resumed.body.upload.uploadId, made.upload.uploadId);
    assertEquals(
      resumed.body.upload.completed.map((p: Json) => [p.n, p.size]),
      [[1, 5 * MiB], [2, 5 * MiB]],
    );
    assertEquals(
      resumed.body.upload.remaining.map((p: Json) => p.n),
      [3, 4],
    );
    assertEquals(resumed.body.thumb, null);
    assert(
      f.fakeS3 === undefined ||
        f.fakeS3.requests.some((r) => r.operation === "ListParts"),
    );

    const etags = new Map<number, string>(
      resumed.body.upload.completed.map((p: Json) => [p.n, p.etag]),
    );
    for (const p of resumed.body.upload.remaining) {
      etags.set(p.n, await putPart(f, p.url, part(p.n)));
    }
    const parts = [1, 2, 3, 4].map((n) => ({ n, etag: etags.get(n)! }));
    const done = await complete(f, made.mediaId, parts);
    assertEquals(done.status, 200, JSON.stringify(done.body));
    assertEquals(done.body.status, "uploaded");
    assertEquals(jobs(f).length, 1);

    const view = await f.call("GET", `/v1/media/${made.mediaId}`, {
      as: as(HIDER),
    });
    const bytes = new Uint8Array(
      await (await f.s3Fetch(view.body.download.url)).arrayBuffer(),
    );
    assertEquals(bytes.byteLength, file.byteLength);
    assertEquals(sha256Hex(bytes), sha256Hex(file));
  },
  {},
);

test("multipart: missing parts, wrong ETags and bad sizes are told apart", async (f) => {
  const file = bytesOf(2 * 5 * MiB + 1_000, 13);
  const made = await create(f, file);
  const urls = made.upload.parts.map((p: Json) => p.url as string);
  const part = (n: number) =>
    file.subarray((n - 1) * 5 * MiB, Math.min(n * 5 * MiB, file.byteLength));

  const e1 = await putPart(f, urls[0], part(1));
  const early = await complete(f, made.mediaId, [{ n: 1, etag: e1 }]);
  assertEquals(early.status, 409);
  assertEquals(problemCode(early), "media.incomplete");
  assertEquals(early.body.params, { part: "file", missing: 2, first: 2 });

  const e2 = await putPart(f, urls[1], part(2));
  const e3 = await putPart(f, urls[2], part(3));
  const wrong = await complete(f, made.mediaId, [
    { n: 1, etag: e1 },
    { n: 2, etag: "0".repeat(32) },
    { n: 3, etag: e3 },
  ]);
  assertEquals(wrong.status, 409);
  assertEquals(problemCode(wrong), "media.parts_mismatch");
  const fewer = await complete(f, made.mediaId, [{ n: 1, etag: e1 }]);
  assertEquals(problemCode(fewer), "media.parts_mismatch");

  // Neither failure rejected the upload.
  assertNotEquals(statusOf(f, made.mediaId), "rejected");
  const ok = await complete(f, made.mediaId, [
    { n: 1, etag: e1 },
    { n: 2, etag: e2 },
    { n: 3, etag: e3 },
  ]);
  assertEquals(ok.status, 200, JSON.stringify(ok.body));
});

test("multipart: parts of the wrong size reject the upload", async (f) => {
  const file = bytesOf(2 * 5 * MiB + 1_000, 14);
  const made = await create(f, file);
  const urls = made.upload.parts.map((p: Json) => p.url as string);
  // Part 1 is 5 MiB + 1 byte, so the total is right but the parts are not.
  const e1 = await putPart(f, urls[0], bytesOf(5 * MiB + 1, 14));
  const e2 = await putPart(f, urls[1], bytesOf(5 * MiB, 15));
  const e3 = await putPart(f, urls[2], bytesOf(999, 16));
  const done = await complete(f, made.mediaId, [
    { n: 1, etag: e1 },
    { n: 2, etag: e2 },
    { n: 3, etag: e3 },
  ]);
  assertEquals(problemCode(done), "media.size_mismatch");
  assertEquals(statusOf(f, made.mediaId), "rejected");
  const resume = await f.call("GET", `/v1/media/${made.mediaId}/upload`, {
    as: as(HIDER),
  });
  assertEquals(problemCode(resume), "media.state_invalid");
});

test("multipart: a file that is not the committed one is rejected and deleted", async (f) => {
  const file = bytesOf(8 * MiB + 100, 17);
  const made = await create(f, file);
  const urls = made.upload.parts.map((p: Json) => p.url as string);
  const other = bytesOf(8 * MiB + 100, 18);
  const e1 = await putPart(f, urls[0], other.subarray(0, 5 * MiB));
  const e2 = await putPart(f, urls[1], other.subarray(5 * MiB));
  const done = await complete(f, made.mediaId, [
    { n: 1, etag: e1 },
    { n: 2, etag: e2 },
  ]);
  assertEquals(problemCode(done), "media.hash_mismatch");
  assertEquals(statusOf(f, made.mediaId), "rejected");
  assertEquals(
    await f.storage.head(`quarantine/${made.mediaId}/original`),
    null,
  );
  assertEquals(jobs(f).length, 0);
});

test("multipart: complete recovers when the bucket finished but the row didn't", async (f) => {
  const file = bytesOf(8 * MiB + 100, 19);
  const made = await create(f, file);
  const urls = made.upload.parts.map((p: Json) => p.url as string);
  const e1 = await putPart(f, urls[0], file.subarray(0, 5 * MiB));
  const e2 = await putPart(f, urls[1], file.subarray(5 * MiB));
  // The server completed the upload and crashed before updating the row.
  await f.storage.completeMultipartUpload(
    `quarantine/${made.mediaId}/original`,
    made.upload.uploadId,
    [{ n: 1, etag: e1 }, { n: 2, etag: e2 }],
  );
  const done = await complete(f, made.mediaId, [
    { n: 1, etag: e1 },
    { n: 2, etag: e2 },
  ]);
  assertEquals(done.status, 200, JSON.stringify(done.body));
  assertEquals(done.body.status, "uploaded");
});

test("resume of a single upload says whether the file is there", async (f) => {
  const file = bytesOf(20_000, 20);
  const thumb = bytesOf(1_000, 21);
  const made = await create(f, file, {}, thumb);
  const first = await f.call("GET", `/v1/media/${made.mediaId}/upload`, {
    as: as(HIDER),
  });
  assertEquals(first.body.upload.kind, "single");
  assertEquals(first.body.upload.uploaded, false);
  assert(first.body.thumb !== null);

  assertEquals((await put(f, first.body.thumb, thumb)).status, 200);
  assertEquals((await put(f, first.body.upload, file)).status, 200);
  const second = await f.call("GET", `/v1/media/${made.mediaId}/upload`, {
    as: as(HIDER),
  });
  assertEquals(second.body.upload.uploaded, true);
  assertEquals(second.body.thumb, null);
  assertEquals(second.body.status, "uploading");
});

test("two completes at once finish once", async (f) => {
  const file = bytesOf(20_000, 22);
  const made = await create(f, file);
  assertEquals((await put(f, made.upload, file)).status, 200);
  const [a, b] = await Promise.all([
    complete(f, made.mediaId),
    complete(f, made.mediaId),
  ]);
  assertEquals([a.status, b.status], [200, 200]);
  assertEquals(jobs(f).length, 1);
});

test(
  "presigned URLs are scoped to one key, one method and a short time",
  async (f, target) => {
    if (!target.fake) return;
    const a = await create(f, bytesOf(1_000, 23));
    const b = await create(f, bytesOf(1_000, 24));
    const body = bytesOf(1_000, 23);

    // The URL of one file can't write another's key.
    const swapped = a.upload.url.replace(a.mediaId, b.mediaId);
    assertNotEquals(swapped, a.upload.url);
    const wrongKey = await put(
      f,
      { url: swapped, headers: a.upload.headers },
      body,
    );
    assertEquals(wrongKey.status, 403);
    await wrongKey.body?.cancel();

    // A PUT URL can't read, and a GET URL can't write.
    const asGet = await f.s3Fetch(a.upload.url, { headers: a.upload.headers });
    assertEquals(asGet.status, 403);
    await asGet.body?.cancel();
    assertEquals((await put(f, a.upload, body)).status, 200);
    const done = await complete(f, a.mediaId);
    assertEquals(done.status, 200);
    const view = await f.call("GET", `/v1/media/${a.mediaId}`, {
      as: as(HIDER),
    });
    const overwrite = await f.s3Fetch(view.body.download.url, {
      method: "PUT",
      body: body as BodyInit,
    });
    assertEquals(overwrite.status, 403);
    await overwrite.body?.cancel();

    // Upload URLs live 6 hours, download URLs 15 minutes.
    const uploadLife = Temporal.Instant.from(a.upload.expiresAt).since(
      f.clock.now(),
    ).total("minutes");
    assertEquals(uploadLife, 360);
    const downloadLife = Temporal.Instant.from(view.body.download.expiresAt)
      .since(f.clock.now()).total("minutes");
    assertEquals(downloadLife, 15);
    assertEquals((await f.s3Fetch(view.body.download.url)).status, 200);
    f.fakeClock!.advance(Temporal.Duration.from({ minutes: 16 }));
    const expired = await f.s3Fetch(view.body.download.url);
    assertEquals(expired.status, 403);
    await expired.body?.cancel();
  },
);

/**
 * A stand-in for the stream-based audience: the files that "an event names" are
 * the ones in `visibleToSeeker`.
 */
const visibleToSeeker = new Set<string>();
const seekerAudience = {
  canSee: (userId: string, record: { id: string }) =>
    Promise.resolve(userId === SEEKER && visibleToSeeker.has(record.id)),
};

test(
  "media is private: only the owner, then members who can see its event",
  async (f) => {
    const file = bytesOf(2_000, 25);
    const thumb = bytesOf(500, 26);
    const made = await create(f, file, { purpose: "answer_photo" }, thumb);
    await put(f, made.thumb, thumb);
    await put(f, made.upload, file);
    assertEquals((await complete(f, made.mediaId)).status, 200);
    const path = `/v1/media/${made.mediaId}`;

    // Not committed yet: a seeker can't see that it exists.
    for (const user of [SEEKER, OTHER]) {
      const res = await f.call("GET", path, { as: as(user) });
      assertEquals(res.status, 404);
      assertEquals(problemCode(res), "media.not_found");
    }
    assertEquals((await f.call("GET", path, { as: null })).status, 401);

    // Resume and complete are for the owner only.
    const resume = await f.call("GET", `${path}/upload`, { as: as(SEEKER) });
    assertEquals(resume.status, 404);
    const foreign = await complete(f, made.mediaId, [], SEEKER);
    assertEquals(foreign.status, 404);

    // An intent commits it. A member whose streams do not hold the event that
    // names it still sees nothing: membership is not enough (05 §4.5).
    f.service.markCommitted(made.mediaId, f.clock.now());
    const unseen = await f.call("GET", path, { as: as(SEEKER) });
    assertEquals(unseen.status, 404);
    // Once the event is in the seeker's stream they see the record. They get
    // nothing the client made, not the thumb either: it may carry GPS.
    visibleToSeeker.add(made.mediaId);
    const seeker = await f.call("GET", path, { as: as(SEEKER) });
    assertEquals(seeker.status, 200);
    assertEquals(seeker.body.thumb, null);
    assertEquals(seeker.body.download, null);
    assertEquals(seeker.body.status, "processing");
    assertEquals(seeker.body.committedAt !== null, true);
    const stranger = await f.call("GET", path, { as: as(OTHER) });
    assertEquals(stranger.status, 404);

    // Once the worker has processed it, members get the processed file.
    const key = `media/${made.mediaId}/main.jpg`;
    const processed = bytesOf(1_500, 27);
    const loose = await f.storage.presignPut(key, {
      expires: Temporal.Duration.from({ minutes: 5 }),
    });
    assertEquals((await put(f, loose, processed)).status, 200);
    f.db.main.prepare(
      "UPDATE media_objects SET status = 'ready', derived_keys_json = ? WHERE id = ?",
    ).run(
      JSON.stringify({
        main: key,
        thumb: `media/${made.mediaId}/320.jpg`,
        jpeg1024: `media/${made.mediaId}/1024.jpg`,
        avif1024: `media/${made.mediaId}/1024.avif`,
      }),
      made.mediaId,
    );
    const ready = await f.call("GET", path, { as: as(SEEKER) });
    assertEquals(ready.body.status, "ready");
    // The worker's sizes and formats, as far as they exist, and nothing else.
    assertEquals(
      ready.body.variants.map((v: { size: number; format: string }) =>
        `${v.size}.${v.format}`
      ),
      ["320.jpeg", "1024.jpeg", "2048.jpeg", "1024.avif"],
    );
    assertEquals(seeker.body.variants, []);
    const bytes = new Uint8Array(
      await (await f.s3Fetch(ready.body.download.url)).arrayBuffer(),
    );
    assertEquals(sha256Hex(bytes), sha256Hex(processed));
  },
  { audience: seekerAudience },
);

test("without an audience nobody but the owner sees game media", async (f) => {
  const file = bytesOf(1_000, 29);
  const made = await create(f, file, { purpose: "evidence" });
  await put(f, made.upload, file);
  assertEquals((await complete(f, made.mediaId)).status, 200);
  f.service.markCommitted(made.mediaId, f.clock.now());
  const path = `/v1/media/${made.mediaId}`;
  assertEquals((await f.call("GET", path, { as: as(SEEKER) })).status, 404);
  assertEquals((await f.call("GET", path, { as: as(HIDER) })).status, 200);
});

test("creating media is checked against the game and the purpose", async (f) => {
  const file = bytesOf(1_000, 28);

  // Seekers can't send the hider's photo answers, strangers can't use the game.
  const asSeeker = await f.call("POST", "/v1/media", {
    as: as(SEEKER),
    body: createBody(file, { purpose: "answer_photo" }),
  });
  assertEquals(asSeeker.status, 403);
  assertEquals(problemCode(asSeeker), "auth.forbidden");
  const stranger = await f.call("POST", "/v1/media", {
    as: as(OTHER),
    body: createBody(file),
  });
  assertEquals(stranger.status, 403);
  assertEquals(
    (await f.call("POST", "/v1/media", {
      as: as(SEEKER),
      body: createBody(file, { purpose: "evidence" }),
    })).status,
    200,
  );

  const noGame = await f.call("POST", "/v1/media", {
    as: as(HIDER),
    body: { ...createBody(file), gameId: undefined },
  });
  assertEquals(noGame.status, 422);
  assertEquals(problemCode(noGame), "media.invalid_request");
  assertEquals(noGame.body.errors[0].pointer, "/gameId");

  const avatarInGame = await f.call("POST", "/v1/media", {
    as: as(HIDER),
    body: createBody(file, { purpose: "avatar" }),
  });
  assertEquals(problemCode(avatarInGame), "media.invalid_request");
  const avatar = await f.call("POST", "/v1/media", {
    as: as(OTHER),
    body: { ...createBody(file, { purpose: "avatar" }), gameId: undefined },
  });
  assertEquals(avatar.status, 200);

  const exe = await f.call("POST", "/v1/media", {
    as: as(HIDER),
    body: createBody(file, { mime: "application/x-msdownload" }),
  });
  assertEquals(problemCode(exe), "media.type_not_allowed");
  const video = await f.call("POST", "/v1/media", {
    as: as(HIDER),
    body: createBody(file, { purpose: "answer_photo", mime: "video/mp4" }),
  });
  assertEquals(problemCode(video), "media.type_not_allowed");

  const huge = await f.call("POST", "/v1/media", {
    as: as(HIDER),
    body: createBody(file, { bytes: 26 * MiB }),
  });
  assertEquals(huge.status, 422);
  assertEquals(problemCode(huge), "media.too_large");
  const audioThumb = await f.call("POST", "/v1/media", {
    as: as(HIDER),
    body: createBody(file, {
      purpose: "chat",
      mime: "audio/mp4",
      thumbSha256: "a".repeat(64),
    }),
  });
  assertEquals(problemCode(audioThumb), "media.invalid_request");
  const badHash = await f.call("POST", "/v1/media", {
    as: as(HIDER),
    body: createBody(file, { sha256: "ABC" }),
  });
  assertEquals(badHash.status, 422);
  assertEquals(problemCode(badHash), "request.invalid");
});

test("the routes need a verified user and an idempotency key", async (f) => {
  const file = bytesOf(1_000, 29);
  const anonymous = await f.call("POST", "/v1/media", {
    as: null,
    body: createBody(file),
  });
  assertEquals(anonymous.status, 401);
  const unverified = await f.call("POST", "/v1/media", {
    as: verifiedUser(HIDER, { emailVerified: false }),
    body: createBody(file),
  });
  assertEquals(unverified.status, 403);
  const noKey = await f.call("POST", "/v1/media", {
    as: as(HIDER),
    body: createBody(file),
    key: null,
  });
  assertEquals(noKey.status, 400);
  assertEquals(problemCode(noKey), "idempotency.key_missing");

  // The same key replays the first answer and makes no second upload.
  const key = "01924f4e-0000-7000-8000-00000000ffff";
  const a = await f.call("POST", "/v1/media", {
    as: as(HIDER),
    body: createBody(file),
    key,
  });
  const b = await f.call("POST", "/v1/media", {
    as: as(HIDER),
    body: createBody(file),
    key,
  });
  assertEquals(b.body, a.body);
  assertEquals(b.response.headers.get("idempotency-replayed"), "true");
  const count = f.db.main.prepare("SELECT COUNT(*) AS n FROM media_objects")
    .get() as { n: number };
  assertEquals(count.n, 1);
});

test("a failing bucket is a 503", async (f, target) => {
  const body = createBody(bytesOf(1_000, 30));
  if (target.fake) {
    await f.fakeS3!.close();
    const down = await f.call("POST", "/v1/media", {
      as: as(HIDER),
      body: { ...body, bytes: 10 * MiB },
    });
    assertEquals(down.status, 503);
    assertEquals(problemCode(down), "media.unavailable");
    // The bucket's address is not in the problem.
    assertEquals(JSON.stringify(down.body).includes("127.0.0.1"), false);
  }
});

test("without a media service the routes answer 503", async (f) => {
  const res = await f.call("POST", "/v1/media", {
    as: as(HIDER),
    body: createBody(bytesOf(1_000, 31)),
  });
  assertEquals(res.status, 503);
  assertEquals(problemCode(res), "media.unavailable");
}, { withMedia: false });

test("ListParts follows pagination", async (f) => {
  const key = "quarantine/paging/original";
  const uploadId = await f.storage.createMultipartUpload(key);
  const expires = Temporal.Duration.from({ minutes: 5 });
  const total = 1_005;
  for (let n = 1; n <= total; n++) {
    const signed = await f.storage.presignPart(key, uploadId, n, { expires });
    const res = await put(f, signed, new Uint8Array([n & 255]));
    await res.body?.cancel();
  }
  const parts = await f.storage.listParts(key, uploadId);
  assertEquals(parts.length, total);
  assertEquals(
    parts.map((p) => p.n),
    Array.from({ length: total }, (_, i) => i + 1),
  );
  await f.storage.abortMultipartUpload(key, uploadId);
});
