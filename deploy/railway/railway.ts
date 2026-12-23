// Railway IaC for project `jetlagapp` (05 §10.2, §10.3, §10.5).
//
// One file describes both environments. Run it against the linked environment:
//
//   railway link --project jetlagapp --environment staging
//   railway config plan --file deploy/railway/railway.ts
//
// Deferred (not in this file yet):
//   media-worker, map-pipeline, catalog-sync, transit-router: no code yet.
//   web, apex, gallery Websites: wait for CLI-01 and the web app.
//   TODO(PLAT-07): volume backup schedules, Litestream, off-Railway copy.
//   Monitors, webhooks and dashboard panels (PLAT-08) are not in the IaC
//   schema. `deploy/railway/observability.md` lists them and how they were made.
//   Custom domains: no domain is bought yet. Staging uses its Railway domain.
import {
  bucket,
  defineRailway,
  github,
  project,
  service,
  volume,
} from "railway/iac";

const REPO = "lucacasonato/jetlagapp";

// Buckets from 05 §10.2. All are private. Region `ams` is EU West.
const BUCKETS = ["media", "maps", "app-bundles", "backups", "symbols"];

export default defineRailway((ctx) => {
  const staging = ctx.isEnvironment("staging");
  const production = ctx.isEnvironment("production");
  if (!staging && !production) {
    throw new Error("Link the staging or production environment first.");
  }

  const api = service("api", {
    // Only staging builds from GitHub. Production deploys come later, from the
    // `server-v*` tag flow with manual approval (05 §10.6), so it has no source.
    ...(staging ? { source: github(REPO, { branch: "main" }) } : {}),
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
    regions: { "europe-west4-drams3a": 1 },
    volumeMounts: {
      "/data": volume("data", {
        sizeMB: production ? 20480 : 1024,
        region: "europe-west4-drams3a",
      }),
    },
    env: {
      APP_ENV: production ? "production" : "staging",
      PORT: "8080",
      LOG_LEVEL: "info",
      BLOB_DIR: "/data/blobs",
      RAILWAY_DEPLOYMENT_DRAINING_SECONDS: "30",
      // Deno's OTel export. The Dockerfile also sets OTEL_DENO at build time,
      // which is what a compiled binary reads. stdout is already Railway logs.
      OTEL_DENO: "true",
      OTEL_DENO_CONSOLE: "ignore",
      // Drivers. Staging runs the local drivers that SRV-01 accepts outside
      // production, because the real drivers don't exist yet. Production sets
      // none: it refuses to start until they do.
      // TODO(SRV-*): switch to real drivers as they land.
      ...(staging
        ? {
          IDP: "dev",
          PUSH: "local",
          MAIL: "memory",
          CLOCK: "system",
          BLOB: "fs",
        }
        : {}),
    },
  });

  return project("jetlagapp", {
    resources: [api, ...BUCKETS.map((name) => bucket(name, { region: "ams" }))],
  });
});
