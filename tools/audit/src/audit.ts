// Dependency audit with an allow-list that expires (SEC-06, 05 §13).
//
// `pnpm audit` and `deno audit` can each ignore advisories, but neither takes a
// reason or an expiry, and `deno audit --ignore` only understands CVE ids. This
// runs both, reads their findings, and applies `allowlist.json` itself.

export type Tool = "pnpm" | "deno";
export type Severity = "low" | "moderate" | "high" | "critical";

const SEVERITIES: readonly Severity[] = ["low", "moderate", "high", "critical"];

export interface Finding {
  tool: Tool;
  id: string;
  severity: Severity;
  package: string;
  title: string;
}

export interface AllowEntry {
  id: string;
  tools: Tool[];
  package: string;
  reason: string;
  /** Last day (inclusive) the entry applies, `YYYY-MM-DD`. */
  expires: string;
}

export interface Result {
  /** At or above the threshold and not allowed: fails the run. */
  failures: Finding[];
  /** At or above the threshold and covered by a live allow-list entry. */
  allowed: Finding[];
  /** Below the threshold: printed, never fails. */
  below: Finding[];
  /** Entries past their expiry: fail the run so they get looked at. */
  expired: AllowEntry[];
  /** Live entries that matched nothing: remove them. */
  unused: AllowEntry[];
}

export function parseSeverity(value: string): Severity {
  const found = SEVERITIES.find((s) => s === value);
  if (!found) throw new Error(`unknown severity: ${value}`);
  return found;
}

/** `pnpm audit --json`. `info` advisories count as `low`. */
export function parsePnpmAudit(json: string): Finding[] {
  const data = JSON.parse(json) as {
    advisories?: Record<string, {
      github_advisory_id?: string;
      id: number;
      severity: string;
      module_name: string;
      title: string;
    }>;
  };
  if (!data.advisories) throw new Error("pnpm audit: no advisories field");
  return Object.values(data.advisories).map((a) => ({
    tool: "pnpm" as const,
    id: a.github_advisory_id ?? String(a.id),
    severity: parseSeverity(a.severity === "info" ? "low" : a.severity),
    package: a.module_name,
    title: a.title,
  }));
}

// Strips colour codes in case NO_COLOR is not honoured.
// deno-lint-ignore no-control-regex
const ANSI = /\x1b\[[0-9;]*m/g;

/**
 * `deno audit` prints one box per advisory:
 *
 *     ╭ title
 *     │ Severity:   high
 *     │ Package:    domutils
 *     │ Vulnerable: >=2.8.0 <=4.0.2
 *     ╰ Info:       https://github.com/advisories/GHSA-...
 *
 * and a `Found N vulnerabilities` line. Deno has no JSON output, so the count
 * is checked against the boxes: output that no longer parses fails the run.
 */
export function parseDenoAudit(text: string): Finding[] {
  const clean = text.replace(ANSI, "");
  const findings: Finding[] = [];
  for (const box of clean.split("╭").slice(1)) {
    const title = box.split("\n")[0]!.trim();
    const severity = /Severity:\s+(\w+)/.exec(box)?.[1];
    const pkg = /Package:\s+(\S+)/.exec(box)?.[1];
    const id = /advisories\/(GHSA-[\w-]+)/.exec(box)?.[1] ??
      /(CVE-\d+-\d+)/.exec(box)?.[1];
    if (!severity || !pkg || !id) {
      throw new Error(`deno audit: cannot parse advisory: ${title}`);
    }
    findings.push({
      tool: "deno",
      id,
      severity: parseSeverity(severity),
      package: pkg,
      title,
    });
  }
  const total = /Found (\d+) vulnerabilit/.exec(clean)?.[1];
  const expected = total === undefined ? 0 : Number(total);
  if (findings.length !== expected) {
    throw new Error(
      `deno audit: parsed ${findings.length} advisories, output says ${expected}`,
    );
  }
  return findings;
}

export function parseAllowlist(json: string): AllowEntry[] {
  const data = JSON.parse(json) as { entries?: AllowEntry[] };
  if (!Array.isArray(data.entries)) throw new Error("allowlist: no entries");
  for (const e of data.entries) {
    if (!e.id || !e.package || !e.reason?.trim()) {
      throw new Error(
        `allowlist: ${e.id ?? "entry"} needs id, package, reason`,
      );
    }
    if (!e.tools?.length || e.tools.some((t) => t !== "pnpm" && t !== "deno")) {
      throw new Error(`allowlist: ${e.id} needs tools: ["pnpm"|"deno"]`);
    }
    // Throws on anything but a real calendar date.
    Temporal.PlainDate.from(e.expires, { overflow: "reject" });
  }
  return data.entries;
}

export function evaluate(
  findings: Finding[],
  allowlist: AllowEntry[],
  threshold: Severity,
  today: Temporal.PlainDate,
): Result {
  const min = SEVERITIES.indexOf(threshold);
  const live = allowlist.filter((e) =>
    Temporal.PlainDate.compare(Temporal.PlainDate.from(e.expires), today) >= 0
  );
  const expired = allowlist.filter((e) => !live.includes(e));
  const used = new Set<AllowEntry>();
  const result: Result = {
    failures: [],
    allowed: [],
    below: [],
    expired,
    unused: [],
  };
  for (const f of findings) {
    if (SEVERITIES.indexOf(f.severity) < min) {
      result.below.push(f);
      continue;
    }
    const entry = live.find((e) => e.id === f.id && e.tools.includes(f.tool));
    if (entry) {
      used.add(entry);
      result.allowed.push(f);
    } else {
      result.failures.push(f);
    }
  }
  result.unused = live.filter((e) => !used.has(e));
  return result;
}
