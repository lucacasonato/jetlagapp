/** Fixed ports and development credentials of the local stack (05 §17.3). */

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

export const PORTS = {
  api: 8443,
  s3: 9443,
  mailpitUi: 8025,
  mailpitSmtp: 1025,
  /** Map pipeline container, published through the `s3` service (`compose.yaml`). */
  pipeline: 8090,
} as const;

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
  "https://localhost:5173",
  "https://localhost:4173",
  "https://localhost:6006",
  `https://localhost:${PORTS.api}`,
  "https://localhost",
] as const;
