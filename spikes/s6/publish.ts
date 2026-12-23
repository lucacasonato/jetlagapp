// SPIKE S6 (throwaway). Builds test bundles, signs them and publishes them to
// the `app-bundles` bucket, the way the release CI would (05 §1.5).
//
//   deno run -A spikes/s6/publish.ts init
//   deno run -A spikes/s6/publish.ts web <variant> <outDir>
//   deno run -A spikes/s6/publish.ts publish <variant> [--channel production] [--rollout 100]
//   deno run -A spikes/s6/publish.ts unpublish <bundleId> [--channel production]
//   deno run -A spikes/s6/publish.ts tamper <bundleId>
import { createHash, createSign } from "node:crypto";
import {
  BUCKET,
  type BundleMeta,
  type Channel,
  DIR,
  MANIFEST_URL,
  openS3,
  put,
  readJson,
  type RequiresNative,
} from "./lib.ts";

const HERE = new URL(".", import.meta.url).pathname;

interface Variant {
  label: string;
  skipReady?: boolean;
  syntaxError?: boolean;
  requiresNative: RequiresNative;
}

const COMPATIBLE: RequiresNative = {
  bridgeMajor: 1,
  minBridgeMinor: 0,
  minBuild: 1,
};

const VARIANTS: Record<string, Variant> = {
  builtin: { label: "BUILT-IN", requiresNative: COMPATIBLE },
  v1: { label: "1.0.1", requiresNative: COMPATIBLE },
  v2: { label: "1.0.2", requiresNative: COMPATIBLE },
  // Never calls ready(): forced boot failure.
  bad: { label: "BAD-NO-READY", skipReady: true, requiresNative: COMPATIBLE },
  // Does not even parse: the page script fails to load.
  syntax: {
    label: "BAD-SYNTAX",
    syntaxError: true,
    requiresNative: COMPATIBLE,
  },
  // Needs a newer bridge or build than the installed shell.
  bridge2: {
    label: "NEEDS-BRIDGE-2",
    requiresNative: { bridgeMajor: 2, minBridgeMinor: 0, minBuild: 1 },
  },
  bridge1_5: {
    label: "NEEDS-BRIDGE-1.5",
    requiresNative: { bridgeMajor: 1, minBridgeMinor: 5, minBuild: 1 },
  },
  build2: {
    label: "NEEDS-BUILD-2",
    requiresNative: { bridgeMajor: 1, minBridgeMinor: 0, minBuild: 2 },
  },
};

async function buildWeb(name: string, out: string): Promise<void> {
  const variant = VARIANTS[name];
  if (!variant) throw new Error(`unknown variant ${name}`);
  await Deno.mkdir(out, { recursive: true });
  const config = {
    variant: name,
    label: variant.label,
    skipReady: variant.skipReady ?? false,
    channel: "production",
    // Stand-in for the compiled-in BRIDGE_VERSION {major, minor}.
    shellBridge: Deno.env.get("S6_BRIDGE") ?? "1.0",
    manifest: MANIFEST_URL,
  };
  await Deno.writeTextFile(
    `${out}/config.js`,
    `window.S6 = ${JSON.stringify(config)};\n`,
  );
  let boot = await Deno.readTextFile(`${HERE}web/boot.js`);
  if (variant.syntaxError) boot += "\n}}} this does not parse\n";
  await Deno.writeTextFile(`${out}/boot.js`, boot);
  await Deno.copyFile(`${HERE}web/index.html`, `${out}/index.html`);
}

async function zip(dir: string, zipFile: string): Promise<void> {
  await Deno.remove(zipFile).catch(() => {});
  const { success } = await new Deno.Command("zip", {
    args: ["-q", "-r", "-X", zipFile, "."],
    cwd: dir,
  }).output();
  if (!success) throw new Error("zip failed");
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** RSASSA-PKCS1-v1_5 over SHA-256, base64: what the plugin verifies. */
function sign(bytes: Uint8Array): string {
  const key = Deno.readTextFileSync(`${DIR}/keys/private.pem`);
  return createSign("RSA-SHA256").update(bytes).sign(key, "base64");
}

function flag(args: string[], name: string, fallback: string): string {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
}

async function updateChannel(
  name: string,
  update: (channel: Channel) => Channel,
): Promise<void> {
  const s3 = openS3();
  const channel = await readJson<Channel>(s3, `channels/${name}.json`) ??
    { bundles: [] };
  await put(
    s3,
    `channels/${name}.json`,
    JSON.stringify(update(channel), null, 2),
    "application/json",
  );
  s3.close();
}

const [command, ...args] = Deno.args;
switch (command) {
  case "init": {
    const s3 = openS3();
    const response = await s3.signed("PUT", `/${BUCKET}`);
    console.log(`create bucket: ${response.status}`);
    await response.body?.cancel();
    s3.close();
    break;
  }
  case "web": {
    await buildWeb(args[0], args[1]);
    break;
  }
  case "publish": {
    const name = args[0];
    const channelName = flag(args, "channel", "production");
    const rollout = Number(flag(args, "rollout", "100"));
    const work = `${DIR}/build/${name}`;
    await Deno.remove(work, { recursive: true }).catch(() => {});
    await buildWeb(name, `${work}/www`);
    await zip(`${work}/www`, `${work}/bundle.zip`);
    const bytes = await Deno.readFile(`${work}/bundle.zip`);
    const sha256 = sha256Hex(bytes);
    const bundleId = `${name}-${sha256.slice(0, 8)}`;
    const meta: BundleMeta = {
      bundleId,
      sha256,
      signature: sign(bytes),
      requiresNative: VARIANTS[name].requiresNative,
      minServerApi: 1,
    };
    const s3 = openS3();
    await put(s3, `bundles/${bundleId}/bundle.zip`, bytes, "application/zip");
    await put(
      s3,
      `bundles/${bundleId}/meta.json`,
      JSON.stringify(meta, null, 2),
      "application/json",
    );
    s3.close();
    await updateChannel(channelName, (channel) => ({
      bundles: [
        { bundleId, rolloutPercent: rollout },
        ...channel.bundles.filter((b) => b.bundleId !== bundleId),
      ],
    }));
    console.log(`published ${bundleId} to ${channelName} (${rollout}%)`);
    break;
  }
  case "unpublish": {
    // Server-side rollback: move the channel pointer.
    await updateChannel(flag(args.slice(1), "channel", "production"), (c) => ({
      bundles: c.bundles.filter((b) => b.bundleId !== args[0]),
    }));
    console.log(`removed ${args[0]} from the channel`);
    break;
  }
  case "tamper": {
    // Flip one byte of the stored zip, keeping meta.json (and signature).
    const s3 = openS3();
    const key = `bundles/${args[0]}/bundle.zip`;
    const response = await s3.signed("GET", `/${BUCKET}/${key}`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    bytes[bytes.length >> 1] ^= 0xff;
    await put(s3, key, bytes, "application/zip");
    s3.close();
    console.log(`tampered ${key}`);
    break;
  }
  default:
    throw new Error(`unknown command ${command}`);
}
