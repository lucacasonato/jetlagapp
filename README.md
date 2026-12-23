# JetLag app

A companion app for playing Jet Lag: The Game, Hide and Seek, on web, iOS and
Android. See [PLAN.md](PLAN.md) for the product and technical plan, and
[plan/](plan/) for the detail.

## Setup

Tool versions are pinned in `mise.toml` (Node 24, pnpm, Deno 2.9).

```sh
mise install
pnpm install
```

## Checks

Both run on every pull request.

```sh
deno task check   # deno fmt --check, deno lint, deno check, deno test (server, tools)
pnpm check        # deno fmt --check, deno lint, tsc per package, vitest (packages)
```

## Layout

- `packages/*`: TypeScript libraries (`@jetlag/*`), tested with Vitest.
- `server/`, `tools/*`: Deno code, tested with `deno test`.
- `plan/`, `rules/`: the plan and the rulebook transcription.
