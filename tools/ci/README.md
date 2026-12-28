# CI tools

Checks on the CI setup itself (`src/*_test.ts`, run by `deno task check`) and
the flake report.

## Flake report

```sh
deno task flake-report                    # the last 150 runs of every workflow
deno task flake-report --runs=300         # further back
deno task flake-report --workflow=E2E     # one workflow
deno task flake-report --branch=main      # one branch
```

It reads runs, jobs and logs through `gh` with your login, so `gh auth status`
must be good for this repository. Labeler, the staging deploy gate and IaC drift
are left out: their failures are not test failures.

It prints two tables:

- **Failures**, one row per failing test (Playwright, XCTest and Gradle names
  are read from the job log), or per failing step when the log names no test. A
  step that hit its `timeout-minutes` gets a `timeout` row too.
  - `flake`: the same job passed on the same commit, on a rerun or in another
    run (a push and its pull request, for example).
  - `other`: it never passed on that commit. One commit or one branch only
    usually means a real failure in that change. Many commits on many branches
    (`shas`) means a flake that nobody reran.
- **Test step duration** per job: p50, p90 and max in minutes. Compare them with
  the step's `timeout-minutes` (8 for `e2e:web`). A shard whose p90 is near its
  timeout needs another shard, not a longer timeout.

Logs expire with the repository's retention period, so a row from an old run can
fall back to the step name.

What to do with a row:

- A flake gets a root-cause fix (a wait for a stable state, isolation between
  specs, a readiness signal in the app), never a retry or a longer timeout. A
  skip needs a written reason and a follow-up task.
- A test that only fails on one branch belongs to that branch.
