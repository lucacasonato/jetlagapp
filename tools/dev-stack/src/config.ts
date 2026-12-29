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
    /** The media worker (`workers/media`), which only the api talks to. */
    mediaWorker: 8092 + offset,
    webDev: 5173 + offset,
    webPreview: 4173 + offset,
    gallery: 6006 + offset,
    otel: 3000 + offset,
    /** The dev OIDC issuer for Apple and Google sign-in (05 §17.4). */
    devIdp: 8444 + offset,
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
 * S3 and Mailpit that something else already runs, for CI jobs that run in a
 * container and get them as `services:` containers (no Docker inside). Those
 * services are not started or stopped by the stack, and are not tailed.
 * `JETLAG_S3_ENDPOINT` is the bucket server's URL (plain http there, since a
 * service container can't get the mkcert certificate before the job starts).
 * `JETLAG_MAILPIT_URL` and `JETLAG_MAILPIT_SMTP` (`host:port`) go together.
 */
export interface ExternalServices {
  s3?: string;
  mailpit?: { url: string; smtpHost: string; smtpPort: number };
}

export function externalServicesFrom(
  env: (name: string) => string | undefined,
): ExternalServices {
  const s3 = env("JETLAG_S3_ENDPOINT") || undefined;
  const url = env("JETLAG_MAILPIT_URL") || undefined;
  const smtp = env("JETLAG_MAILPIT_SMTP") || undefined;
  for (
    const [name, value] of [["JETLAG_S3_ENDPOINT", s3], [
      "JETLAG_MAILPIT_URL",
      url,
    ]] as const
  ) {
    if (value !== undefined && !/^https?:\/\/[^/]+\/?$/.test(value)) {
      throw new Error(`${name} must be an http(s) URL without a path`);
    }
  }
  if ((url === undefined) !== (smtp === undefined)) {
    throw new Error(
      "JETLAG_MAILPIT_URL and JETLAG_MAILPIT_SMTP must be set together",
    );
  }
  let mailpit: ExternalServices["mailpit"];
  if (url !== undefined && smtp !== undefined) {
    const match = /^([^:\s]+):(\d{1,5})$/.exec(smtp);
    if (!match) throw new Error("JETLAG_MAILPIT_SMTP must be host:port");
    mailpit = {
      url: url.replace(/\/$/, ""),
      smtpHost: match[1]!,
      smtpPort: Number(match[2]),
    };
  }
  return {
    ...(s3 === undefined ? {} : { s3: s3.replace(/\/$/, "") }),
    ...(mailpit === undefined ? {} : { mailpit }),
  };
}

export const EXTERNAL = externalServicesFrom(readEnv);

/** Compose services this stack starts itself (the others are `EXTERNAL`). */
export function managedServices(
  external: ExternalServices = EXTERNAL,
): ("s3" | "mailpit")[] {
  return [
    ...(external.s3 === undefined ? ["s3" as const] : []),
    ...(external.mailpit === undefined ? ["mailpit" as const] : []),
  ];
}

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
  PORTS.devIdp,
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
  /** The origin of the bucket, as the api, the apps and the browsers reach it. */
  s3: `https://localhost:${PORTS.s3}`,
  mailpit: EXTERNAL.mailpit?.url ?? `http://localhost:${PORTS.mailpitUi}`,
  pipeline: `http://localhost:${PORTS.pipeline}`,
  devIdp: `http://localhost:${PORTS.devIdp}`,
} as const;

/** Where the api sends mail (SMTP). */
export const SMTP = {
  host: EXTERNAL.mailpit?.smtpHost ?? "localhost",
  port: EXTERNAL.mailpit?.smtpPort ?? PORTS.mailpitSmtp,
} as const;

/** Must match `PIPELINE_TOKEN` of the `map-pipeline` service in `compose.yaml`. */
export const PIPELINE_TOKEN = "jetlag-dev-pipeline-token";

/**
 * A map pipeline that runs outside the stack (`JETLAG_MAP_PIPELINE_URL`):
 * the e2e suites' fixture pipeline, which answers every build with the
 * Monaco fixture. It takes `PIPELINE_TOKEN`. `--pipeline` wins over it.
 */
export const EXTERNAL_PIPELINE: string | undefined =
  readEnv("JETLAG_MAP_PIPELINE_URL") || undefined;

/**
 * Where the api's place search asks (`JETLAG_PLACE_SEARCH_URL`): the e2e
 * suites' stub Nominatim. Unset: the api asks Nominatim's public instance.
 */
export const PLACE_SEARCH: string | undefined =
  readEnv("JETLAG_PLACE_SEARCH_URL") || undefined;

/**
 * Where the api finds Geofabrik's index and extract sizes, to pick a map's
 * region (`JETLAG_GEOFABRIK_URL`): the e2e stub. Unset: Geofabrik.
 */
export const GEOFABRIK: string | undefined = readEnv("JETLAG_GEOFABRIK_URL") ||
  undefined;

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

/**
 * Origins the api accepts the web refresh cookie from (`WEB_ORIGINS`, the CSRF
 * check of 05 §5.6): the web app's dev and preview servers. The first is the
 * origin of invite and sign-in links. They move with `JETLAG_PORT_OFFSET`, so
 * the e2e suites' own web app can sign in.
 */
export const WEB_ORIGINS = [
  `https://localhost:${PORTS.webDev}`,
  `https://localhost:${PORTS.webPreview}`,
  `http://localhost:${PORTS.webDev}`,
  `http://localhost:${PORTS.webPreview}`,
].join(",");
