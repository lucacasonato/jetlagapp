// CLI for the deploy gate and the staging drill (PLAT-06, 05 §10.4).
//
//   deno task deploy-gate gate  --url https://api-staging... [--timeout 30m] [--skip]
//                               [--allow-pre-oidc-api]   (cutover only, docs/ci-auth.md)
//   deno task deploy-gate probe --url https://api-staging... [--budget 120s]
//
// The credential comes from the job's OIDC token (`permissions: id-token:
// write`, audience CI_OIDC_AUDIENCE), traded at the api for a `deploy`
// credential (SEC-07, `oidc.ts`). `API_BEARER` stands in for it in a local run.
// Nothing secret is stored in the repository settings or read from an argument.
//
// Staging drill, with a running game. The exact setup is in
// `deploy/railway/staging-drill.md`.
//
//   1. Start a game on staging with a scripted client subscribed to its
//      seeker stream, and ask a question so an answer deadline is pending.
//      Note the client's last `(stream, seq)` and the deadline.
//   2. `probe` in one terminal. It waits for the outage to begin.
//   3. Push to main (or `railway redeploy` the staging api). The workflow
//      `staging-deploy-gate` runs `gate` first; Railway waits for it.
//   4. The client gets `drain`, reconnects after `reconnectAfter` and resumes
//      from its last seq. Check it received no duplicate or missing seq.
//   5. `probe` prints the outage. `GET /admin/deploy-readiness` shows the
//      server's own `lastOutage`, and the log line `deploy.outage` has it too.
//   6. The answer deadline is later by the outage, and the client sees the
//      `QuestionDeadlinesExtended` event.
//
// The same sequence runs in one process on the real play machine in
// `server/src/deploy/drill-play.test.ts`.
import { CiAuthError, gateBearer, hasCredentials } from "./oidc.ts";
import {
  GateError,
  probeOutage,
  serverMeasuredOutage,
  waitForQuietWindow,
} from "./gate.ts";

function parseArgs(argv: string[]) {
  const flags = new Map<string, string>();
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (!arg.startsWith("--")) {
      positional.push(arg);
      continue;
    }
    const name = arg.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) flags.set(name, "true");
    else {
      flags.set(name, next);
      i++;
    }
  }
  return { flags, positional };
}

/** `30m`, `90s`, `2h` or plain seconds, as milliseconds. */
export function parseDuration(text: string): number {
  const match = /^(\d+)(ms|s|m|h)?$/.exec(text);
  if (match === null) throw new GateError(`not a duration: ${text}`);
  const n = Number(match[1]);
  switch (match[2]) {
    case "ms":
      return n;
    case "m":
      return n * 60_000;
    case "h":
      return n * 3_600_000;
    default:
      return n * 1000;
  }
}

async function summary(markdown: string): Promise<void> {
  const path = Deno.env.get("GITHUB_STEP_SUMMARY");
  if (path !== undefined) {
    await Deno.writeTextFile(path, markdown + "\n", { append: true });
  }
}

async function main(argv: string[]): Promise<number> {
  const { flags, positional } = parseArgs(argv);
  const command = positional[0];
  const url = flags.get("url") ?? Deno.env.get("DEPLOY_URL");
  if (url === undefined) {
    console.error(
      "usage: deploy-gate gate|probe --url <api url> (CI_OIDC_AUDIENCE in the environment)",
    );
    return 2;
  }
  // A skipped gate needs no credential, and a probe only wants the server's
  // own measurement when it can have it.
  let token: string | undefined;
  if (
    (command === "gate" && !flags.has("skip")) ||
    (command === "probe" && hasCredentials())
  ) {
    const bearer = await gateBearer({
      url,
      allowPreOidcApi: command === "gate" &&
        (flags.has("allow-pre-oidc-api") ||
          Deno.env.get("ALLOW_PRE_OIDC_API") === "true"),
    });
    if (bearer === "pre-oidc") {
      console.log(
        "::warning title=Deploy gate not enforced::the api has no CI exchange route (it predates SEC-07) and ALLOW_PRE_OIDC_API is set, so this deploy goes ahead WITHOUT a gate. Remove ALLOW_PRE_OIDC_API now.",
      );
      await summary(
        "### Deploy gate\n**NOT ENFORCED**: the api predates CI credentials and ALLOW_PRE_OIDC_API is set. Remove it.",
      );
      return 0;
    }
    token = bearer;
  }

  if (command === "gate") {
    const result = await waitForQuietWindow({
      url,
      token: token ?? "",
      skip: flags.has("skip"),
      ...(flags.has("timeout")
        ? { timeoutMs: parseDuration(flags.get("timeout")!) }
        : {}),
      ...(flags.has("interval")
        ? { intervalMs: parseDuration(flags.get("interval")!) }
        : {}),
    });
    await summary(
      `### Deploy gate\n${result.outcome} after ${
        Math.round(result.waitedMs / 1000)
      } s, ${result.checks} check(s)`,
    );
    return 0;
  }

  if (command === "probe") {
    const budgetMs = flags.has("budget")
      ? parseDuration(flags.get("budget")!)
      : 120_000;
    const targetMs = flags.has("target")
      ? parseDuration(flags.get("target")!)
      : 30_000;
    const result = await probeOutage({ url, budgetMs, targetMs });
    const server = token === undefined
      ? undefined
      : await serverMeasuredOutage({ url, token }).catch(() => undefined);
    const out = { ...result, serverMeasured: server };
    console.log(JSON.stringify(out));
    await summary(
      `### Deploy outage\nProbe: ${
        (result.outageMs / 1000).toFixed(1)
      } s (${result.state}). ` +
        `Server: ${server?.outage ?? "unknown"}. Target ${
          targetMs / 1000
        } s, budget ${budgetMs / 1000} s.`,
    );
    if (result.state !== "measured") return 1;
    if (!result.withinBudget) return 1;
    if (!result.withinTarget) {
      console.log("::warning::outage above the 30 s target");
    }
    return 0;
  }

  console.error(`unknown command: ${command}`);
  return 2;
}

if (import.meta.main) {
  try {
    Deno.exit(await main(Deno.args));
  } catch (error) {
    if (error instanceof GateError || error instanceof CiAuthError) {
      console.error(`::error::${error.message}`);
      Deno.exit(1);
    }
    throw error;
  }
}
