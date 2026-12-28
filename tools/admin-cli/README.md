# Admin CLI

`deno task admin <login|logout|unlock|game|maps>`. Three command groups:
`unlock` (05 §6.6), `game` (replay and verification, and ending load test games)
and `maps` (importing a prebuilt map). All talk to the admin API of one server.
Validation of bank files runs on this machine; everything else is a request.

```
deno task admin login  --env staging
deno task admin unlock diff --edition base-en-1 bank.csv --env staging
deno task admin logout --env staging
```

## Server and sign-in

`--env <env>` picks the server from `JETLAG_ADMIN_URL_<ENV>`, for example
`JETLAG_ADMIN_URL_STAGING`. `--url <url>` overrides it. https only, http only
for localhost. `--env local` (the default) is `https://localhost:8443`.

There is no token to paste. `login` uses a device code, like a TV app (RFC
8628):

1. The CLI asks the server for a code and shows it, such as `BCDF-GHJK`.
2. An admin approves the code in the app or on the web, under Profile > Admin
   sign-in (`/profile/admin`). The row shows only for admins. They must be
   signed in with a passkey or an email code from the last 5 minutes (step-up).
   The screen asks for one when it is missing, then approves.
3. The CLI gets an admin session. It lasts 4 hours, reaches admin routes only,
   and cannot be refreshed. Run `login` again when it ends.

The session is kept in the OS keychain (macOS Keychain, or libsecret through
`secret-tool` on Linux). Without one it goes to
`~/.config/jetlag-admin/credentials.json`, mode 0600 in a 0700 directory. The
token never goes to the screen, the environment or a command line.
`deno task admin logout` ends the session on the server and removes it from the
keychain and the file.

A code lasts 10 minutes. Only 20 can wait at the same time.

## Admin roles

Roles live in the `admin_users` table: one row per admin with the scopes it may
use (`unlock`, `entitlements`, `deploy`, `release`, `games`, `maps`, `errors`).
Only active rows count, and they are read on every request, so switching an
admin off works at once and also ends its CLI sessions. Grants, changes and
sign-ins are written to `admin_audit`.

Roles are made by the operator on the server, never over the API:

```
jetlag-server admin grant   --email <address> --scopes unlock,games [--create]
jetlag-server admin approve --email <address> --code BCDF-GHJK
jetlag-server admin disable --email <address>
jetlag-server admin list
```

Locally: `deno run -A server/src/main.ts admin ... --data-dir .local/data`.

`grant` needs an account with that verified address. `--create` makes the
account when the address has never signed in: you vouch for the address. When it
signs in by email code later, it is the same account. `approve` approves a CLI
code as that admin, from the server shell. It is audited as `by: operator`.

## Step-up for sensitive actions

Account deletion, every admin route and approving a CLI code need a passkey
assertion or an email code from the last 5 minutes. Signing in with email or a
passkey counts. Signing in with Apple or Google does not. Without it the route
answers `403 auth.step_up_required` with
`params: {maxAge: "PT5M", methods: "passkey,email"}`. The client signs in again
with the ceremonies it already has, and retries with the same idempotency key
(the refusal is not stored):

- email: `POST /v1/auth/email/start`, then `POST /v1/auth/step-up/email`
  `{challengeId, code}`
- passkey: `POST /v1/auth/passkey/authenticate/options`, then
  `POST /v1/auth/step-up/passkey` `{challengeId, response}`

The session stays the same. Only its `strong_auth_at` moves. The CLI session is
not asked again: its approval was a step-up and it ends after 4 hours.

## Unlock banks

```
deno task admin unlock validate --edition base-en-1 bank.csv
deno task admin unlock diff     --edition base-en-1 bank.csv --env staging
deno task admin unlock import   --edition base-en-1 bank.csv --env staging --yes
deno task admin unlock retire   --edition base-en-1 retired.csv --reason "leaked" --env staging
deno task admin unlock activate --edition base-en-1 --whole --env staging
```

`validate` sends nothing. `diff` is a dry run on the server. `import` shows the
diff and only writes with `--yes`. Every import is recorded in `unlock_imports`
and `admin_audit`.

## Games

`replay`, `verify-seed` and `verify-geo` read only. Each call is written to
`admin_audit` (kind `game.read`, `game.events`, `game.state`, `game.seed`,
`game.geo_check`) with the game id and counts. Payloads, state, coordinates and
the seed are not.

```
deno task admin game replay      gam_123 --env staging
deno task admin game verify-seed gam_123 --env staging
deno task admin game verify-geo  gam_123 --env staging
```

- `replay` reads the stored event log, folds it with the rules package
  (`refold`, so corrections are applied as in 01 §8.3) and compares the result
  with the state the server holds (`live` for a loaded game, otherwise rebuilt
  from snapshot and log). A difference is printed as paths such as
  `$.pauses[0].note`, never as values: the state holds hider secrets. If the
  server state equals the fold _without_ corrections, the output says the server
  did not refold after a correction. Exit 1 on any difference.
- `verify-seed` checks that the commitment in `GameStarted`, the commitment of
  the game row and the revealed seed (`sha256(seed)`) agree. A game that has not
  ended has no seed: the command then only compares the two commitments. Use
  `--seed-file <path>` (hex) to check a seed you got elsewhere. Never pass a
  seed as an argument.
- `verify-geo` has the server recompute every logged geo answer and curse
  condition on the map version it was computed on (SRV-10). It prints the id,
  kind, subject, map and engine versions of each computation that differs, and
  exits 1 if there is one. Computations from an older engine version can differ
  legitimately: the output shows the versions.

### Ending load test games

```
deno task admin game end-load --run r1 --env staging           # lists, ends nothing
deno task admin game end-load --run r1 --env staging --yes     # ends them
```

For the cleanup after a load test (`docs/load-testing.md`), which leaves its
games running. Needs the `games` scope.

- `--run <name>` is required and is the only selector: the open games whose room
  owner is an account of that `load-seed --run` (`loadtest-<run>-<n>` without an
  email address). Another run, a run with a longer name that starts the same,
  and real accounts never match. There is no way to select all games.
- Without `--yes` it is a dry run: it prints `would end <game id>` for each game
  and ends nothing. `--dry-run` says the same explicitly and cannot be combined
  with `--yes`.
- Each game is ended with `AbandonGame` through its actor, as its host, so the
  log, the room and the streams see an ordinary end. 200 games a call, repeated
  until done. A game the rules refuse to end (such as one that never started) is
  listed with the code and makes the exit code 1.
- A production server refuses unless the request has `allowProduction`. The CLI
  sends it for `--allow-production` and also refuses `--env production` (or
  `prod`) without it. Do not use it on production without the product owner.
- Audit: `game.end_load` for every call (run, `dryRun`, `production`, counts),
  `game.end` for every game that was ended or failed (game id, run, outcome),
  and `game.end_load_refused` for a call a production server refused. They are
  kept two years like the rest of `admin_audit`.

The CLI folds with the machine the server names in `GET /admin/games/{id}`
(`game` for the lifecycle, `play` for the play machine). A server that hosts a
game with another machine adds its name to `src/game/machines.ts`.

## Maps

Staging has no map pipeline or editor yet, so no map is published and nobody can
create a game there. `maps import-fixture` publishes a prebuilt map bundle as a
public map. It needs the `maps` scope.

```
deno task admin maps import-fixture monaco --env staging --dry-run
deno task admin maps import-fixture monaco --env staging
deno task admin maps import-fixture monaco --env staging --owner you@example.com
```

- The CLI reads `packages/fixtures/maps/<name>` on this machine (the loader
  checks it against the pinned manifest hash) and sends the manifest and every
  file in it: the server image does not carry the fixtures. The only fixture
  today is `monaco`.
- The server checks every file against the manifest (size and SHA-256) and reads
  the bundle. Then it puts the manifest and the files in the maps bucket under
  `maps/pm/<mapVersionId>/`, the layout the pipeline uses, including the offline
  basemap. The signed URLs of `GET /v1/map-versions/{id}/access` serve them.
  Last, the map library creates the map and publishes the version. Files go
  first, so a version row never points at missing files.
- The map is `map_fixture_<name>`, `public`, titled `Monaco` (`--title` changes
  it when it is created). It belongs to you, or to `--owner <email>`, who must
  be an active admin with that verified address. A map that exists keeps its
  owner, and another `--owner` is refused (`admin.import_conflict`).
- Safe to repeat. The version is the one the manifest names, so the same content
  is the same version: nothing changes, and files missing from the bucket are
  put back. Changed content is published as the next version of the map.
- `--dry-run` runs every check and the bucket lookups, and changes nothing.
- A production server refuses unless the request has `allowProduction`. The CLI
  sends it for `--allow-production` and also refuses `--env production` (or
  `prod`) without it. Do not use it on production without the product owner.
- Audit: `maps.import` for every call (fixture, map and version ids, outcome,
  counts, `dryRun`, `production`) and `maps.import_refused` for a call a
  production server refused. No file contents, no addresses.

Errors: `admin.import_invalid` (a file is missing, extra or does not match the
manifest, or the bundle does not read), `admin.owner_invalid`,
`admin.import_conflict`, `admin.production_refused`.

## First admin on staging (product owner)

Staging sends mail through Brevo (`MAIL=brevo`). Only the operator shell can
make the first admin, and it can also approve the code when no web app is
deployed there. You need a shell on the `api` service of the staging environment
(Railway dashboard, or `railway ssh` after
`railway link --project jetlagapp --environment staging`) and a checkout of this
repo.

1. Check that staging has `UNLOCK_PEPPERS` and `UNLOCK_PEPPER_CURRENT` set. The
   unlock routes answer 503 without them. Signing in the CLI does not need them.
2. In the `api` shell, make your account an admin:

   ```
   /app/jetlag-server admin grant --data-dir /data \
     --email you@example.com --scopes unlock,games,maps --create
   ```

   It prints your admin id and user id. `admin list` shows the admins.

3. On your machine:

   ```
   export JETLAG_ADMIN_URL_STAGING=https://<staging api host>
   deno task admin login --env staging
   ```

   It prints a code such as `BCDF-GHJK` and waits.

4. Within 10 minutes, open `/profile/admin` on the staging web app (signed in as
   that account) and type the code. Or, in the `api` shell:

   ```
   /app/jetlag-server admin approve --data-dir /data \
     --email you@example.com --code BCDF-GHJK
   ```

5. The CLI prints `signed in with scopes unlock, games, maps` and where it kept
   the session. Now the unlock routes work:

   ```
   deno task admin unlock diff --env staging --edition base-en-1 bank.csv
   ```

6. When done: `deno task admin logout --env staging`. To remove the admin, run
   `jetlag-server admin disable --email you@example.com` in the shell.

The `game` commands read the games the server runs on the play machine
(`machine: play`). `game replay` folds the stored log with its corrections
applied and compares it with the state the server holds. `game verify-seed`
needs a game that has ended. `game verify-geo` needs the game's map version in
the `maps` bucket.

Do not run these against production without the product owner.

## Not covered here

- The `deploy` and `release` scopes open the deploy gate and the live-update
  release routes (`/admin/deploy-*`, `/admin/app/*`) for an admin, with a
  step-up. CI uses a GitHub OIDC credential for the same routes instead
  (`docs/ci-auth.md`). The CLI has no commands for them yet.
- Adding or removing sign-in methods and changing the email need a step-up too
  (05 §5.4). Those routes do not exist yet. Declare `stepUp: true` in their
  policy when they do.

## Tests

`server/src/auth/admin.test.ts` runs roles, step-up and the device-code sign-in
against the real HTTP app. `server/src/game/admin.test.ts` runs the CLI against
the real HTTP app with a real game actor. `server/src/maps/import.test.ts` runs
`maps import-fixture` against the real HTTP app and a fake S3 server.
`src/auth/*.test.ts` cover the session store and the login loop.
`src/game/*.test.ts` cover the fold, the codec and the seed check, including the
play machine on a game with a correction.
