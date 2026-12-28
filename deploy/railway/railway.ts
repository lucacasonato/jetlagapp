// Railway IaC for project `jetlagapp` (05 §10.2, §10.3, §10.5).
//
// One file describes both environments. Run it against the linked environment:
//
//   railway link --project jetlagapp --environment staging
//   railway config plan --file deploy/railway/railway.ts
//
// Deferred (not in this file yet):
//   media-worker, map-pipeline, catalog-sync, transit-router: no code yet.
//   web, apex, gallery Websites: not in this file yet. The web app is built
//   (apps/web); apps/web/README.md has the steps to create its Website.
//   TODO(PLAN Q21): the off-Railway backup target (OFFSITE_* on `backup`).
//   Monitors, webhooks and dashboard panels (PLAT-08) are not in the IaC
//   schema. `deploy/railway/observability.md` lists them and how they were made.
//   CI_OIDC_AUDIENCE and CI_OIDC_GRANTS on `api`: how the deploy gate and the
//   release workflow prove themselves with GitHub OIDC tokens (SEC-07,
//   `docs/ci-auth.md`). Not secret; set by hand per environment. Also set the
//   GitHub variables STAGING_API_URL and CI_OIDC_AUDIENCE. The old DEPLOY_TOKEN
//   (and the GitHub secrets STAGING_DEPLOY_TOKEN and RELEASE_API_TOKEN) are not
//   read any more: the product owner deletes them after the cutover.
//   Mail: `MAIL=brevo` in both environments. BREVO_API_KEY (sealed) and
//   MAIL_FROM are set by hand per environment, and `api` refuses to start
//   without them: set them before applying this file. Steps:
//   `deploy/railway/mail.md`.
//   Custom domains: no domain is bought yet. Staging uses its Railway domain.
import {
  bucket,
  defineRailway,
  github,
  preserve,
  project,
  ref,
  service,
  volume,
} from "railway/iac";

const REPO = "lucacasonato/jetlagapp";

// Buckets from 05 §10.2. All are private. Region `ams` is EU West.
const BUCKETS = ["media", "maps", "app-bundles", "backups", "symbols"];

// Litestream settings for deploy/railway/litestream.yml. Railway Buckets use
// virtual-hosted addressing. `api` and `backup` use the bucket's own
// credentials.
// TODO(PLAT-07 follow-up): give `backup` the bucket's read-only credentials
// (READ_ONLY_ACCESS_KEY_ID). Creating them touches every environment of the
// bucket, so the product owner decides when (see tools/backup/README.md).
const backupsBucket = bucket("backups", { region: "ams" });
// The `maps` bucket is where the map pipeline publishes versions and the api
// reads them (the geo engine, publishing). Its own credentials, host-style.
const mapsBucket = bucket("maps", { region: "ams" });
const mapsEnv = {
  MAPS_S3_ENDPOINT: ref(mapsBucket, "ENDPOINT"),
  MAPS_S3_BUCKET: ref(mapsBucket, "BUCKET"),
  MAPS_S3_REGION: ref(mapsBucket, "REGION"),
  MAPS_S3_ACCESS_KEY_ID: ref(mapsBucket, "ACCESS_KEY_ID"),
  MAPS_S3_SECRET_ACCESS_KEY: ref(mapsBucket, "SECRET_ACCESS_KEY"),
  MAPS_S3_ADDRESSING: "virtual",
};
// The `media` bucket takes the uploads of chat and answers (05 §3.4).
const mediaBucket = bucket("media", { region: "ams" });
// Pages upload to the bucket and read from it with presigned URLs, so the
// bucket answers CORS for the web app and the shells' web views: iOS is
// `capacitor://localhost`, Android `https://localhost`. The web bridge reads
// a part's ETag, so it is exposed. Without these rules a browser blocks every
// upload, and the shells' native uploads are not affected.
function mediaBucketFor(webOrigins: readonly string[]) {
  return bucket("media", {
    region: "ams",
    corsRules: [{
      origins: [...webOrigins, "capacitor://localhost", "https://localhost"],
      methods: ["GET", "HEAD", "PUT"],
      allowedHeaders: ["*"],
      exposedHeaders: ["ETag"],
      maxAgeSeconds: 3600,
    }],
  });
}
/** The origins of the web app, as in `WEB_ORIGINS` of each environment. */
const WEB_ORIGINS = {
  staging: [
    "https://staging.hideandseek.lcas.dev",
    "https://web-staging-e17370c3.up.railway.app",
  ],
  production: ["https://hideandseek.lcas.dev"],
};
const mediaEnv = {
  S3_ENDPOINT: ref(mediaBucket, "ENDPOINT"),
  S3_BUCKET: ref(mediaBucket, "BUCKET"),
  S3_REGION: ref(mediaBucket, "REGION"),
  S3_ACCESS_KEY_ID: ref(mediaBucket, "ACCESS_KEY_ID"),
  S3_SECRET_ACCESS_KEY: ref(mediaBucket, "SECRET_ACCESS_KEY"),
  S3_ADDRESSING: "virtual",
};
const litestreamEnv = {
  LITESTREAM_ENDPOINT: ref(backupsBucket, "ENDPOINT"),
  LITESTREAM_BUCKET: ref(backupsBucket, "BUCKET"),
  LITESTREAM_REGION: ref(backupsBucket, "REGION"),
  LITESTREAM_ACCESS_KEY_ID: ref(backupsBucket, "ACCESS_KEY_ID"),
  LITESTREAM_SECRET_ACCESS_KEY: ref(backupsBucket, "SECRET_ACCESS_KEY"),
  LITESTREAM_FORCE_PATH_STYLE: "false",
};

export default defineRailway((ctx) => {
  const staging = ctx.isEnvironment("staging");
  const production = ctx.isEnvironment("production");
  if (!staging && !production) {
    throw new Error("Link the staging or production environment first.");
  }

  const api = service("api", {
    // Only staging builds from GitHub. Production deploys come later, from the
    // `server-v*` tag flow with manual approval (05 §10.6), so it has no source.
    ...(staging
      ? {
        // `checkSuites` makes Railway wait for every GitHub Actions workflow
        // of the commit, including `staging-deploy-gate` (05 §10.4).
        source: github(REPO, { branch: "main", checkSuites: true }),
      }
      : {}),
    build: {
      builder: "DOCKERFILE",
      dockerfilePath: "deploy/railway/api.Dockerfile",
    },
    deploy: {
      healthcheckPath: "/readyz",
      healthcheckTimeout: 120,
      restartPolicyType: "ON_FAILURE",
      restartPolicyMaxRetries: 10,
      drainingSeconds: 30,
    },
    // Railway injects OTEL_EXPORTER_OTLP_* on the next deploy (05 §9.1).
    tracing: { enabled: true },
    // The CDN stays off for `api` (05 §10.1, §13 S4): it would cache API
    // responses at a global edge. `{ enabled: false }` plans the same as
    // omitting the block, so this is no drift. `iac_test.ts` fails if it
    // changes.
    cdn: { enabled: false },
    regions: { "europe-west4-drams3a": 1 },
    volumeMounts: {
      "/data": {
        ...volume("data", {
          sizeMB: production ? 20480 : 1024,
          region: "europe-west4-drams3a",
        }),
        // Railway volume backups, the second layer of 05 §3.1: daily (kept
        // 6 days), weekly (27 days) and monthly (89 days).
        backupSchedules: ["DAILY", "WEEKLY", "MONTHLY"],
      },
    },
    env: {
      APP_ENV: production ? "production" : "staging",
      PORT: "8080",
      LOG_LEVEL: "info",
      BLOB_DIR: "/data/blobs",
      DATA_DIR: "/data",
      ...litestreamEnv,
      ...mapsEnv,
      ...mediaEnv,
      RAILWAY_DEPLOYMENT_DRAINING_SECONDS: "30",
      // Deno's OTel export. The Dockerfile also sets OTEL_DENO at build time,
      // which is what a compiled binary reads. stdout is already Railway logs.
      OTEL_DENO: "true",
      OTEL_DENO_CONSOLE: "ignore",
      // Drivers. Staging runs the local drivers that SRV-01 accepts outside
      // production, because the real drivers don't exist yet. Production sets
      // none of those: it refuses to start until they do.
      // TODO(SRV-*): switch to real drivers as they land.
      ...(staging
        ? {
          IDP: "dev",
          PUSH: "local",
          CLOCK: "system",
          BLOB: "fs",
        }
        : {}),
      // Mail goes through Brevo in both environments (deploy/railway/mail.md).
      // BREVO_API_KEY and MAIL_FROM are set by hand, not here.
      MAIL: "brevo",
      // Set by hand, never in this file. `preserve()` keeps the live value
      // and lets `railway config plan` pass; it cannot say "sealed", so the
      // secrets are sealed in the dashboard (deploy/railway/iac-drift.md).
      // `iac_test.ts` fails on a secret-like variable that is not
      // `preserve()`, a reference or sealed.
      DEPLOY_TOKEN: preserve(),
      BREVO_API_KEY: preserve(),
      MAIL_FROM: preserve(),
    },
  });

  // Nightly job (05 §10.7). It restores the Litestream replicas into its own
  // scratch disk, checks them, and sends an age-encrypted copy of main.db to
  // the off-Railway store. It has no volume, so it never touches `api`'s disk.
  // Same image as `api`, different start command.
  //
  // TODO(PLAN Q21): the off-Railway provider isn't chosen. Until OFFSITE_*
  // (tools/backup/README.md) are set, the job still runs the restore check;
  // in production it then exits 1 so the missing copy shows up as a failure.
  const backup = service("backup", {
    ...(staging ? { source: github(REPO, { branch: "main" }) } : {}),
    build: {
      builder: "DOCKERFILE",
      dockerfilePath: "deploy/railway/api.Dockerfile",
    },
    deploy: {
      startCommand: "/app/jetlag-backup nightly",
      cronSchedule: "30 2 * * *",
      restartPolicyType: "NEVER",
    },
    regions: { "europe-west4-drams3a": 1 },
    env: {
      APP_ENV: production ? "production" : "staging",
      DATA_DIR: "/data",
      ...litestreamEnv,
    },
  });

  return project("jetlagapp", {
    resources: [
      api,
      backup,
      ...BUCKETS.map((name) =>
        name === "backups"
          ? backupsBucket
          : name === "maps"
          ? mapsBucket
          : name === "media"
          ? mediaBucketFor(WEB_ORIGINS[staging ? "staging" : "production"])
          : bucket(name, { region: "ams" })
      ),
    ],
  });
});
