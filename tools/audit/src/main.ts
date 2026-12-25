// deno task audit [--level=high]
//
// Runs `pnpm audit --prod` and `deno audit`, drops advisories listed in
// tools/audit/allowlist.json, and fails on anything at or above the level
// (default `high`). Needs network access to the npm registry.
import {
  type AllowEntry,
  evaluate,
  type Finding,
  parseAllowlist,
  parseDenoAudit,
  parsePnpmAudit,
  parseSeverity,
  type Severity,
} from "./audit.ts";

const ROOT = new URL("../../../", import.meta.url);

async function run(cmd: string, args: string[]) {
  const out = await new Deno.Command(cmd, {
    args,
    cwd: ROOT.pathname,
    env: { NO_COLOR: "1" },
  }).output();
  const stdout = new TextDecoder().decode(out.stdout);
  const stderr = new TextDecoder().decode(out.stderr);
  // Both tools exit 1 when they find something. Other codes mean no report.
  if (!out.success && out.code !== 1) {
    throw new Error(`${cmd} ${args.join(" ")} exited ${out.code}:\n${stderr}`);
  }
  return { stdout, stderr };
}

function describe(f: Finding): string {
  return `${f.tool} ${f.severity} ${f.id} ${f.package}: ${f.title}`;
}

function describeEntry(e: AllowEntry): string {
  return `${e.id} (${e.package}, expires ${e.expires})`;
}

const levelArg = Deno.args.find((a) => a.startsWith("--level="));
const level: Severity = parseSeverity(levelArg?.slice(8) ?? "high");

const allowlist = parseAllowlist(
  await Deno.readTextFile(new URL("tools/audit/allowlist.json", ROOT)),
);

const [pnpmOut, denoOut] = await Promise.all([
  run("pnpm", ["audit", "--prod", "--json"]),
  run("deno", ["audit"]),
]);
const findings = [
  ...parsePnpmAudit(pnpmOut.stdout),
  ...parseDenoAudit(denoOut.stdout + denoOut.stderr),
];
const result = evaluate(
  findings,
  allowlist,
  level,
  Temporal.Now.plainDateISO("UTC"),
);

console.log(
  `audited ${findings.length} advisories: ${result.failures.length} failing, ` +
    `${result.allowed.length} allowed, ${result.below.length} below ${level}`,
);
for (const f of result.below) console.log(`  below threshold: ${describe(f)}`);
for (const f of result.allowed) console.log(`  allowed: ${describe(f)}`);
for (const e of result.unused) {
  console.log(`  unused allow-list entry, remove it: ${describeEntry(e)}`);
}
for (const f of result.failures) console.error(`FAIL ${describe(f)}`);
for (const e of result.expired) {
  console.error(`FAIL expired allow-list entry: ${describeEntry(e)}`);
}
if (result.failures.length > 0 || result.expired.length > 0) Deno.exit(1);
