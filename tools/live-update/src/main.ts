// CLI for live-update releases (05 §1.5, §10.6). The workflow `web-release`
// runs the first three commands; the others are for people.
//
//   deno task live-update id        --tag web-v2026.12.1 --commit <sha>
//   deno task live-update channel   --tag web-v2026.12.1
//   deno task live-update package   --dir <build> --out <out> --tag <tag> --commit <sha>
//   deno task live-update upload    --out <out>
//   deno task live-update register  --out <out> --channel production --rollout 10
//   deno task live-update status    --channel production
//   deno task live-update rollout   --channel production --bundle <id> --percent 50
//   deno task live-update freeze    --channel production --bundle <id> [--reason text]
//   deno task live-update resume    --channel production --bundle <id>
//   deno task live-update withdraw  --channel production --bundle <id>
//
// Secrets come from the environment, never from arguments:
//   LIVE_UPDATE_PRIVATE_KEY   PEM of the signing key (package)
//   BUNDLES_ENDPOINT, BUNDLES_BUCKET (default app-bundles), BUNDLES_REGION
//   (default auto), BUNDLES_ACCESS_KEY_ID, BUNDLES_SECRET_ACCESS_KEY (upload)
//   RELEASE_API_URL: the api (the rest). The credential is the job's OIDC
//   token, traded at the api for a `release` credential (SEC-07): the job needs
//   `permissions: id-token: write` and CI_OIDC_AUDIENCE. API_BEARER takes any
//   bearer the api accepts there instead (docs/ci-auth.md).
import { parseArgs } from "node:util";
import { apiBearer, CiAuthError } from "../../deploy-gate/src/oidc.ts";
import { S3SymbolStore } from "../../symbolicate/src/upload.ts";
import {
  type AdminClient,
  bundleIdOf,
  channelOf,
  channelOfTag,
  defaultRollout,
  freezeRollout,
  listChannel,
  packageBundle,
  type PackagedBundle,
  percentOf,
  registerBundle,
  ReleaseError,
  resumeRollout,
  setRollout,
  uploadBundle,
  withdrawBundle,
} from "./lib.ts";

const REQUIRES = "apps/native/live-update/requires.json";
const PUBLIC_KEY = "apps/native/live-update/public.pem";

function env(name: string): string {
  const value = Deno.env.get(name);
  if (value === undefined || value === "") {
    throw new ReleaseError(`${name} is not set`);
  }
  return value;
}

/** The api with a `release` credential: the job's OIDC token, traded at the api. */
async function client(): Promise<AdminClient> {
  const url = env("RELEASE_API_URL");
  return { url, token: await apiBearer({ url }) };
}

async function summary(markdown: string): Promise<void> {
  const path = Deno.env.get("GITHUB_STEP_SUMMARY");
  if (path !== undefined) {
    await Deno.writeTextFile(path, markdown + "\n", { append: true });
  }
}

async function output(name: string, value: string): Promise<void> {
  const path = Deno.env.get("GITHUB_OUTPUT");
  if (path !== undefined) {
    await Deno.writeTextFile(path, `${name}=${value}\n`, { append: true });
  }
}

async function readPackaged(out: string): Promise<PackagedBundle> {
  return JSON.parse(await Deno.readTextFile(`${out}/bundle.json`));
}

async function main(argv: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      dir: { type: "string" },
      out: { type: "string" },
      tag: { type: "string" },
      commit: { type: "string" },
      "min-build": { type: "string" },
      "public-key": { type: "string" },
      channel: { type: "string" },
      rollout: { type: "string" },
      bundle: { type: "string" },
      percent: { type: "string" },
      reason: { type: "string" },
    },
  });
  const need = (name: keyof typeof values): string => {
    const value = values[name];
    if (typeof value !== "string" || value === "") {
      throw new ReleaseError(`--${name} is required`);
    }
    return value;
  };
  const command = positionals[0];
  switch (command) {
    case "id": {
      console.log(bundleIdOf(need("tag"), need("commit")));
      return;
    }
    case "channel": {
      console.log(channelOfTag(need("tag")));
      return;
    }
    case "package": {
      const minBuild = values["min-build"] !== undefined
        ? Number(values["min-build"])
        : (JSON.parse(await Deno.readTextFile(REQUIRES)) as {
          minBuild: number;
        }).minBuild;
      const packaged = await packageBundle({
        dir: need("dir"),
        out: need("out"),
        tag: need("tag"),
        commit: need("commit"),
        minBuild,
        privateKeyPem: env("LIVE_UPDATE_PRIVATE_KEY"),
        publicKeyPem: await Deno.readTextFile(
          values["public-key"] ?? PUBLIC_KEY,
        ),
      });
      console.log(
        `packaged ${packaged.bundleId}: ${packaged.size} bytes, ` +
          `sha256 ${packaged.sha256}, requires bridge ` +
          `${packaged.requiresNative.bridgeMajor}.${packaged.requiresNative.minBridgeMinor}, ` +
          `build >= ${packaged.requiresNative.minBuild}`,
      );
      await output("bundle-id", packaged.bundleId);
      return;
    }
    case "upload": {
      const store = new S3SymbolStore({
        endpoint: env("BUNDLES_ENDPOINT"),
        bucket: Deno.env.get("BUNDLES_BUCKET") ?? "app-bundles",
        region: Deno.env.get("BUNDLES_REGION") ?? "auto",
        accessKeyId: env("BUNDLES_ACCESS_KEY_ID"),
        secretAccessKey: env("BUNDLES_SECRET_ACCESS_KEY"),
      });
      const packaged = await uploadBundle(need("out"), store);
      console.log(`uploaded bundles/${packaged.bundleId}/`);
      return;
    }
    case "register": {
      const channel = channelOf(need("channel"));
      const percent = values.rollout === undefined
        ? defaultRollout(channel)
        : percentOf(values.rollout);
      const packaged = await readPackaged(need("out"));
      const result = await registerBundle(
        await client(),
        packaged,
        channel,
        percent,
      );
      const line = `${result.created ? "released" : "already on"} ` +
        `${channel}: ${packaged.bundleId} at ${result.entry.rolloutPercent}%`;
      console.log(line);
      await summary(`### Live update\n\n${line}`);
      return;
    }
    case "status": {
      const channel = channelOf(need("channel"));
      const { entries } = await listChannel(await client(), channel);
      if (entries.length === 0) console.log(`${channel}: no bundles`);
      for (const e of entries) {
        const frozen = e.frozen === null
          ? ""
          : ` FROZEN (${e.frozen.reason ?? ""})`;
        const health = e.health === undefined
          ? ""
          : ` new fingerprints ${e.health.newFingerprints}, ` +
            `${e.health.events} reports/h, ${
              e.health.sessions ?? 0
            } sessions/h`;
        console.log(
          `${e.bundleId}  ${e.rolloutPercent}%${frozen}${health}`,
        );
      }
      return;
    }
    case "rollout": {
      const entry = await setRollout(
        await client(),
        channelOf(need("channel")),
        need("bundle"),
        percentOf(need("percent")),
      );
      console.log(`${entry.bundleId} is at ${entry.rolloutPercent}%`);
      return;
    }
    case "freeze": {
      const entry = await freezeRollout(
        await client(),
        channelOf(need("channel")),
        need("bundle"),
        values.reason,
      );
      console.log(`${entry.bundleId} is frozen at ${entry.rolloutPercent}%`);
      return;
    }
    case "resume": {
      const entry = await resumeRollout(
        await client(),
        channelOf(need("channel")),
        need("bundle"),
      );
      console.log(`${entry.bundleId} is resumed at ${entry.rolloutPercent}%`);
      return;
    }
    case "withdraw": {
      await withdrawBundle(
        await client(),
        channelOf(need("channel")),
        need("bundle"),
      );
      console.log(`${need("bundle")} is off ${need("channel")}`);
      return;
    }
    default:
      throw new ReleaseError(
        "usage: live-update id|package|upload|register|status|rollout|freeze|resume|withdraw",
      );
  }
}

if (import.meta.main) {
  try {
    await main(Deno.args);
  } catch (error) {
    console.error(
      `live-update: ${error instanceof Error ? error.message : String(error)}`,
    );
    Deno.exit(
      error instanceof ReleaseError || error instanceof CiAuthError ? 1 : 2,
    );
  }
}
