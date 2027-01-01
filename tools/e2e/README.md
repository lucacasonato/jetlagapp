# e2e

End-to-end harness on the local stack (05 §11.4, §17.6). Needs what
`pnpm dev:stack` needs (Docker, `pnpm dev:setup` run once), and for the browsers
`pnpm --filter @jetlag/e2e exec playwright install`.

```sh
pnpm e2e:web      # Playwright: Chromium, WebKit, Firefox
pnpm e2e:ios      # iOS simulator shell
pnpm e2e:android  # Android emulator shell
pnpm e2e:mixed    # both shells and a Chromium browser, one stack
```

Add `--headless` for no simulator or emulator window, and `-- <args>` to pass
arguments to `playwright test`, for example
`pnpm e2e:web -- --project=chromium`.

Each run starts `tools/dev-stack` with `CLOCK=sim` and its own data directory
(`.local/e2e/<suite>/`), runs the suite and stops the stack.

- **Shards.** CI runs the web suite as `-- --project=<browser> --shard=i/3`.
  That flag is not Playwright's (which splits by test count, and counts a
  skipped `-shots` test like a slow one): `src/shards.ts` deals the spec files
  out by the seconds in `shard-timings.json`, longest first onto the lightest
  shard, and a spec that is not in the file counts as a median one. Every run
  prints the time of each spec file and writes `spec-timings.json` to the
  artifacts folder; after adding or slowing specs, run
  `pnpm e2e:web -- --project=webkit` unsharded and `deno task e2e:timings` to
  rewrite the file. Keep each shard under 6 minutes; add a shard only when
  balancing can't.
- **Ports.** The web suite uses its own port set (`JETLAG_PORT_OFFSET=10000`,
  api on 18443, Mailpit on 18025) and compose project, so it runs next to
  `pnpm dev:stack`. The native shells are built for the default ports, so the
  iOS, Android and mixed suites need those free. A busy port stops the stack
  with a message that names it.
- **Sim clock.** `src/clock.ts` reads and moves the server clock through
  `/internal/dev/clock` (`server/src/dev.ts`, local and test only):
  `clock.advance("PT30M")`. Only exact durations are accepted. Move it only for
  what the test is about (a hiding period, a cooldown), not for rate limits: the
  runner starts the stack with `E2E_RATE_LIMIT_BYPASS` and the web server adds
  that token to every api request it forwards (`src/env.ts`,
  `RATE_LIMIT_BYPASS`), so the api does not rate limit a run. Only a local or
  test api accepts the variable.
- **Mail.** `src/mailpit.ts` reads the code that the api mailed:
  `mail.waitForCode(address, { ignore: await mail.knownIds(address) })`. The
  code pattern (six digits) is a placeholder until AUTH-02 sets the template.
- **Passkeys.** `src/webauthn.ts` attaches a virtual authenticator through the
  DevTools protocol. Chromium only. Native passkeys need a public domain and
  can't run on a simulator against `localhost` (05 §17.3).
- **Reading a shell.** The iOS web view console can't be read from tools. The
  placeholder page reports its state to `/internal/dev/probe`, and
  `src/probe.ts` waits for it. The same route serves the web fixture pages. The
  web app (`apps/web`) reports its own state the same way
  (`lib/controllers/probe.ts`).
- **Maestro** flows are in `maestro/`. Maestro is a system tool, not an npm
  package (https://maestro.mobile.dev). Without it the native suites run the
  probe smoke only; `E2E_REQUIRE_MAESTRO=1` makes a missing Maestro an error.
  `maestro/push-tap/android.yaml` (opt-in, run by hand) starts the Android app
  from a notification tap and checks it opens the route (SCR-16).

A failed run keeps `.local/e2e-artifacts/<suite>/`: `stack.log`,
`containers.log`, `mailpit-messages.json`, `probes.json`, `clock.json`, the
database files in `data/`, `event-log.json` (the `game_events` table), and for
web the Playwright report, traces and videos, for native a screenshot, the
device log and a screen recording. CI uploads that directory.

- **Accounts and rooms.** A spec signs an account in through the web origin with
  `src/accounts.ts` (`signIn`): the refresh cookie lands in the browser context
  and the page restores the session from it, and the returned `Session` makes
  api calls for that account. The api accepts that cookie from the suite's web
  origin because the stack sets `WEB_ORIGINS` (`tools/dev-stack/src/config.ts`).
  `src/provision.ts` gives an account the base game and a published map by
  writing the stack's database (`E2E_DATA_DIR`, set by `pnpm e2e:web`), as the
  bots do; the stack's seed will replace it. `web/lobby.spec.ts` uses all three.

- **Unlock bank.** `web/unlock.spec.ts` needs unlock questions with known
  answers. `src/unlock-bank.ts` holds made-up words at made-up positions (never
  text from the game), and `src/unlock.ts` (`seedBank`) imports them through the
  server's own unlock service (`tools/simbot/src/seed-bank.ts`, under Deno) and
  switches the editions on. The server picks the question at random, so a spec
  reads the page off the screen and looks the word up in the bank.
  `web/unlock-shots.spec.ts` takes the design-review pictures when
  `E2E_SHOTS_DIR` is set.

`web/sign-in.spec.ts` runs the web sign-in flows: the email code, the magic
link, passkeys (Chromium), Apple and Google through the dev issuer, the profile
step and the permission primer. The game flows are marked `TODO` in
`web/smoke.spec.ts`, `mixed/mixed.spec.ts` and `maestro/smoke.yaml`, with the
steps each one will take.

`android-back/back-flow.ts` walks the Android back button and the back gesture
on an emulator (sign-in, Games, a game's tabs, Profile, the reaction layer, a
question opened from the Feed). It is a script and not a suite: it needs a
running stack, a debug build installed on the emulator, and the emulator's
serial, and it refuses a serial that is not an emulator's. The command is in its
header.
