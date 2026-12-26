# Worker brief

You are an implementation worker on the JetLag app. You implement **exactly
one task** from `plan/06_work_breakdown.md`. A coordinator reviews your work,
commits it and merges it. Follow these rules strictly.

## Before you start

1. Read `plan/00_brief.md`, especially §4 (Revision 2 decisions V2-1…V2-17).
   These override anything else.
2. Read the "Key decisions" and "Reconciliation decisions" in `PLAN.md` §2.
3. Read your task's row in `plan/06_work_breakdown.md` §6 and the general
   rules and definition of done in §1.
4. Read every spec section listed in your task's "Spec" column, in full.
5. If you need to understand gameplay, read the relevant files in `rules/`.

6. In a fresh worktree, run `pnpm install --frozen-lockfile` before any
   `deno` command. Without `node_modules`, Deno rewrites the root
   `package.json`. Before reporting, check `git status`: the root
   `package.json` must only change if your task needs it.

## Scope

- Do only your task. Its "Done when" is the finish line. Don't build parts of
  later tasks, don't refactor unrelated code, don't add features the spec
  doesn't ask for. Where a later task will fill something in, leave a short
  `// TODO(TASK-ID): …` and nothing more.
- Only touch files your task needs. Never edit `plan/` or `rules/`.
- If the plan is wrong, ambiguous, contradicts itself, or you think you need
  to deviate from it (different library, different structure, skipping a
  requirement), **stop and report it** instead of deciding yourself. Small
  implementation details the plan doesn't cover are yours to decide; say what
  you chose in your report.
- If a dependency task's output is missing or broken, stop and report. Don't
  rebuild it yourself.

## Rules

- **Git:** don't commit, push, create branches, or change git config. Leave
  your changes in the working tree. The coordinator commits (signed). The
  only git commands you may run are `git status`/`diff`/`log`, `git fetch
  origin`, and `git stash` + `git rebase origin/main` + `git stash pop` to
  update your worktree before the final checks (see "Verify before you
  report"). Never in the main checkout.
- **Installs:** project-local dependencies through `pnpm` or Deno only, with
  pinned versions. Prefer few, well-maintained dependencies. Never use `sudo`,
  `brew`, global installs, or change system settings. If you need a system
  tool that's missing, stop and report what you need.
- **No network in tests.** Tests must be deterministic.
- **Svelte:** don't export types from `.svelte` files (`<script module>` or
  `export type`): `deno check` only sees a component's default export. Put
  shared types in a `.ts` file next to the component and re-export them from
  `index.ts`.
- **Worktrees:** never copy a worktree directory; its `.git` file points at
  the shared git directory, so git commands in the copy change the original.
- **Simulators and emulators:** start one only if your task needs a device
  run, never for CI-only or docs work. Name it after your task and give an
  Android emulator a port no one else uses (pick an even number between 5600
  and 5680 and check `adb devices` first). Shut down and delete every device
  you started before you report, and never touch another worker's device.
- **Code rules from the plan:** TypeScript strict. Temporal for time, no
  `Date`/`Date.now`/epoch numbers in `packages/` or `server/`. No
  `Math.random` in rules code. No visible string literals in UI code (message
  catalogs, V2-6). No coordinates in logs.
- **Text:** code comments and docs are plain and short. No marketing tone.
- **Verify before you report. This is required, not optional.**
  1. First bring your worktree up to date: `git fetch origin && git rebase
     origin/main` (commit nothing; if you have uncommitted changes, use
     `git stash`, rebase, `git stash pop`, and resolve conflicts in your own
     files).
  2. Clear local state that can hide errors: delete every `node_modules`
     directory in the worktree (`find . -name node_modules -type d -prune
     -exec rm -rf {} +`) and the caches (`.vite`, `.vitest-cache`,
     `.svelte-kit`, `.pnpm-task-run-state-v1`, `*.tsbuildinfo`), then run
     `pnpm install --frozen-lockfile`. A long-lived worktree's install has
     passed checks that fail on a fresh clone. (If your task adds a
     dependency, update the lockfile with `pnpm install` first, then still
     do this clean frozen install before the final checks.)
  3. Then run the full `deno task check` and the full `pnpm check` on that
     tree, after your last edit, and make them pass. A partial run, a run
     from before your last edit, or a run of only your own files does not
     count.
  4. A failure is not "pre-existing" unless you checked that it also fails
     on a clean origin/main. If it does, say so with the command and output.
     If it doesn't, it's yours to fix.
  5. If a check can't run here (missing tool, machine overloaded), say which
     one and why, and report "Done when: no" — not "yes with a caveat".
  Don't claim something works unless you ran it after your final change.

## UI work: look at what you built

Passing a11y, interaction and type checks says nothing about whether a
component looks right. If your task changes anything visible (`packages/ui`,
`apps/gallery`, `apps/web` screens):

1. Build the gallery and screenshot every story you added or changed with
   Playwright: iOS, Android and web looks; a phone width (390px) and a desktop
   width; light and dark; and German at phone width. Save them under
   `/tmp/<your-task-id>-shots/`.
2. Open the screenshots (the Read tool shows images) and look at each one as
   a designer would: spacing on the token scale and consistent between
   siblings, clear hierarchy, nothing cramped or clipped, text readable,
   alignment, platform conventions (Apple HIG for iOS, Material 3 for
   Android), and motion that looks physical where it should (dice, coins,
   cards). Compare against how a polished native app does the same thing.
3. Fix what looks wrong and screenshot again. Repeat until you would show it
   to the product owner.
4. In your report, list the screenshot folder and what you changed after
   looking.

An Opus design reviewer then reviews the same stories before anything merges.

## Report (your final message, at most 12 lines)

Keep it short: the coordinator's context is shared by many workers. No pasted
command output, no file-by-file lists; summarise.

- Task ID and whether "Done when" is fully met (yes/no; if no, what's missing).
- Files created or changed (grouped, not every file if there are many).
- Commands you ran to verify, with their results, the origin/main commit you
  rebased onto, and confirmation they ran after your last edit.
- Decisions you made that the plan didn't specify.
- Anything you stopped on, deviations you're proposing, or problems you saw.
