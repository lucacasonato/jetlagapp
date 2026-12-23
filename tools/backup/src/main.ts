import { parseArgs } from "node:util";
import { newKeyPair } from "./age.ts";
import { parseOffsiteConfig } from "./config.ts";
import type { OffsiteConfig } from "./config.ts";
import { offsiteDrill, restoreDrill } from "./drill.ts";
import type { DrillReport } from "./drill.ts";
import { LitestreamRestorer } from "./litestream.ts";
import { offsiteBackup } from "./offsite.ts";
import { stateHash } from "./state-hash.ts";
import { S3Store } from "./store.ts";

const USAGE = `jetlag-backup <command>

  hash <db>          Print the state hash of a SQLite file.
  keygen             Print a new age identity and recipient.
  drill              Restore the Litestream replicas into a scratch directory,
                     check them and compare state hashes.
      --live-dir DIR      compare with the live files in DIR
      --expect NAME=HASH  compare with a hash (repeatable)
      --wait SECONDS      retry a mismatch this long (replication lag)
      --scratch DIR       restore here instead of a temp directory
      --keep              keep the restored files
      --offsite           restore the newest off-site copy instead
                          (needs AGE_IDENTITY_FILE and the OFFSITE_* variables)
  offsite            Snapshot a database with VACUUM INTO, encrypt it with
                     age and upload it. --source FILE --name main
  nightly            The Railway cron job: drill, then offsite for main.db.

Environment: LITESTREAM_* (see deploy/railway/litestream.yml), DATA_DIR,
LITESTREAM_BIN, LITESTREAM_CONFIG, OFFSITE_* (see tools/backup/README.md).
`;

const NAMES = ["main", "ephemeral"] as const;

function log(message: string): void {
  console.log(`[backup] ${message}`);
}

function restorerFromEnv(): LitestreamRestorer {
  const env = Deno.env.toObject();
  return new LitestreamRestorer({
    bin: env.LITESTREAM_BIN ?? "litestream",
    config: env.LITESTREAM_CONFIG ?? "/etc/litestream.yml",
    dataDir: env.DATA_DIR ?? "/data",
  });
}

function storeFor(config: OffsiteConfig): S3Store {
  return new S3Store({
    endpoint: config.endpoint,
    bucket: config.bucket,
    region: config.region,
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
    pathStyle: config.pathStyle,
    caCert: config.caFile ? Deno.readTextFileSync(config.caFile) : undefined,
  });
}

function print(report: DrillReport): void {
  for (const db of report.databases) {
    const migrated = db.migrationsApplied.length > 0
      ? ` (+${db.migrationsApplied.length} migration(s) from this build)`
      : "";
    const compared = db.expected === undefined
      ? "no comparison"
      : db.expected === db.hash
      ? "matches expected"
      : "DIFFERS from expected";
    log(
      `${db.name}: schema v${db.userVersion}${migrated}, hash ${db.hash}, ${compared}`,
    );
    for (const [table, rows] of Object.entries(db.tables)) {
      if (rows > 0) log(`  ${table}: ${rows} row(s)`);
    }
  }
  for (const failure of report.failures) log(`FAILED: ${failure}`);
}

async function withScratch<T>(
  directory: string | undefined,
  keep: boolean,
  run: (dir: string) => Promise<T>,
): Promise<T> {
  const dir = directory ?? await Deno.makeTempDir({ prefix: "jetlag-drill-" });
  try {
    return await run(dir);
  } finally {
    if (!keep) await Deno.remove(dir, { recursive: true }).catch(() => {});
    else log(`kept restored files in ${dir}`);
  }
}

async function drillCommand(args: string[]): Promise<number> {
  const { values } = parseArgs({
    args,
    options: {
      "live-dir": { type: "string" },
      expect: { type: "string", multiple: true },
      wait: { type: "string" },
      scratch: { type: "string" },
      keep: { type: "boolean" },
      offsite: { type: "boolean" },
    },
  });
  const expected: Record<string, string> = {};
  for (const pair of values.expect ?? []) {
    const [name, hash] = pair.split("=");
    if (!name || !hash) throw new Error(`--expect expects NAME=HASH: ${pair}`);
    expected[name] = hash;
  }

  const report = await withScratch(
    values.scratch,
    values.keep ?? false,
    async (scratchDir) => {
      if (values.offsite) {
        const setting = parseOffsiteConfig(Deno.env.toObject());
        if (!setting.configured) throw new Error("OFFSITE_* is not set");
        const identityFile = Deno.env.get("AGE_IDENTITY_FILE");
        if (!identityFile) throw new Error("AGE_IDENTITY_FILE is not set");
        const identity = (await Deno.readTextFile(identityFile)).split("\n")
          .find((line) => line.startsWith("AGE-SECRET-KEY-"));
        if (!identity) throw new Error(`${identityFile}: no age identity`);
        return await offsiteDrill({
          scratchDir,
          store: storeFor(setting.config),
          prefix: setting.config.prefix,
          name: "main",
          identity,
        });
      }
      return await restoreDrill({
        scratchDir,
        names: NAMES,
        restorer: restorerFromEnv(),
        expected,
        liveDir: values["live-dir"],
        wait: values.wait
          ? Temporal.Duration.from({ seconds: Number(values.wait) })
          : undefined,
      });
    },
  );
  print(report);
  log(report.failures.length === 0 ? "drill passed" : "drill FAILED");
  return report.failures.length === 0 ? 0 : 1;
}

async function offsiteCommand(args: string[]): Promise<number> {
  const { values } = parseArgs({
    args,
    options: { source: { type: "string" }, name: { type: "string" } },
  });
  if (!values.source) throw new Error("--source FILE is required");
  const setting = parseOffsiteConfig(Deno.env.toObject());
  if (!setting.configured) throw new Error("OFFSITE_* is not set");
  return await runOffsite(setting.config, values.source, values.name ?? "main");
}

async function runOffsite(
  config: OffsiteConfig,
  source: string,
  name: string,
): Promise<number> {
  const store = storeFor(config);
  const scratchDir = await Deno.makeTempDir({ prefix: "jetlag-offsite-" });
  try {
    const result = await offsiteBackup({
      source,
      name,
      store,
      prefix: config.prefix,
      recipients: config.recipients,
      now: Temporal.Now.instant(),
      retention: Temporal.Duration.from({ hours: config.retentionDays * 24 }),
      scratchDir,
    });
    log(
      `uploaded ${result.key}: ${result.manifest.plainBytes} bytes plain, ` +
        `${result.manifest.cipherBytes} bytes encrypted, state hash ${result.manifest.stateHash}`,
    );
    for (const key of result.pruned) log(`pruned ${key}`);
    return 0;
  } finally {
    store.close();
    await Deno.remove(scratchDir, { recursive: true }).catch(() => {});
  }
}

async function nightlyCommand(): Promise<number> {
  const env = Deno.env.toObject();
  const setting = parseOffsiteConfig(env);
  const production = env.APP_ENV === "production";

  return await withScratch(undefined, false, async (scratchDir) => {
    log("restoring the Litestream replicas");
    const report = await restoreDrill({
      scratchDir,
      names: NAMES,
      restorer: restorerFromEnv(),
    });
    print(report);
    if (report.failures.length > 0) {
      log("restore check failed, not uploading anything");
      return 1;
    }

    if (!setting.configured) {
      // TODO(PLAN Q21): choose the off-Railway EU provider, then set the
      // OFFSITE_* variables on the `backup` service in production.
      log(
        "WARNING: off-site backup target is not configured (PLAN open question 21)",
      );
      return production ? 1 : 0;
    }
    return await runOffsite(setting.config, `${scratchDir}/main.db`, "main");
  });
}

async function main(args: string[]): Promise<number> {
  const [command, ...rest] = args;
  switch (command) {
    case "hash": {
      if (!rest[0]) throw new Error("hash <db>");
      const state = stateHash(rest[0]);
      console.log(state.hash);
      return 0;
    }
    case "keygen": {
      const { identity, recipient } = await newKeyPair();
      console.log(`# recipient: ${recipient}`);
      console.log(identity);
      return 0;
    }
    case "drill":
      return await drillCommand(rest);
    case "offsite":
      return await offsiteCommand(rest);
    case "nightly":
      return await nightlyCommand();
    default:
      console.error(USAGE);
      return command === undefined || command === "help" ? 0 : 2;
  }
}

if (import.meta.main) {
  try {
    Deno.exit(await main(Deno.args));
  } catch (error) {
    console.error(
      `[backup] ${error instanceof Error ? error.message : String(error)}`,
    );
    Deno.exit(1);
  }
}
