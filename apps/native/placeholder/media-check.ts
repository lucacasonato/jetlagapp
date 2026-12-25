// Check page, built with JETLAG_NATIVE_WEB=check (scripts/build-web.sh). A manual check of capture and
// background uploads on a simulator or emulator (NAT-07a). It needs a service
// that mints upload plans from the media API (`POST /v1/media`,
// `GET /v1/media/{id}/upload`, `POST /v1/media/{id}/complete`) at
// `JETLAG_MEDIA_CHECK`, and runs in two phases that the tester separates by
// killing the app:
//
//   start   captures and uploads each kind, then begins one big upload and
//           stops (the log says when to kill the app)
//   resume  asks the API for a fresh plan for that upload, finishes it, and
//           completes it
import type {
  JetlagBridge,
  MediaFile,
  MultipartPlan,
  UploadStatus,
} from "@jetlag/bridge";

type Say = (line: string) => void;

interface Saved {
  file: MediaFile;
  mediaId: string;
}

const KEY = "media-check";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function api<T>(base: string, path: string, init?: RequestInit) {
  const res = await fetch(`${base}${path}`, init);
  if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
  return await res.json() as T;
}

/** The resume response as a plan: what is missing, and what the bucket has. */
function planFromResume(raw: {
  mediaId: string;
  thumb: MultipartPlan["thumb"];
  upload: {
    kind: "single" | "multipart";
    url?: string;
    headers?: Record<string, string>;
    uploadId?: string;
    partSize?: number;
    completed?: { n: number; etag: string }[];
    remaining?: { n: number; url: string }[];
    expiresAt: string;
  };
}): MultipartPlan {
  const u = raw.upload;
  return {
    mediaId: raw.mediaId,
    thumb: raw.thumb,
    upload: u.kind === "single"
      ? { kind: "single", url: u.url!, headers: u.headers! }
      : {
        kind: "multipart",
        uploadId: u.uploadId!,
        partSize: u.partSize!,
        parts: u.remaining!,
        completed: u.completed!.map(({ n, etag }) => ({ n, etag })),
        expiresAt: u.expiresAt as never,
      },
  };
}

async function createPlan(
  base: string,
  file: MediaFile,
  purpose: string,
): Promise<MultipartPlan> {
  return await api(base, "/media", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      purpose,
      mime: file.mime,
      bytes: file.bytes,
      sha256: file.sha256,
      thumbSha256: file.thumbSha256,
    }),
  });
}

async function waitFor(
  bridge: JetlagBridge,
  mediaId: string,
  say: Say,
  stopAfterBytes = 0,
): Promise<UploadStatus> {
  for (;;) {
    const status = await bridge.media.uploadStatus(mediaId);
    say(
      `status ${status.state} bytes=${status.bytesSent} thumb=${status.thumbUploaded} parts=${status.completedParts.length} ${
        status.problemCode ?? ""
      }`,
    );
    if (status.state === "uploaded" || status.state === "failed") {
      return status;
    }
    if (stopAfterBytes > 0 && status.bytesSent >= stopAfterBytes) {
      return status;
    }
    await sleep(500);
  }
}

async function finish(
  base: string,
  mediaId: string,
  status: UploadStatus,
  say: Say,
) {
  const parts = status.completedParts.map(({ n, etag }) => ({ n, etag }));
  const done = await api<{ status: string }>(
    base,
    `/media/${mediaId}/complete`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ parts }),
    },
  );
  say(`complete ${mediaId}: ${done.status}`);
}

async function uploadAll(
  bridge: JetlagBridge,
  base: string,
  file: MediaFile,
  purpose: string,
  say: Say,
) {
  say(`file ${file.kind} ${file.bytes} bytes ${file.width}x${file.height}`);
  const plan = await createPlan(base, file, purpose);
  await bridge.media.upload(file, plan);
  const status = await waitFor(bridge, plan.mediaId, say);
  if (status.state !== "uploaded") throw new Error("upload failed");
  await finish(base, plan.mediaId, status, say);
  await bridge.media.discard(file.id);
}

export async function runMediaCheck(
  bridge: JetlagBridge,
  base: string,
  say: Say,
): Promise<void> {
  const saved = localStorage.getItem(KEY);
  if (saved) {
    const { file, mediaId } = JSON.parse(saved) as Saved;
    say(
      `resume ${mediaId}: before the plan ${
        JSON.stringify(await bridge.media.uploadStatus(mediaId))
      }`,
    );
    const plan = planFromResume(
      await api(base, `/media/${mediaId}/upload`),
    );
    say(`fresh plan: ${JSON.stringify(plan).slice(0, 300)}`);
    await bridge.media.upload(file, plan);
    const status = await waitFor(bridge, mediaId, say);
    if (status.state !== "uploaded") throw new Error("resume failed");
    await finish(base, mediaId, status, say);
    await bridge.media.discard(file.id);
    localStorage.removeItem(KEY);
    say("RESUME DONE");
    return;
  }

  say(`capabilities ${[...bridge.capabilities].sort().join(" ")}`);
  const events: string[] = [];
  const handle = bridge.media.addListener("uploadChanged", (s) => {
    events.push(`${s.state}:${s.bytesSent}`);
  });

  const photo = await bridge.media.capturePhoto({
    lens: "default",
    maxEdge: 2048,
    quality: 0.8,
  });
  await uploadAll(bridge, base, photo, "chat", say);

  const audioLevels: number[] = [];
  const meter = bridge.media.addListener(
    "audioLevel",
    (e) => audioLevels.push(e.level),
  );
  const pending = bridge.media.recordAudio({ maxDuration: "PT3S" as never });
  const audio = await pending;
  meter.remove();
  say(`audio levels ${audioLevels.length}`);
  await uploadAll(bridge, base, audio, "chat", say);

  const video = await bridge.media.captureVideo({
    maxDuration: "PT900S" as never,
    maxEdge: 1280,
  });
  const big = video.bytes >= 5 * 1024 * 1024
    ? video
    : await bridge.media.capturePhoto({
      lens: "default",
      maxEdge: 6000,
      quality: 0.7,
    });
  if (big !== video) await uploadAll(bridge, base, video, "chat", say);
  say(`events ${events.length}: ${events.slice(0, 6).join(" ")}`);
  handle.remove();

  say(`big file ${big.bytes} bytes`);
  const plan = await createPlan(base, big, "chat");
  localStorage.setItem(
    KEY,
    JSON.stringify({ file: big, mediaId: plan.mediaId } satisfies Saved),
  );
  await bridge.media.upload(big, plan);
  const status = await waitFor(bridge, plan.mediaId, say, 1);
  say(`KILL THE APP NOW: ${plan.mediaId} at ${status.bytesSent} bytes`);
}
