// Turns one uploaded file into the files the app serves (05 §3.4 step 7):
//   image  -> JPEG and AVIF at 2048, 1024 and 320 px
//   video  -> H.264/AAC MP4 up to 1080p, a poster and a 320 px preview
//   voice  -> AAC-LC mono M4A and a waveform of 100 peaks
// Every file is free of metadata: the tools are told to strip it, and then
// `clean.ts` reads each result to make sure.
import type { MediaKind } from "@jetlag/api";
import type { DerivedFile } from "../../../server/src/media/keys.ts";
import {
  type RejectReason,
  type Waveform,
  WAVEFORM_PEAKS,
} from "../../../server/src/media/protocol.ts";
import { assertCleanAvif, assertCleanJpeg, assertCleanMp4 } from "./clean.ts";
import {
  IMAGE_SIZES,
  MAX_AUDIO_SECONDS,
  MAX_IMAGE_PIXELS,
  MAX_IMAGE_SIDE,
  MAX_VIDEO_PIXELS,
  MAX_VIDEO_SECONDS,
  MAX_VIDEO_SIDE,
} from "./limits.ts";
import { InputRejected, type MediaTools, type Probe } from "./tools.ts";

/** The file can't be processed, and never will be. */
export class Rejection extends Error {
  readonly reason: RejectReason;

  constructor(reason: RejectReason) {
    super(`media rejected: ${reason}`);
    this.name = "Rejection";
    this.reason = reason;
  }
}

export interface OutputFile {
  file: DerivedFile;
  bytes: Uint8Array;
  contentType: string;
}

export interface Processed {
  mime: string;
  width: number | null;
  height: number | null;
  duration: Temporal.Duration | null;
  files: OutputFile[];
  /** Logical name (`main`, `thumb`, ...) to the file that holds it. */
  names: Record<string, DerivedFile>;
}

export async function processMedia(
  tools: MediaTools,
  kind: MediaKind,
  input: string,
  dir: string,
): Promise<Processed> {
  try {
    switch (kind) {
      case "image":
        return await processImage(tools, input, dir);
      case "video":
        return await processVideo(tools, input, dir);
      case "audio":
        return await processVoice(tools, input, dir);
    }
  } catch (error) {
    if (error instanceof InputRejected) throw new Rejection("unreadable");
    throw error;
  }
}

const read = (path: string) => Deno.readFile(path);

function toDuration(seconds: number): Temporal.Duration {
  return Temporal.Duration.from({ milliseconds: Math.round(seconds * 1000) });
}

/** JPEG and AVIF at each size, from one source picture. */
async function imageSet(
  tools: MediaTools,
  source: string,
  dir: string,
  sizes: readonly (typeof IMAGE_SIZES)[number][],
  formats: readonly ("jpg" | "avif")[],
): Promise<OutputFile[]> {
  const files: OutputFile[] = [];
  for (const format of formats) {
    for (const size of sizes) {
      const file = `${size}.${format}` as DerivedFile;
      const path = `${dir}/${file}`;
      await tools.scaleImage(source, path, size);
      const bytes = await read(path);
      if (format === "jpg") assertCleanJpeg(bytes);
      else assertCleanAvif(bytes);
      files.push({
        file,
        bytes,
        contentType: format === "jpg" ? "image/jpeg" : "image/avif",
      });
    }
  }
  return files;
}

/** The 320 px JPEG of a client thumb, without any metadata. */
export async function processPreview(
  tools: MediaTools,
  input: string,
  dir: string,
): Promise<OutputFile> {
  try {
    const header = await tools.imageHeader(input);
    if (
      header.width * header.height > MAX_IMAGE_PIXELS ||
      Math.max(header.width, header.height) > MAX_IMAGE_SIDE
    ) {
      throw new Rejection("too_large");
    }
    const [file] = await imageSet(tools, input, dir, [320], ["jpg"]);
    return file!;
  } catch (error) {
    if (error instanceof InputRejected) throw new Rejection("unreadable");
    throw error;
  }
}

async function processImage(
  tools: MediaTools,
  input: string,
  dir: string,
): Promise<Processed> {
  const header = await tools.imageHeader(input);
  if (
    header.width * header.height > MAX_IMAGE_PIXELS ||
    Math.max(header.width, header.height) > MAX_IMAGE_SIDE
  ) {
    throw new Rejection("too_large");
  }
  const files = await imageSet(tools, input, dir, IMAGE_SIZES, ["jpg", "avif"]);
  const main = await tools.imageHeader(`${dir}/2048.jpg`);
  return {
    mime: "image/jpeg",
    width: main.width,
    height: main.height,
    duration: null,
    files,
    names: {
      main: "2048.jpg",
      jpeg1024: "1024.jpg",
      thumb: "320.jpg",
      avif2048: "2048.avif",
      avif1024: "1024.avif",
      avif320: "320.avif",
    },
  };
}

const VIDEO_FORMATS = ["mov", "mp4", "matroska", "webm"];

function checkDuration(seconds: number | null, max: number): void {
  if (seconds !== null && seconds > max) throw new Rejection("too_long");
}

async function processVideo(
  tools: MediaTools,
  input: string,
  dir: string,
): Promise<Processed> {
  const probe = await tools.probe(input);
  if (!VIDEO_FORMATS.some((f) => probe.formatName.includes(f))) {
    throw new Rejection("unreadable");
  }
  const video = probe.streams.find((s) =>
    s.type === "video" && !s.attachedPicture
  );
  if (video === undefined) throw new Rejection("no_stream");
  if (
    video.width * video.height > MAX_VIDEO_PIXELS ||
    Math.max(video.width, video.height) > MAX_VIDEO_SIDE
  ) {
    throw new Rejection("too_large");
  }
  checkDuration(probe.seconds, MAX_VIDEO_SECONDS);

  const out = `${dir}/video.mp4`;
  await tools.transcodeVideo(input, out, MAX_VIDEO_SECONDS + 1);
  const result = await tools.probe(out);
  checkDuration(result.seconds, MAX_VIDEO_SECONDS);
  const picture = result.streams.find((s) => s.type === "video");
  if (picture === undefined) throw new Rejection("no_stream");
  const mp4 = await read(out);
  assertCleanMp4(mp4);

  // The poster comes from the transcoded video, so it is upright.
  const seconds = result.seconds ?? 0;
  const frame = `${dir}/frame.png`;
  await tools.extractFrame(out, frame, Math.min(1, seconds / 2));
  const poster = await imageSet(tools, frame, dir, [1024], ["jpg"]);
  const thumb = await imageSet(tools, frame, dir, [320], ["jpg"]);
  return {
    mime: "video/mp4",
    width: picture.width,
    height: picture.height,
    duration: result.seconds === null ? null : toDuration(result.seconds),
    files: [
      { file: "video.mp4", bytes: mp4, contentType: "video/mp4" },
      // `1024.jpg` is the poster, `320.jpg` its preview.
      ...poster,
      ...thumb,
    ],
    names: { main: "video.mp4", poster: "1024.jpg", thumb: "320.jpg" },
  };
}

function hasSound(probe: Probe): boolean {
  return probe.streams.some((s) => s.type === "audio");
}

async function processVoice(
  tools: MediaTools,
  input: string,
  dir: string,
): Promise<Processed> {
  const probe = await tools.probe(input);
  if (!hasSound(probe)) throw new Rejection("no_stream");
  checkDuration(probe.seconds, MAX_AUDIO_SECONDS);

  const out = `${dir}/voice.m4a`;
  await tools.transcodeVoice(input, out, MAX_AUDIO_SECONDS + 1);
  const result = await tools.probe(out);
  checkDuration(result.seconds, MAX_AUDIO_SECONDS);
  if (!hasSound(result)) throw new Rejection("no_stream");
  const m4a = await read(out);
  assertCleanMp4(m4a);

  const peaks = waveformPeaks(await tools.decodeSamples(out), WAVEFORM_PEAKS);
  const waveform: Waveform = { peaks };
  return {
    mime: "audio/mp4",
    width: null,
    height: null,
    duration: result.seconds === null ? null : toDuration(result.seconds),
    files: [
      { file: "voice.m4a", bytes: m4a, contentType: "audio/mp4" },
      {
        file: "waveform.json",
        bytes: new TextEncoder().encode(JSON.stringify(waveform)),
        contentType: "application/json",
      },
    ],
    names: { main: "voice.m4a", waveform: "waveform.json" },
  };
}

/**
 * `count` peaks, each the loudest sample of an equal slice of the sound, as
 * integers from 0 to 255 relative to the loudest slice. Silence is all zeros.
 */
export function waveformPeaks(samples: Int16Array, count: number): number[] {
  const raw = Array.from({ length: count }, (_, i) => {
    const from = Math.floor((i * samples.length) / count);
    const to = Math.floor(((i + 1) * samples.length) / count);
    let peak = 0;
    for (let j = from; j < to; j++) {
      peak = Math.max(peak, Math.abs(samples[j]!));
    }
    return peak;
  });
  const loudest = Math.max(...raw);
  return raw.map((p) => loudest === 0 ? 0 : Math.round((p / loudest) * 255));
}
