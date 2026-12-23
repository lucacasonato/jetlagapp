// libvips and ffmpeg, run as child processes. The CPU work happens in them,
// not in this process, so the event loop stays free. Every call has a time
// limit and no input: the tools read only the files they are given.
import {
  type IMAGE_SIZES,
  TOOL_TIMEOUT_SECONDS,
  VIDEO_LONG_SIDE,
  VIDEO_SHORT_SIDE,
  VOICE_BITRATE,
  VOICE_SAMPLE_RATE,
  WAVEFORM_SAMPLE_RATE,
} from "./limits.ts";

/** A tool rejected its input: the file is damaged or not what it says. */
export class InputRejected extends Error {
  readonly code = "media.input_rejected";
  readonly tool: string;

  constructor(tool: string, detail: string) {
    super(`${tool} could not read the file: ${detail}`);
    this.name = "InputRejected";
    this.tool = tool;
  }
}

/** A tool couldn't run or didn't finish. Trying again may work. */
export class ToolUnavailable extends Error {
  readonly code = "media.tool_unavailable";
  readonly tool: string;

  constructor(tool: string, detail: string) {
    super(`${tool} did not finish: ${detail}`);
    this.name = "ToolUnavailable";
    this.tool = tool;
  }
}

export interface StreamInfo {
  type: "video" | "audio" | "other";
  codec: string;
  width: number;
  height: number;
  /** A cover picture inside an audio file. */
  attachedPicture: boolean;
}

export interface Probe {
  formatName: string;
  /** `null` when the container doesn't say, as with some recorded WebM. */
  seconds: number | null;
  streams: StreamInfo[];
}

export interface ImageHeader {
  width: number;
  height: number;
}

const TEXT = new TextDecoder();

interface RunOptions {
  timeoutSeconds: number;
  /** Capture stdout. */
  stdout?: boolean;
}

/** libvips refuses its loaders for formats that are not safe on untrusted files. */
const TOOL_ENV: Record<string, string> = { VIPS_BLOCK_UNTRUSTED: "1" };

async function run(
  tool: string,
  args: string[],
  options: RunOptions,
): Promise<Uint8Array> {
  let output: Deno.CommandOutput;
  try {
    output = await new Deno.Command(tool, {
      args,
      stdin: "null",
      stdout: options.stdout ? "piped" : "null",
      stderr: "piped",
      env: TOOL_ENV,
      signal: AbortSignal.timeout(options.timeoutSeconds * 1000),
    }).output();
  } catch (error) {
    throw new ToolUnavailable(
      tool,
      error instanceof Error ? error.name : "spawn failed",
    );
  }
  if (output.success) {
    return options.stdout ? output.stdout : new Uint8Array();
  }
  // Killed by a signal (out of memory, our time limit): not the file's fault.
  if (output.signal !== null || output.code === 137) {
    throw new ToolUnavailable(tool, `signal ${output.signal ?? "KILL"}`);
  }
  const detail = TEXT.decode(output.stderr).trim().split("\n").slice(-2)
    .join(" ").slice(0, 300);
  throw new InputRejected(tool, detail);
}

/** The tools the worker needs, and a way to check that they run. */
export const TOOL_NAMES = ["vipsthumbnail", "vipsheader", "ffmpeg", "ffprobe"];

export async function toolsAvailable(): Promise<boolean> {
  try {
    await run("ffmpeg", ["-version"], { timeoutSeconds: 10 });
    await run("ffprobe", ["-version"], { timeoutSeconds: 10 });
    await run("vipsthumbnail", ["--version"], { timeoutSeconds: 10 });
    await run("vipsheader", ["--version"], { timeoutSeconds: 10 });
    return true;
  } catch {
    return false;
  }
}

let profileFlagName: Promise<string> | undefined;

/**
 * vipsthumbnail calls the flag that exports to a profile `--export-profile`
 * (libvips 8.15, Ubuntu 24.04) or `--output-profile` (8.19). Its help says
 * which one this build has.
 */
function profileFlag(): Promise<string> {
  profileFlagName ??= (async () => {
    const help = TEXT.decode(
      await run("vipsthumbnail", ["--help"], {
        timeoutSeconds: TOOL_TIMEOUT_SECONDS.probe,
        stdout: true,
      }),
    );
    return help.includes("--export-profile")
      ? "--export-profile"
      : "--output-profile";
  })();
  return profileFlagName;
}

export class MediaTools {
  /** Size of a picture, read from its header. */
  async imageHeader(path: string): Promise<ImageHeader> {
    // One field per call: libvips 8.15 prints only the last of several `-f`.
    const field = async (name: string) =>
      Number(
        TEXT.decode(
          await run("vipsheader", ["-f", name, path], {
            timeoutSeconds: TOOL_TIMEOUT_SECONDS.probe,
            stdout: true,
          }),
        ).trim(),
      );
    const [width, height] = await Promise.all([
      field("width"),
      field("height"),
    ]);
    if (!Number.isInteger(width) || !Number.isInteger(height)) {
      throw new InputRejected("vipsheader", "no size");
    }
    return { width, height };
  }

  /**
   * Scales a picture so that it fits in `size` by `size` (never larger than
   * the original), turns it upright, converts it to sRGB and writes it
   * without any metadata. The format follows the extension of `output`.
   */
  async scaleImage(
    input: string,
    output: string,
    size: (typeof IMAGE_SIZES)[number],
  ): Promise<void> {
    const options = output.endsWith(".avif")
      ? "Q=55,effort=2,strip,compression=av1"
      : "Q=85,optimize_coding,strip";
    await run("vipsthumbnail", [
      input,
      "--size",
      `${size}x${size}>`,
      await profileFlag(),
      "srgb",
      "-o",
      `${output}[${options}]`,
    ], { timeoutSeconds: TOOL_TIMEOUT_SECONDS.image });
  }

  async probe(path: string): Promise<Probe> {
    const out = await run("ffprobe", [
      "-v",
      "error",
      "-print_format",
      "json",
      "-show_format",
      "-show_streams",
      path,
    ], { timeoutSeconds: TOOL_TIMEOUT_SECONDS.probe, stdout: true });
    let json: {
      format?: { format_name?: string; duration?: string };
      streams?: {
        codec_type?: string;
        codec_name?: string;
        width?: number;
        height?: number;
        disposition?: { attached_pic?: number };
      }[];
    };
    try {
      json = JSON.parse(TEXT.decode(out));
    } catch {
      throw new InputRejected("ffprobe", "no answer");
    }
    const seconds = Number(json.format?.duration);
    return {
      formatName: json.format?.format_name ?? "",
      seconds: Number.isFinite(seconds) ? seconds : null,
      streams: (json.streams ?? []).map((s) => ({
        type: s.codec_type === "video" || s.codec_type === "audio"
          ? s.codec_type
          : "other",
        codec: s.codec_name ?? "",
        width: s.width ?? 0,
        height: s.height ?? 0,
        attachedPicture: s.disposition?.attached_pic === 1,
      })),
    };
  }

  /**
   * H.264 and AAC in MP4, at most 1920x1080 (or 1080x1920), upright, without
   * chapters, location, creation time or any other tag. Only the first
   * picture and sound stream are kept, so data tracks (GPS) are dropped.
   * `limitSeconds` stops a file whose length the container doesn't tell.
   */
  async transcodeVideo(
    input: string,
    output: string,
    limitSeconds: number,
  ): Promise<void> {
    const scale =
      `scale=w='min(iw,if(gt(iw,ih),${VIDEO_LONG_SIDE},${VIDEO_SHORT_SIDE}))'` +
      `:h='min(ih,if(gt(iw,ih),${VIDEO_SHORT_SIDE},${VIDEO_LONG_SIDE}))'` +
      ":force_original_aspect_ratio=decrease:force_divisible_by=2";
    await run("ffmpeg", [
      ...BASE_FFMPEG,
      "-i",
      input,
      "-t",
      String(limitSeconds),
      "-map",
      "0:v:0",
      "-map",
      "0:a:0?",
      ...NO_METADATA,
      "-vf",
      scale,
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "23",
      "-pix_fmt",
      "yuv420p",
      "-profile:v",
      "high",
      // Drops the encoder's settings, which x264 writes as an SEI message.
      "-bsf:v",
      "filter_units=remove_types=6",
      "-c:a",
      "aac",
      "-b:a",
      "128k",
      "-ac",
      "2",
      "-movflags",
      "+faststart",
      "-f",
      "mp4",
      output,
    ], { timeoutSeconds: TOOL_TIMEOUT_SECONDS.video });
  }

  /** One picture of a video, as a PNG. */
  async extractFrame(
    input: string,
    output: string,
    atSeconds: number,
  ): Promise<void> {
    await run("ffmpeg", [
      ...BASE_FFMPEG,
      "-ss",
      atSeconds.toFixed(3),
      "-i",
      input,
      "-map",
      "0:v:0",
      "-frames:v",
      "1",
      ...NO_METADATA,
      "-f",
      "image2",
      "-c:v",
      "png",
      output,
    ], { timeoutSeconds: TOOL_TIMEOUT_SECONDS.image });
  }

  /**
   * AAC-LC, mono, 48 kbit/s in M4A, loudness normalised to EBU R128 (05 §3.4),
   * without tags or cover art.
   */
  async transcodeVoice(
    input: string,
    output: string,
    limitSeconds: number,
  ): Promise<void> {
    await run("ffmpeg", [
      ...BASE_FFMPEG,
      "-i",
      input,
      "-t",
      String(limitSeconds),
      "-vn",
      "-map",
      "0:a:0",
      ...NO_METADATA,
      "-af",
      "loudnorm=I=-16:TP=-1.5:LRA=11",
      "-ac",
      "1",
      "-ar",
      String(VOICE_SAMPLE_RATE),
      "-c:a",
      "aac",
      "-b:a",
      VOICE_BITRATE,
      "-movflags",
      "+faststart",
      "-f",
      "ipod",
      output,
    ], { timeoutSeconds: TOOL_TIMEOUT_SECONDS.audio });
  }

  /** Mono 16-bit samples of a sound, at a low rate, for the waveform. */
  async decodeSamples(path: string): Promise<Int16Array> {
    const bytes = await run("ffmpeg", [
      ...BASE_FFMPEG,
      "-i",
      path,
      "-vn",
      "-map",
      "0:a:0",
      "-ac",
      "1",
      "-ar",
      String(WAVEFORM_SAMPLE_RATE),
      "-f",
      "s16le",
      "-",
    ], { timeoutSeconds: TOOL_TIMEOUT_SECONDS.audio, stdout: true });
    const copy = bytes.slice(0, bytes.byteLength - (bytes.byteLength % 2));
    return new Int16Array(copy.buffer, copy.byteOffset, copy.byteLength / 2);
  }
}

const BASE_FFMPEG = ["-nostdin", "-hide_banner", "-loglevel", "error", "-y"];

/**
 * Nothing is copied from the input's tags or chapters. The bit-exact flags
 * keep ffmpeg from writing its own version and the time of writing.
 */
const NO_METADATA = [
  "-map_metadata",
  "-1",
  "-map_chapters",
  "-1",
  "-fflags",
  "+bitexact",
  "-flags:v",
  "+bitexact",
  "-flags:a",
  "+bitexact",
];
