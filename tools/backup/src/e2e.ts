// End-to-end check of the backup chain against the local S3 (`pnpm dev:stack`
// or `docker compose up s3`) and a real `litestream` binary:
//
//   deno task backup:e2e
//
// It replicates a migrated database with Litestream while writing to it,
// restores it into a scratch directory and compares state hashes (the restore
// drill), then runs the nightly job and restores the encrypted off-site copy.
// Not part of `deno task check:test`: it needs Docker and the Litestream
// binary (`LITESTREAM_BIN`, default `litestream` on PATH).
import { newKeyPair } from "./age.ts";
import { offsiteDrill, restoreDrill } from "./drill.ts";
import { LitestreamRestorer } from "./litestream.ts";
import { stateHash } from "./state-hash.ts";
import { S3Store } from "./store.ts";
import { appendEvents, createMainDb } from "./testing.ts";
import { ephemeralMigrations, openMigrated } from "@jetlag/server/db";

const ROOT = new URL("../../../", import.meta.url).pathname;
const CA = `${ROOT}.local/tls/rootCA.pem`;
const ENDPOINT = "https://localhost:9443";
const CREDENTIALS = {
  accessKeyId: "jetlag-dev",
  secretAccessKey: "jetlag-dev-secret",
  region: "us-east-1",
};
const LITESTREAM_BUCKET = "backups-e2e";
const OFFSITE_BUCKET = "offsite-e2e";
const LITESTREAM = Deno.env.get("LITESTREAM_BIN") ?? "litestream";
const CONFIG = `${ROOT}deploy/railway/litestream.yml`;

const step = (message: string) => console.log(`\n== ${message}`);
const assert = (condition: boolean, message: string) => {
  if (!condition) throw new Error(`FAILED: ${message}`);
};

const ca = await Deno.readTextFile(CA);
const bucket = (name: string) =>
  new S3Store({ endpoint: ENDPOINT, bucket: name, caCert: ca, ...CREDENTIALS });

step("buckets");
const replicaStore = bucket(LITESTREAM_BUCKET);
const offsiteStore = bucket(OFFSITE_BUCKET);
for (const store of [replicaStore, offsiteStore]) {
  await store.createBucket();
  for (const key of await store.list("")) await store.delete(key);
}

const work = await Deno.makeTempDir({ prefix: "jetlag-backup-e2e-" });
const dataDir = `${work}/data`;
await Deno.mkdir(dataDir);

const env = {
  DATA_DIR: dataDir,
  LITESTREAM_ENDPOINT: ENDPOINT,
  LITESTREAM_BUCKET: LITESTREAM_BUCKET,
  LITESTREAM_REGION: CREDENTIALS.region,
  LITESTREAM_ACCESS_KEY_ID: CREDENTIALS.accessKeyId,
  LITESTREAM_SECRET_ACCESS_KEY: CREDENTIALS.secretAccessKey,
  LITESTREAM_FORCE_PATH_STYLE: "true",
  LITESTREAM_BIN: LITESTREAM,
  LITESTREAM_CONFIG: CONFIG,
  SSL_CERT_FILE: CA,
};

let replicate: Deno.ChildProcess | undefined;
try {
  step("create and seed main.db and ephemeral.db");
  const main = createMainDb(`${dataDir}/main.db`, 40);
  openMigrated(`${dataDir}/ephemeral.db`, ephemeralMigrations).db.close();

  step("start litestream replicate");
  replicate = new Deno.Command(LITESTREAM, {
    args: ["replicate", "-config", CONFIG],
    env,
    stdout: "null",
    stderr: "piped",
  }).spawn();
  await new Promise((resolve) => setTimeout(resolve, 3000));

  step("write while replicating");
  for (let i = 0; i < 5; i++) {
    appendEvents(main, "gam_1", 20);
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  main.close();
  const live = stateHash(`${dataDir}/main.db`);
  console.log(`live main.db: ${live.hash} (${live.tables.game_events} events)`);

  step("restore drill from the Litestream replica");
  const restorer = new LitestreamRestorer({
    bin: LITESTREAM,
    config: CONFIG,
    dataDir,
  });
  // The restore reads from the bucket, so the child needs the CA and keys.
  for (const [key, value] of Object.entries(env)) Deno.env.set(key, value);
  const report = await restoreDrill({
    scratchDir: `${work}/restore`,
    names: ["main", "ephemeral"],
    restorer,
    liveDir: dataDir,
    wait: Temporal.Duration.from({ seconds: 30 }),
  });
  for (const db of report.databases) {
    console.log(`${db.name}: ${db.hash} expected ${db.expected}`);
  }
  assert(report.failures.length === 0, report.failures.join("; "));
  assert(report.databases[0].hash === live.hash, "main hash matches live");

  step("nightly job (drill, then encrypted off-site copy)");
  const { identity, recipient } = await newKeyPair();
  const identityFile = `${work}/age.key`;
  await Deno.writeTextFile(identityFile, identity + "\n");
  const offsiteEnv = {
    OFFSITE_S3_ENDPOINT: ENDPOINT,
    OFFSITE_S3_BUCKET: OFFSITE_BUCKET,
    OFFSITE_S3_REGION: CREDENTIALS.region,
    OFFSITE_S3_ACCESS_KEY_ID: CREDENTIALS.accessKeyId,
    OFFSITE_S3_SECRET_ACCESS_KEY: CREDENTIALS.secretAccessKey,
    OFFSITE_S3_CA_FILE: CA,
    OFFSITE_S3_PREFIX: "e2e/",
    OFFSITE_AGE_RECIPIENTS: recipient,
    AGE_IDENTITY_FILE: identityFile,
    APP_ENV: "staging",
  };
  const cli = (...args: string[]) =>
    new Deno.Command(Deno.execPath(), {
      args: ["run", "-A", `${ROOT}tools/backup/src/main.ts`, ...args],
      env: { ...env, ...offsiteEnv },
    }).output();
  const nightly = await cli("nightly");
  console.log(new TextDecoder().decode(nightly.stdout));
  console.error(new TextDecoder().decode(nightly.stderr));
  assert(nightly.success, "nightly job exits 0");
  const keys = await offsiteStore.list("e2e/");
  assert(keys.length === 2, `two off-site objects, got ${keys.join(", ")}`);

  step("restore the off-site copy and compare");
  const offsite = await offsiteDrill({
    scratchDir: `${work}/offsite-restore`,
    store: offsiteStore,
    prefix: "e2e/",
    name: "main",
    identity,
  });
  assert(offsite.failures.length === 0, offsite.failures.join("; "));
  assert(offsite.databases[0].hash === live.hash, "off-site hash is live hash");

  const viaCli = await cli("drill", "--offsite");
  console.log(new TextDecoder().decode(viaCli.stdout));
  assert(viaCli.success, "drill --offsite exits 0");

  step("a wrong hash fails the drill");
  const wrong = await cli("drill", "--expect", `main=${"0".repeat(64)}`);
  assert(!wrong.success, "drill with a wrong hash exits non-zero");

  console.log("\nAll checks passed.");
} finally {
  try {
    replicate?.kill("SIGTERM");
    await replicate?.status;
  } catch { /* already gone */ }
  replicaStore.close();
  offsiteStore.close();
  await Deno.remove(work, { recursive: true }).catch(() => {});
}
