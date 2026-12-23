// Helpers for tests that need ffmpeg and libvips. Without working tools the
// tests are skipped, except in CI (`CI` is set), where they fail instead:
// a skipped test must not look like a passing one there.
import { assert } from "@std/assert";
import { MediaTools, toolsAvailable } from "./tools.ts";

export const toolsReady = await toolsAvailable();

function inCi(): boolean {
  try {
    return Deno.env.get("CI") !== undefined;
  } catch {
    return false;
  }
}

if (!toolsReady && !inCi()) {
  console.warn(
    "ffmpeg or libvips is missing or broken: the media worker tests are skipped.",
  );
}

/** A test that needs the tools. */
export function toolTest(name: string, fn: () => Promise<void>): void {
  Deno.test({ name, ignore: !toolsReady && !inCi(), fn });
}

Deno.test({
  name: "media worker: ffmpeg and libvips are installed",
  ignore: !inCi(),
  fn() {
    assert(
      toolsReady,
      "ffmpeg, ffprobe, vipsthumbnail and vipsheader must run",
    );
  },
});

export const tools = new MediaTools();

/** Runs a command and returns its stdout. Throws if it fails. */
export async function exec(cmd: string, args: string[]): Promise<string> {
  const out = await new Deno.Command(cmd, {
    args,
    stdin: "null",
    stdout: "piped",
    stderr: "piped",
  }).output();
  if (!out.success) {
    throw new Error(
      `${cmd} failed: ${new TextDecoder().decode(out.stderr).slice(-300)}`,
    );
  }
  return new TextDecoder().decode(out.stdout);
}

export async function withTempDir<T>(
  fn: (dir: string) => Promise<T>,
): Promise<T> {
  const dir = await Deno.makeTempDir({ prefix: "media-test-" });
  try {
    return await fn(dir);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}

/** Every metadata field libvips can read from a file, one per line. */
export const imageFields = (path: string) => exec("vipsheader", ["-a", path]);

export interface ProbedFile {
  format: { tags?: Record<string, string>; format_name: string };
  streams: {
    codec_type: string;
    codec_name: string;
    profile?: string;
    channels?: number;
    sample_rate?: string;
    bit_rate?: string;
    width?: number;
    height?: number;
    tags?: Record<string, string>;
    side_data_list?: unknown[];
  }[];
}

export async function ffprobeJson(path: string): Promise<ProbedFile> {
  return JSON.parse(
    await exec("ffprobe", [
      "-v",
      "error",
      "-print_format",
      "json",
      "-show_format",
      "-show_streams",
      path,
    ]),
  );
}

/** Makes a media file with ffmpeg. */
export async function ffmpegMake(
  output: string,
  args: string[],
): Promise<void> {
  await exec("ffmpeg", [
    "-nostdin",
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    ...args,
    output,
  ]);
}
