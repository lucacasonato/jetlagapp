// The media worker of the local stack (05 §3.4 step 7): `workers/media` run
// with Deno, next to the api. It needs ffmpeg and libvips on the host. Without
// them the stack starts without the worker and says how to install them, and
// uploads stay `uploaded`.
import { LOCAL_DIR, PORTS, S3_CREDENTIALS, TLS, URLS } from "./config.ts";

/** Shared secret of the api and the local worker (at least 16 characters). */
export const MEDIA_WORKER_TOKEN = "jetlag-dev-media-worker-token";

export const MEDIA_WORKER_URL = `http://127.0.0.1:${PORTS.mediaWorker}`;

export const MEDIA_WORKER_WORK_DIR = `${LOCAL_DIR}/media-worker`;

/** The programs the worker runs, with a flag that makes each one exit 0. */
export const MEDIA_TOOLS: readonly (readonly [string, string])[] = [
  ["ffmpeg", "-version"],
  ["ffprobe", "-version"],
  ["vipsthumbnail", "--version"],
  ["vipsheader", "--version"],
];

/** Why a tool can't be used: not on `PATH`, or there but failing to run. */
export type ToolProblem = "missing" | "broken";

/** The media tools that can't be used, and why. Empty when all of them run. */
export async function checkMediaTools(
  probe: (tool: string, flag: string) => Promise<ToolProblem | null> =
    probeTool,
): Promise<Map<string, ToolProblem>> {
  const results = await Promise.all(
    MEDIA_TOOLS.map(async ([tool, flag]) =>
      [tool, await probe(tool, flag)] as const
    ),
  );
  const problems = new Map<string, ToolProblem>();
  for (const [tool, problem] of results) {
    if (problem !== null) problems.set(tool, problem);
  }
  return problems;
}

async function probeTool(
  tool: string,
  flag: string,
): Promise<ToolProblem | null> {
  try {
    const out = await new Deno.Command(tool, {
      args: [flag],
      stdin: "null",
      stdout: "null",
      stderr: "null",
    }).output();
    return out.success ? null : "broken";
  } catch (error) {
    return error instanceof Deno.errors.NotFound ? "missing" : "broken";
  }
}

/** What the stack prints when it starts without the worker. */
export function mediaToolsMessage(problems: Map<string, ToolProblem>): string {
  const named = (problem: ToolProblem) =>
    [...problems].filter(([, p]) => p === problem).map(([tool]) => tool);
  const missing = named("missing");
  const broken = named("broken");
  return [
    "media worker not started: it needs ffmpeg and libvips.",
    ...(missing.length > 0 ? [`  Not installed: ${missing.join(", ")}.`] : []),
    ...(broken.length > 0
      ? [
        `  Installed but failing to run: ${broken.join(", ")}. Run ` +
        `\`${broken[0]} --version\` to see why. After a Homebrew upgrade a ` +
        "library may be gone: `brew upgrade ffmpeg vips` relinks them.",
      ]
      : []),
    "  Voice messages, photos and videos stay `uploaded` and never become " +
    "ready.",
    "  Install them, then restart the stack:",
    "    macOS:          brew install ffmpeg vips",
    "    Debian/Ubuntu:  sudo apt-get install ffmpeg libvips-tools",
  ].join("\n");
}

/** Flags of `deno run` for the worker: only the four tools, only its scratch. */
export function mediaWorkerArgs(): string[] {
  return [
    "run",
    "--allow-net",
    "--allow-env",
    `--allow-read=${LOCAL_DIR}`,
    `--allow-write=${MEDIA_WORKER_WORK_DIR}`,
    `--allow-run=${MEDIA_TOOLS.map(([tool]) => tool).join(",")}`,
    "workers/media/src/main.ts",
  ];
}

export function mediaWorkerEnv(): Record<string, string> {
  return {
    HOST: "127.0.0.1",
    PORT: String(PORTS.mediaWorker),
    MEDIA_WORKER_TOKEN,
    S3_ENDPOINT: URLS.s3,
    S3_BUCKET: "media",
    S3_REGION: S3_CREDENTIALS.region,
    S3_ACCESS_KEY_ID: S3_CREDENTIALS.accessKeyId,
    S3_SECRET_ACCESS_KEY: S3_CREDENTIALS.secretAccessKey,
    S3_CA_FILE: TLS.ca,
    WORK_DIR: MEDIA_WORKER_WORK_DIR,
    // Two at once, like the api's processor, so a video doesn't hold up a
    // voice message.
    CONCURRENCY: "2",
  };
}
