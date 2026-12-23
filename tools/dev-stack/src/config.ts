/** Ports and development credentials of the local stack (05 §17.3). */

/** Repository root. */
export const ROOT = new URL("../../../", import.meta.url).pathname;

export const COMPOSE_FILE = `${ROOT}compose.yaml`;
export const LOCAL_DIR = `${ROOT}.local`;
export const TLS_DIR = `${LOCAL_DIR}/tls`;
export const TLS = {
  cert: `${TLS_DIR}/cert.pem`,
  key: `${TLS_DIR}/key.pem`,
  /** Copy of the mkcert root CA, for clients that verify the local certificate. */
  ca: `${TLS_DIR}/rootCA.pem`,
} as const;

/** Unit tests run without env access; they use the default ports. */
function readEnv(name: string): string | undefined {
  try {
    return Deno.env.get(name);
  } catch (error) {
    if (error instanceof Deno.errors.NotCapable) return undefined;
    throw error;
  }
}

/**
 * `JETLAG_PORT_OFFSET` moves every port and the compose project, so a second
 * stack (the E2E one, `pnpm e2e:web`) runs next to a development stack. The
 * native shells are built for the default ports, so devices need offset 0.
 */
export const PORT_OFFSET = Number(readEnv("JETLAG_PORT_OFFSET") ?? 0);
if (!Number.isInteger(PORT_OFFSET) || PORT_OFFSET < 0 || PORT_OFFSET > 40000) {
  throw new Error("JETLAG_PORT_OFFSET must be an integer from 0 to 40000");
}

/** Every port of a stack started with `JETLAG_PORT_OFFSET=<offset>`. */
export function portsFor(offset: number) {
  return {
    api: 8443 + offset,
    s3: 9443 + offset,
    mailpitUi: 8025 + offset,
    mailpitSmtp: 1025 + offset,
    /** Map pipeline container, published through the `s3` service (`compose.yaml`). */
    pipeline: 8090 + offset,
    webDev: 5173 + offset,
    webPreview: 4173 + offset,
    gallery: 6006 + offset,
    otel: 3000 + offset,
  } as const;
}

export const PORTS = portsFor(PORT_OFFSET);

/** Compose project name and the host ports that `compose.yaml` publishes. */
export function composeEnvFor(offset: number): Record<string, string> {
  const ports = portsFor(offset);
  return {
    COMPOSE_PROJECT_NAME: offset === 0 ? "jetlag-dev" : `jetlag-dev-${offset}`,
    JETLAG_PORT_S3: String(ports.s3),
    JETLAG_PORT_PIPELINE: String(ports.pipeline),
    JETLAG_PORT_MAILPIT_UI: String(ports.mailpitUi),
    JETLAG_PORT_MAILPIT_SMTP: String(ports.mailpitSmtp),
  };
}

export const COMPOSE_ENV = composeEnvFor(PORT_OFFSET);

/**
 * Ports the Android emulator reaches through `adb reverse`, so that
 * `localhost:<port>` inside it is the host (05 §17.3). Not the map pipeline,
 * which only the api talks to.
 */
export const REVERSE_PORTS: readonly number[] = [
  PORTS.api,
  PORTS.s3,
  PORTS.mailpitUi,
  PORTS.mailpitSmtp,
  PORTS.webDev,
  PORTS.webPreview,
  PORTS.gallery,
  PORTS.otel,
];

/** Name of the simulator and emulator that `--ios`, `--android` and `--all` use. */
export const DEVICE_NAME = "jetlag-dev";
/** Console port of the emulator, away from the default 5554 so other emulators don't clash. */
export const EMULATOR_PORT = 5580;
/** Must match `apps/native/capacitor.config.ts`. */
export const APP_ID = "dev.lcas.jetlagapp";

export const NATIVE = {
  iosBuildScript: `${ROOT}apps/native/scripts/build-ios.sh`,
  androidBuildScript: `${ROOT}apps/native/scripts/build-android.sh`,
  iosApp: `${ROOT}apps/ios/build/Build/Products/Debug-iphonesimulator/App.app`,
  androidApk: `${ROOT}apps/android/app/build/outputs/apk/debug/app-debug.apk`,
  logDir: `${LOCAL_DIR}/logs`,
} as const;

export const GPX_DIR = `${ROOT}packages/fixtures/gpx`;

export const URLS = {
  api: `https://localhost:${PORTS.api}`,
  s3: `https://localhost:${PORTS.s3}`,
  mailpit: `http://localhost:${PORTS.mailpitUi}`,
  pipeline: `http://localhost:${PORTS.pipeline}`,
} as const;

/** Must match `PIPELINE_TOKEN` of the `map-pipeline` service in `compose.yaml`. */
export const PIPELINE_TOKEN = "jetlag-dev-pipeline-token";

/** Must match the flags of the `s3` service in `compose.yaml`. */
export const S3_CREDENTIALS = {
  accessKeyId: "jetlag-dev",
  secretAccessKey: "jetlag-dev-secret",
  region: "us-east-1",
} as const;

/** Buckets from 05 §3.4. */
export const BUCKETS = [
  "media",
  "maps",
  "app-bundles",
  "backups",
  "symbols",
] as const;

/** Buckets that clients read or write directly and so need CORS rules. */
export const CORS_BUCKETS: readonly string[] = ["media", "maps", "app-bundles"];

/**
 * Origins of the web app (Vite dev, preview), the gallery, the api and the
 * Android WebView (`https://localhost`).
 */
export const APP_ORIGINS = [
  `https://localhost:${PORTS.webDev}`,
  `https://localhost:${PORTS.webPreview}`,
  `https://localhost:${PORTS.gallery}`,
  `https://localhost:${PORTS.api}`,
  "https://localhost",
] as const;
