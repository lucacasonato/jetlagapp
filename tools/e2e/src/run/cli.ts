// `pnpm e2e:web|ios|android|mixed` (05 §17.6): starts the local stack with the
// sim clock, runs the suite, and keeps what a failed run needs under
// `.local/e2e-artifacts/<suite>/`.
import { ROOT, TLS } from "../../../dev-stack/src/config.ts";
import { ProbeClient } from "../probe.ts";
import { shardFiles, takeShard } from "../shards.ts";
import { collectFailure } from "./collect.ts";
import {
  createDriver,
  type NativeDriver,
  type Platform,
  runMaestro,
} from "./native.ts";
import { startStack } from "./stack.ts";
import { startWebApp, type WebApp } from "./web.ts";

const USAGE = `usage: deno task e2e:<suite> [--headless] [-- <playwright args>]

  e2e:web      Playwright (Chromium, WebKit, Firefox) against the stack on its own ports
  e2e:ios      the iOS simulator shell
  e2e:android  the Android emulator shell
  e2e:mixed    both shells and a Chromium browser against one stack

--headless     no simulator or emulator window
After --, the rest goes to \`playwright test\` (web and mixed), for example
\`-- --project=chromium\`. \`--shard=1/3\` is not Playwright's: the web suite deals
its spec files out by duration (src/shards.ts, shard-timings.json).
Failures leave logs, the mail dump, the database and recordings in
.local/e2e-artifacts/<suite>/.
`;

const SUITES = {
  web: { platforms: [] as Platform[], playwright: "web" },
  ios: { platforms: ["ios"] as Platform[], playwright: null },
  android: { platforms: ["android"] as Platform[], playwright: null },
  mixed: { platforms: ["ios", "android"] as Platform[], playwright: "mixed" },
} as const;
type Suite = keyof typeof SUITES;

/** Web suites use their own ports. The native shells are built for the default ones. */
const WEB_PORT_OFFSET = 10_000;

export function parseArgs(args: string[]): {
  suite: Suite;
  headless: boolean;
  playwrightArgs: string[];
} {
  const [suite, ...rest] = args;
  if (!suite || !Object.hasOwn(SUITES, suite)) throw new Error(USAGE);
  const separator = rest.indexOf("--");
  const own = separator < 0 ? rest : rest.slice(0, separator);
  const playwrightArgs = separator < 0 ? [] : rest.slice(separator + 1);
  const unknown = own.filter((a) => a !== "--headless");
  if (unknown.length > 0) {
    throw new Error(`unknown argument ${unknown[0]}\n\n${USAGE}`);
  }
  return {
    suite: suite as Suite,
    headless: own.includes("--headless"),
    playwrightArgs,
  };
}

/**
 * Playwright takes file arguments as patterns on the path. A `--shard` becomes
 * the files of that shard (src/shards.ts), which keeps the shards the same
 * length; Playwright's own split goes by test count.
 */
export function shardArgs(suite: Suite, args: string[]): string[] {
  const { args: rest, shard } = takeShard(args);
  if (shard === undefined) return rest;
  if (suite !== "web") throw new Error("--shard is for the web suite");
  const files = shardFiles(shard).map((f) =>
    `/web/${f.replaceAll(".", "\\.")}$`
  );
  return [...rest, ...files];
}

async function runPlaywright(
  folder: string,
  env: Record<string, string>,
  extraArgs: string[],
): Promise<void> {
  const result = await new Deno.Command("pnpm", {
    args: [
      "--filter",
      "@jetlag/e2e",
      "exec",
      "playwright",
      "test",
      ...extraArgs,
    ],
    cwd: ROOT,
    env: { ...env, E2E_SUITE: folder },
    stdin: "null",
    stdout: "inherit",
    stderr: "inherit",
  }).output();
  if (!result.success) {
    throw new Error(`playwright failed (exit ${result.code})`);
  }
}

async function main(): Promise<void> {
  const { suite, headless, playwrightArgs } = parseArgs(Deno.args);
  const { platforms, playwright } = SUITES[suite];
  const offset = platforms.length === 0
    ? Number(Deno.env.get("E2E_PORT_OFFSET") ?? WEB_PORT_OFFSET)
    : 0;
  const artifactsDir = `${ROOT}.local/e2e-artifacts/${suite}`;
  await Deno.remove(artifactsDir, { recursive: true }).catch(() => {});

  const stack = await startStack({
    suite,
    offset,
    ios: platforms.includes("ios"),
    android: platforms.includes("android"),
    headless,
    artifactsDir,
  });
  const drivers: NativeDriver[] = [];
  let web: WebApp | undefined;
  let failed = false;
  try {
    const probes = new ProbeClient(stack.apiUrl, stack.fetch);
    for (const platform of platforms) {
      drivers.push(await createDriver(platform, `${artifactsDir}/scratch`));
    }

    // Native smoke: the shell starts, reaches the api over trusted TLS, and
    // reports it (05 §17.6). Then the Maestro flows, if Maestro is installed.
    await probes.clear();
    for (const driver of drivers) {
      await driver.startRecording();
      await driver.relaunch();
    }
    for (const driver of drivers) {
      await probes.waitFor(driver.platform, "api reachable", 60_000);
      console.log(`[e2e] ${driver.platform}: shell reached the api`);
      await runMaestro(driver, artifactsDir);
    }

    if (playwright !== null) {
      web = await startWebApp({
        offset,
        apiUrl: stack.apiUrl,
        fetch: stack.fetch,
      });
      await runPlaywright(playwright, {
        E2E_API_URL: stack.apiUrl,
        E2E_WEB_URL: web.url,
        E2E_MAILPIT_URL: stack.mailpitUrl,
        E2E_ARTIFACTS_DIR: artifactsDir,
        // For specs that give an account the base game (`src/provision.ts`).
        E2E_DATA_DIR: stack.dataDir,
        E2E_NATIVE: platforms.join(","),
        // The suites seed games with the Deno helpers (`seed-game.ts`).
        E2E_BLOB_DIR: stack.blobDir,
        E2E_TLS_CA: TLS.ca,
        // Node's fetch in the specs trusts the stack's certificate.
        NODE_EXTRA_CA_CERTS: TLS.ca,
      }, [
        ...(suite === "mixed" ? ["--project=chromium"] : []),
        ...shardArgs(suite, playwrightArgs),
      ]);
    }
    console.log(`[e2e] ${suite}: passed`);
  } catch (error) {
    failed = true;
    console.error(
      `[e2e] ${suite}: failed: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    await collectFailure(stack, artifactsDir, drivers).catch((e) =>
      console.error(`[e2e] collecting artifacts failed: ${String(e)}`)
    );
  } finally {
    await web?.stop();
    for (const driver of drivers) {
      await driver.stopRecording(artifactsDir, failed).catch((e) =>
        console.error(String(e))
      );
    }
    await Deno.remove(`${artifactsDir}/scratch`, { recursive: true }).catch(
      () => {},
    );
    await stack.stop();
  }
  if (failed) {
    console.error(`[e2e] artifacts: ${artifactsDir}`);
    Deno.exit(1);
  }
}

if (import.meta.main) {
  try {
    await main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    Deno.exit(1);
  }
  Deno.exit(0);
}
