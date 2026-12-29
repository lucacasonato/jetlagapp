// Photo answers on the web (03 §5.6, 05 §3.4). The picture is re-encoded on
// the device, which drops every piece of metadata, with the hider's
// redactions burned into its pixels and its preview's, and its SHA-256 is
// committed to the server before the bytes go up. The answer intent follows
// at once; the bytes upload on their own and resume after a failure. The
// server counts the answer as received when the intent arrives and holds the
// photo to the hash.
//
// TODO(NAT-07a): the shells capture with the native camera and upload in the
// background (URLSession, WorkManager). This is the web path.
import type { Api } from "@jetlag/client";
import type { RedactMark } from "@jetlag/ui";
import { burnMarks, stripJpegMetadata } from "./redact-pixels.ts";

/** The photo is cut down to this many pixels on its long side. */
const MAX_SIDE = 2048;
const THUMB_SIDE = 320;
/** One PUT: the server's single-upload limit (8 MiB), with room to spare. */
const MAX_BYTES = 7 * 1024 * 1024;
const MIME = "image/jpeg";

export interface PreparedPhoto {
  readonly blob: Blob;
  readonly sha256: string;
  readonly width: number;
  readonly height: number;
  readonly thumb: { readonly blob: Blob; readonly sha256: string };
  /** An address of the picture on this device. Free it with `release`. */
  readonly previewUrl: string;
}

/** The picture could not be read: not an image, or one this browser cannot decode. */
export class PhotoReadError extends Error {}

export async function sha256Hex(blob: Blob): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    await blob.arrayBuffer(),
  );
  return Array.from(
    new Uint8Array(digest),
    (b) => b.toString(16).padStart(2, "0"),
  )
    .join("");
}

async function encode(
  source: ImageBitmap,
  side: number,
  quality: number,
  marks: readonly RedactMark[],
): Promise<{ blob: Blob; width: number; height: number }> {
  const scale = Math.min(1, side / Math.max(source.width, source.height));
  const width = Math.max(1, Math.round(source.width * scale));
  const height = Math.max(1, Math.round(source.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (context === null) throw new PhotoReadError("no canvas");
  context.drawImage(source, 0, 0, width, height);
  if (marks.length > 0) {
    // The marks go into the pixels before anything is encoded.
    const pixels = context.getImageData(0, 0, width, height);
    burnMarks(pixels, marks);
    context.putImageData(pixels, 0, 0);
  }
  const encoded = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) =>
        blob === null
          ? reject(new PhotoReadError("could not encode"))
          : resolve(blob),
      MIME,
      quality,
    );
  });
  // A canvas writes no metadata. This makes sure of it on every engine.
  const bytes = stripJpegMetadata(new Uint8Array(await encoded.arrayBuffer()));
  return { blob: new Blob([bytes], { type: MIME }), width, height };
}

/** How a picture is prepared. Photo answers use the defaults. */
export interface PrepareOptions {
  /** The redactor's marks, burned into the picture and its preview. */
  readonly marks?: readonly RedactMark[];
  /** The long side, in pixels. */
  readonly maxSide?: number;
  readonly quality?: number;
}

/**
 * Re-encodes a picked file and hashes it, with a preview for the server. The
 * marks are burned in first, so neither file holds what they cover. The file
 * is decoded upright, as the redactor showed it.
 */
export async function preparePhoto(
  file: Blob,
  options: PrepareOptions = {},
): Promise<PreparedPhoto> {
  const marks = options.marks ?? [];
  let source: ImageBitmap;
  try {
    source = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch (error) {
    throw new PhotoReadError("could not decode", { cause: error });
  }
  try {
    let side = options.maxSide ?? MAX_SIDE;
    let quality = options.quality ?? 0.86;
    let main = await encode(source, side, quality, marks);
    // A rare picture stays large: shrink until one PUT carries it.
    while (main.blob.size > MAX_BYTES && side > 640) {
      side = Math.round(side * 0.75);
      quality = Math.max(0.6, quality - 0.08);
      main = await encode(source, side, quality, marks);
    }
    const thumb = await encode(source, THUMB_SIDE, 0.7, marks);
    return {
      blob: main.blob,
      sha256: await sha256Hex(main.blob),
      width: main.width,
      height: main.height,
      thumb: { blob: thumb.blob, sha256: await sha256Hex(thumb.blob) },
      previewUrl: URL.createObjectURL(main.blob),
    };
  } finally {
    source.close();
  }
}

export function releasePhoto(photo: PreparedPhoto): void {
  URL.revokeObjectURL(photo.previewUrl);
}

type MediaApi = Pick<Api, "media">;

/** What `POST /v1/media` gave back. */
export interface CreatedPhoto {
  readonly mediaId: string;
  readonly thumb: Awaited<ReturnType<Api["media"]["create"]>>["thumb"];
  readonly upload: Awaited<ReturnType<Api["media"]["create"]>>["upload"];
}

/** Commits the hash. Needs a connection: the file is not the server's before this. */
export async function createPhoto(
  api: MediaApi,
  gameId: string,
  photo: PreparedPhoto,
): Promise<CreatedPhoto> {
  const created = await api.media.create({
    purpose: "answer_photo",
    gameId,
    mime: MIME,
    bytes: photo.blob.size,
    sha256: photo.sha256,
    thumbSha256: photo.thumb.sha256,
  });
  return {
    mediaId: created.mediaId,
    thumb: created.thumb,
    upload: created.upload,
  };
}

/** One PUT with progress, which `fetch` cannot report. */
function put(
  url: string,
  headers: Readonly<Record<string, string>>,
  body: Blob,
  onProgress: (fraction: number) => void,
  signal: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("PUT", url);
    for (const [name, value] of Object.entries(headers)) {
      request.setRequestHeader(name, value);
    }
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded / event.total);
    };
    request.onload = () =>
      request.status >= 200 && request.status < 300
        ? resolve()
        : reject(new Error(`upload refused: ${request.status}`));
    request.onerror = () => reject(new Error("upload failed"));
    request.onabort = () => reject(new Error("upload aborted"));
    signal.addEventListener("abort", () => request.abort(), { once: true });
    request.send(body);
  });
}

/**
 * Uploads the preview and then the picture, and tells the server it is done.
 * Throws when the connection fails: the caller asks `resume` for fresh URLs
 * and calls this again with them.
 */
export async function uploadPhoto(
  api: MediaApi,
  created: CreatedPhoto,
  photo: PreparedPhoto,
  onProgress: (fraction: number) => void,
  signal: AbortSignal,
): Promise<void> {
  // Multipart plans are for files past 8 MiB, which `preparePhoto` never makes.
  if (created.upload.kind !== "single") {
    throw new Error("a photo never needs a multipart upload");
  }
  if (created.thumb !== null) {
    await put(
      created.thumb.url,
      created.thumb.headers,
      photo.thumb.blob,
      () => {},
      signal,
    );
  }
  await put(
    created.upload.url,
    created.upload.headers,
    photo.blob,
    onProgress,
    signal,
  );
  await api.media.complete({ id: created.mediaId, parts: [] });
}

/** Fresh URLs for a photo whose upload broke off. */
export async function resumePhoto(
  api: MediaApi,
  created: CreatedPhoto,
): Promise<CreatedPhoto> {
  const resume = await api.media.upload({ id: created.mediaId });
  if (resume.upload.kind !== "single") return created;
  return {
    mediaId: created.mediaId,
    thumb: resume.thumb,
    upload: {
      kind: "single",
      url: resume.upload.url,
      headers: resume.upload.headers,
      expiresAt: resume.upload.expiresAt,
    },
  };
}
