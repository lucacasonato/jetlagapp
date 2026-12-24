# Admin CLI

`deno task admin <group> <command>`. Two groups: `unlock` (05 §6.6) and `game`
(replay and verification). Both talk to the admin API of one server. Validation
of bank files runs on this machine; everything else is a request.

## Setup

| Variable                 | Meaning                                                               |
| ------------------------ | --------------------------------------------------------------------- |
| `JETLAG_ADMIN_TOKEN`     | Access token of an admin user. Sent as a bearer token. Never printed. |
| `JETLAG_ADMIN_URL_<ENV>` | Base URL for `--env <env>`, for example `JETLAG_ADMIN_URL_STAGING`.   |
| `--url <url>`            | Overrides the above. https only, http only for localhost.             |

`--env local` (the default) is `https://localhost:8443`.

The token is a normal access token. It lasts 15 minutes and the CLI does not
refresh it. Set it in the shell for one session and do not put it on a command
line or in a file in the repository.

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

All three commands read only. Each call is written to `admin_audit` (kind
`game.read`, `game.events`, `game.state`, `game.seed`, `game.geo_check`) with
the game id and counts. Payloads, state, coordinates and the seed are not.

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

The CLI folds with the machine the server names in `GET /admin/games/{id}`
(`game` for the lifecycle, `play` for the play machine). A server that hosts a
game with another machine adds its name to `src/game/machines.ts`.

## Against staging

Staging cannot run these commands yet. What is missing, in order:

1. **Games on staging.** The server starts no games until SRV-13 wires the play
   machine and the room config into `server/src/main.ts`. The same task passes
   `adminGames` (see `AdminGames` in `server/src/game/admin.ts`) to the app,
   with the geo engine as `geo` and the seed decryption as `openSeed`. Until
   then the game routes answer 503 and the unlock routes work.
2. **Admin scopes.** The authenticator grants no admin scope to anyone
   (`TODO(ADM)` in `server/src/auth/mod.ts`), so every admin route answers 403
   on a real server. The admin task (AUTH-05, role and passkey step-up) grants
   the scopes `unlock` and `games` to users with an active `admin_users` row.
3. **An admin user.** The product owner signs in on staging with their own
   account and inserts the row on the `api` service (Railway shell, volume
   `/data`):

   ```
   sqlite3 /data/main.db "INSERT INTO admin_users (id, user_id, created_at)
     VALUES ('adm_' || lower(hex(randomblob(8))), '<their user id>', strftime('%Y-%m-%dT%H:%M:%fZ','now'))"
   ```

   The user id is `GET /v1/me` of their session. Do this once per admin. Whether
   the api image ships the `sqlite3` binary is not checked; if it does not, the
   insert needs a one-off script run against the volume.
4. **A token.** After sign-in, the `accessToken` of the session response is the
   value for `JETLAG_ADMIN_TOKEN`. It expires after 15 minutes: sign in again
   for the next session.

Then:

```
export JETLAG_ADMIN_URL_STAGING=https://<staging api host>
export JETLAG_ADMIN_TOKEN=<access token>   # type it in, do not echo it
deno task admin unlock diff --env staging --edition base-en-1 bank.csv
deno task admin game replay gam_123 --env staging
```

Do not run these against production without the product owner.

## Tests

`server/src/game/admin.test.ts` runs the CLI against the real HTTP app with a
real game actor. `src/game/*.test.ts` cover the fold, the codec and the seed
check, including the play machine on a game with a correction.
