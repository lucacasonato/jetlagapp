// Prints a table of CI failures over the last runs, one row per failing test
// (or per failing step when no test can be named), and says whether each one
// is a flake (the same job passed on the same commit, on a rerun or in
// another run) or real (it never passed on that commit). It also prints the
// duration of the test step of every e2e and gallery job, to see how close
// each shard is to its step timeout.
//
// Everything comes from `gh`, so it runs with the caller's GitHub login:
//
//   deno task flake-report [--runs=150] [--workflow=E2E] [--branch=main]
//
// See tools/ci/README.md.

interface Run {
  id: number;
  name: string;
  event: string;
  head_sha: string;
  head_branch: string;
  run_attempt: number;
  conclusion: string | null;
  pull_requests: { number: number }[];
}

interface Step {
  name: string;
  conclusion: string | null;
  started_at: string | null;
  completed_at: string | null;
}

interface Job {
  id: number;
  name: string;
  conclusion: string | null;
  run_attempt: number;
  steps?: Step[];
}

interface Failure {
  key: string;
  job: string;
  workflow: string;
  sha: string;
  pr: string;
  timeout: boolean;
  minutes: number;
}

const args = parseArgs(Deno.args);
const runCount = Number(args.runs ?? 150);
const workflowFilter = args.workflow;
const branchFilter = args.branch;
// Workflows whose jobs only label, gate or audit: their failures are not
// test flakes and only add noise.
const IGNORED = new Set(["Labeler", "Staging deploy gate", "IaC drift"]);

async function gh(path: string, raw = false): Promise<string> {
  const cmd = new Deno.Command("gh", {
    args: ["api", ...(raw ? ["--allow-escape-sequences"] : []), path],
    stdout: "piped",
    stderr: "piped",
  });
  const out = await cmd.output();
  if (!out.success) {
    throw new Error(
      `gh api ${path}: ${new TextDecoder().decode(out.stderr).trim()}`,
    );
  }
  return new TextDecoder().decode(out.stdout);
}

async function listRuns(): Promise<Run[]> {
  const runs: Run[] = [];
  for (let page = 1; runs.length < runCount && page <= 20; page++) {
    const query = new URLSearchParams({ per_page: "100", page: String(page) });
    if (branchFilter) query.set("branch", branchFilter);
    const body = JSON.parse(
      await gh(`repos/{owner}/{repo}/actions/runs?${query}`),
    ) as { workflow_runs: Run[] };
    if (body.workflow_runs.length === 0) break;
    for (const run of body.workflow_runs) {
      if (IGNORED.has(run.name) || run.conclusion === null) continue;
      if (workflowFilter && run.name !== workflowFilter) continue;
      runs.push(run);
    }
  }
  return runs.slice(0, runCount);
}

async function jobsOf(run: Run): Promise<Job[]> {
  const jobs: Job[] = [];
  for (let attempt = 1; attempt <= run.run_attempt; attempt++) {
    const body = JSON.parse(
      await gh(
        `repos/{owner}/{repo}/actions/runs/${run.id}/attempts/${attempt}/jobs?per_page=100`,
      ),
    ) as { jobs: Job[] };
    jobs.push(...body.jobs);
  }
  return jobs;
}

// The failing tests named in a job log: Playwright list-reporter headers
// (`1) [webkit] › web/feed.spec.ts:434:3 › feed › ...`), XCTest and Gradle
// test failures.
export function failingTests(log: string): string[] {
  // deno-lint-ignore no-control-regex
  const text = log.replace(/\x1b\[[0-9;]*m/g, "");
  const found = new Set<string>();
  const playwright =
    /^\S*\s+(?:##\[error\])?\s*\d+\) \[([\w-]+)\] › (\S+?:\d+):\d+ › (.+?)(?:\s+─+)?\s*$/gm;
  for (const m of text.matchAll(playwright)) {
    found.add(`[${m[1]}] ${m[2]} ${m[3].trim()}`);
  }
  const xctest = /Test Case '-\[(\S+) (\S+)\]' failed/g;
  for (const m of text.matchAll(xctest)) found.add(`${m[1]}.${m[2]}`);
  const gradle = /^\S*\s+(\S+) > (\S+) FAILED$/gm;
  for (const m of text.matchAll(gradle)) found.add(`${m[1]}.${m[2]}`);
  return [...found];
}

function minutes(step: Step | undefined): number {
  if (!step?.started_at || !step.completed_at) return 0;
  return (Date.parse(step.completed_at) - Date.parse(step.started_at)) / 60000;
}

// The step that runs the tests: e2e steps are named after the job, gallery
// steps after the part of the job name in brackets (with a "(no baselines)"
// twin, so the longest one counts).
function testStep(job: Job): Step | undefined {
  const inner = shardOf(job.name);
  const steps = (job.steps ?? []).filter((s) =>
    s.name === job.name || s.name.startsWith(inner)
  );
  return steps.sort((a, b) => minutes(b) - minutes(a))[0];
}

async function pool<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: limit }, async () => {
      while (next < items.length) {
        const i = next++;
        results[i] = await fn(items[i]);
      }
    }),
  );
  return results;
}

function parseArgs(argv: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const arg of argv) {
    const m = /^--([\w-]+)=(.*)$/.exec(arg);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

function shardOf(job: string): string {
  return /\(([^)]*)\)/.exec(job)?.[1] ?? job;
}

function pad(s: string, n: number): string {
  return s.length > n ? s.slice(0, n - 1) + "…" : s.padEnd(n);
}

async function main() {
  const runs = await listRuns();
  console.error(`Reading jobs of ${runs.length} runs…`);
  const jobsPerRun = await pool(runs, 8, jobsOf);

  // A job passed on a commit if any attempt of it, in any run, passed there.
  const passed = new Set<string>();
  const durations = new Map<string, number[]>();
  const failedJobs: { run: Run; job: Job }[] = [];
  runs.forEach((run, i) => {
    for (const job of jobsPerRun[i]) {
      const id = `${run.name}|${job.name}|${run.head_sha}`;
      if (job.conclusion === "success") passed.add(id);
      if (job.conclusion === "failure") failedJobs.push({ run, job });
      if (/e2e|gallery|baselines|axe|interaction|ui tests/i.test(job.name)) {
        const step = testStep(job);
        if (step && job.conclusion !== "cancelled" && job.conclusion !== null) {
          const list = durations.get(job.name) ?? [];
          list.push(minutes(step));
          durations.set(job.name, list);
        }
      }
    }
  });

  console.error(`Reading logs of ${failedJobs.length} failed jobs…`);
  const failures = (await pool(failedJobs, 6, async ({ run, job }) => {
    const failedStep = (job.steps ?? []).find((s) =>
      s.conclusion === "failure" || s.conclusion === "cancelled"
    );
    let tests: string[] = [];
    let timeout = false;
    try {
      const log = await gh(
        `repos/{owner}/{repo}/actions/jobs/${job.id}/logs`,
        true,
      );
      tests = failingTests(log);
      timeout = /has timed out after|exceeded the maximum execution time/.test(
        log,
      );
    } catch {
      // Logs expire after the retention period; fall back to the step name.
    }
    const pr = run.pull_requests[0]?.number;
    const base = {
      job: job.name,
      workflow: run.name,
      sha: run.head_sha,
      pr: pr ? `#${pr}` : run.head_branch,
      timeout,
      minutes: minutes(failedStep),
    };
    // A step that timed out gets a row of its own, next to the tests that
    // failed before it was stopped.
    const rows = tests.map((t) => ({ ...base, key: t }));
    if (timeout) {
      rows.push({ ...base, key: `${run.name} / ${job.name}: timeout` });
    } else if (rows.length === 0) {
      const step = failedStep?.name ?? "?";
      rows.push({ ...base, key: `${run.name} / ${job.name}: step "${step}"` });
    }
    return rows;
  })).flat() as Failure[];

  const rows = new Map<string, Failure[]>();
  for (const f of failures) {
    const list = rows.get(f.key) ?? [];
    list.push(f);
    rows.set(f.key, list);
  }
  const sorted = [...rows.entries()].sort((a, b) => b[1].length - a[1].length);

  console.log(
    "\nflake: the job passed on the same commit (rerun or another run).\n" +
      "other: it never passed on that commit; real if it repeats on one\n" +
      "branch only, likely a flake if it shows up on many commits (shas).",
  );
  console.log(
    `\nFailures in the last ${runs.length} runs (${failedJobs.length} failed jobs)\n`,
  );
  console.log(
    `${pad("Test or job", 78)} ${pad("n", 3)} ${pad("flake", 5)} ${
      pad("other", 5)
    } ${pad("shas", 4)} ${pad("shards", 24)} PRs`,
  );
  for (const [key, list] of sorted) {
    const flakes = list.filter((f) =>
      passed.has(`${f.workflow}|${f.job}|${f.sha}`)
    ).length;
    const shards = [...new Set(list.map((f) => shardOf(f.job)))].join(", ");
    const prs = [...new Set(list.map((f) => f.pr))].join(" ");
    const shas = new Set(list.map((f) => f.sha)).size;
    console.log(
      `${pad(key, 78)} ${pad(String(list.length), 3)} ${
        pad(String(flakes), 5)
      } ${pad(String(list.length - flakes), 5)} ${pad(String(shas), 4)} ${
        pad(shards, 24)
      } ${prs}`,
    );
  }

  console.log(`\nTest step duration (minutes) per job\n`);
  console.log(
    `${pad("Job", 50)} ${pad("runs", 5)} ${pad("p50", 5)} ${pad("p90", 5)} max`,
  );
  const jobsByName = [...durations.entries()].sort((a, b) =>
    a[0].localeCompare(b[0])
  );
  for (const [name, list] of jobsByName) {
    const s = [...list].sort((a, b) => a - b);
    const q = (p: number) =>
      s[Math.min(s.length - 1, Math.floor(p * s.length))];
    console.log(
      `${pad(name, 50)} ${pad(String(s.length), 5)} ${
        pad(q(0.5).toFixed(1), 5)
      } ${pad(q(0.9).toFixed(1), 5)} ${s[s.length - 1].toFixed(1)}`,
    );
  }
}

if (import.meta.main) await main();
