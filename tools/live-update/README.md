# Live-update releases (PLAT-11)

Releases the web app to the Website and to installed apps (05 §1.5, §10.6).

## What a release does

Tag `web-vYYYY.M.P` on `main`. The workflow `.github/workflows/web-release.yml`:

1. names the bundle `<version>-<commit7>` and builds the web app once;
2. uploads source maps to `symbols/js/<bundleId>/` and removes them from the
   build;
3. zips the build, signs the zip (RSA-2048, RSASSA-PKCS1-v1_5 over SHA-256) and
   checks the signature against `apps/native/live-update/public.pem`, the key
   the apps embed. A wrong private key fails the release here;
4. deploys the same files to the Railway Website (when configured);
5. uploads `bundles/<bundleId>/bundle.zip` and `meta.json` to `app-bundles`;
6. registers the bundle with the api (`POST /admin/app/bundles`), which checks
   the hash and the signature again, and puts it on a channel.

The tag picks the channel: `web-v1.2.3` is `production` (starts at 10%),
`web-v1.2.3-beta.1` is `beta` and `-internal.1` is `internal` (both 100%).

The bundle's `requiresNative` is the bridge version it was built with
(`BRIDGE_VERSION`) and `minBuild` of `apps/native/live-update/requires.json`.
Raise `minBuild` in the commit that makes the web app need a newer binary. Apps
whose bridge major differs, whose bridge minor is lower or whose native build is
lower never get the bundle; they keep the newest older bundle that fits.

## The manifest

`GET /v1/app/bundle?platform&native&bridge&channel&device&exclude&current`
answers with the newest bundle on the channel that this shell can run, that the
install has not rolled back from (`exclude`) and whose rollout bucket includes
it (`sha256(device:bundleId) mod 100 < rolloutPercent`), or `204`. Web clients
always get `204`: the Website is the web release. Channels, rollout and freeze
state are in `bundle_channels`, release rows in `app_bundles` (main.db).

`channel` is the channel of the binary: the native shell holds it
(`defaultChannel` of the live-update plugin, from `JETLAG_CHANNEL` when
`cap sync` runs; default `internal`; the native release workflow takes it from
the repository variable `NATIVE_UPDATE_CHANNEL`), and `startNative` reads it
with `getChannel()`. The web bundle does not carry it, so a bundle promoted from
`beta` to `production` is asked for by the production installs. A shell without
a channel does not check for updates. `current` is the bundle that runs now (not
sent by the built-in bundle). The shell asks once per start, so the api counts a
request that names a released bundle as one session of that bundle.

## Rollout and the freeze

```sh
deno task live-update status   --channel production
deno task live-update rollout  --channel production --bundle <id> --percent 50
deno task live-update freeze   --channel production --bundle <id> --reason "..."
deno task live-update resume   --channel production --bundle <id>
deno task live-update withdraw --channel production --bundle <id>   # server-side rollback
```

They need `RELEASE_API_URL` in the environment and a `release` credential. In CI
that is the job's OIDC token, traded at the api (`id-token: write` and
`CI_OIDC_AUDIENCE`). On a laptop use `API_BEARER`. See `docs/ci-auth.md`.

The api counts client error reports per bundle (05 §9.4). A fingerprint that is
new in a bundle (first seen while the bundle ran) is counted. A bundle that is
at most 24 h on its channel is frozen when one such fingerprint has 20 or more
reports in the last hour, or at least 5 reports that are 1% of the bundle's
sessions in that hour, and all its new fingerprints together have at least 3
times the reports the previous bundle's new fingerprints had in the previous
bundle's own first hour (at least 1). A frozen rollout keeps its percentage,
cannot be widened (`resume` first), and logs `bundle.rollout_frozen`. The counts
are in `ephemeral.db` (`bundle_health*`), so an api restart keeps them; a sweep
drops what is older than two hours (fingerprints after 30 days). On a freeze the
api pushes "Rollout frozen" to every device of the active admins with the
`release` scope (`admin grant --scopes release`). Sessions only exist for shells
that send `current`, so the 1% rule starts working with the next native build.

## What the product owner has to do

1. **Make the production signing key** on a trusted machine, once:

   ```sh
   openssl genrsa -out live-update-private.pem 2048
   openssl rsa -in live-update-private.pem -pubout -out live-update-public.pem
   ```

   Keep the private key in the password manager. Never commit it.
2. **Commit the public key** over `apps/native/live-update/public.pem`. The next
   native release (`app-v*`) embeds it; bundles are only accepted by binaries
   built after that. Until then the committed key is a placeholder nobody holds
   the private half of, and `web-release` fails at the signing step. Local
   builds can use their own key (`pnpm native:live-update-key`).
3. **Railway** (not done by this task):
   - `app-bundles` and `symbols` buckets exist (PLAT-05). Create access keys
     that can write them for CI.
   - On `api` (production and staging), set the sealed variables
     `BUNDLES_S3_ENDPOINT`, `BUNDLES_S3_BUCKET` (`app-bundles`),
     `BUNDLES_S3_ACCESS_KEY_ID`, `BUNDLES_S3_SECRET_ACCESS_KEY` and
     `LIVE_UPDATE_PUBLIC_KEY` (the PEM; `\n` for line breaks is fine). Without
     them the manifest answers 503. Also set `CI_OIDC_AUDIENCE` and
     `CI_OIDC_GRANTS`, so that the `web-release` workflow can trade its OIDC
     token for a `release` credential (`docs/ci-auth.md`). Changing variables
     redeploys `api`: go through the deploy gate.
   - Create the `web` Website service (needs CLI-01) and a project token for its
     environment.
4. **GitHub**: create the environment `web-release` with required reviewers and
   a deployment tag rule for `web-v*`, and add:

   | Kind     | Name                                                   | Value                                                             |
   | -------- | ------------------------------------------------------ | ----------------------------------------------------------------- |
   | secret   | `LIVE_UPDATE_PRIVATE_KEY`                              | PEM of the private signing key                                    |
   | variable | `RELEASE_API_URL`                                      | `https://api.<domain>`                                            |
   | variable | `CI_OIDC_AUDIENCE`                                     | the same value as on the api (also fine as a repository variable) |
   | secret   | `BUNDLES_ACCESS_KEY_ID`, `BUNDLES_SECRET_ACCESS_KEY`   | write access to `app-bundles`                                     |
   | variable | `BUNDLES_ENDPOINT`, `BUNDLES_BUCKET`, `BUNDLES_REGION` | the bucket's S3 endpoint, `app-bundles`, region                   |
   | secret   | `SYMBOLS_ACCESS_KEY_ID`, `SYMBOLS_SECRET_ACCESS_KEY`   | write access to `symbols`                                         |
   | variable | `SYMBOLS_ENDPOINT`, `SYMBOLS_BUCKET`, `SYMBOLS_REGION` | the `symbols` bucket                                              |
   | secret   | `RAILWAY_WEB_TOKEN`                                    | Railway project token (optional)                                  |
   | variable | `WEB_WEBSITE_SERVICE`, `WEB_WEBSITE_ENVIRONMENT`       | Website service name, environment (optional)                      |
   | variable | `WEB_ROLLOUT_PERCENT`                                  | first rollout percentage, default 10 for production (optional)    |

   With the optional Railway values unset, the workflow skips the Website deploy
   and still publishes the bundle.

## Switching to the real web app (CLI-01)

The workflow builds `apps/web` when `apps/web/package.json` exists and the
placeholder web layer of `apps/native` otherwise (the `Build the web app` step).
The web build has to read `JETLAG_BUNDLE_ID`, write hidden source maps and put
its output in `apps/web/build`. Remove the placeholder branch then.

## Trying it on the local stack

`pnpm dev:stack --ios` (or `--android`) gives the api the `app-bundles` bucket,
the dev signing key (`pnpm native:live-update-key`) and trust in the dev issuer,
which signs GitHub-shaped OIDC tokens for the release workflow (the audience
`jetlag-dev-ci`; `docs/ci-auth.md`). Release a bundle to the `internal` channel,
which is the channel of the placeholder web layer:

```sh
export DENO_CERT=.local/tls/rootCA.pem
export LIVE_UPDATE_PRIVATE_KEY="$(cat .local/live-update/private.pem)"
export BUNDLES_ENDPOINT=https://localhost:9443 BUNDLES_REGION=us-east-1 \
  BUNDLES_ACCESS_KEY_ID=jetlag-dev BUNDLES_SECRET_ACCESS_KEY=jetlag-dev-secret \
  RELEASE_API_URL=https://localhost:8443 CI_OIDC_AUDIENCE=jetlag-dev-ci \
  ACTIONS_ID_TOKEN_REQUEST_URL='http://localhost:8444/github/token?grant=release' \
  ACTIONS_ID_TOKEN_REQUEST_TOKEN=dev
JETLAG_VARIANT=v2 pnpm --filter @jetlag/native build:web   # JETLAG_FAIL_BOOT=1 fails the boot
deno task live-update package --dir apps/native/dist --out .local/rel \
  --tag web-v2-internal --commit "$(git rev-parse HEAD)" --public-key .local/live-update/public.pem
deno task live-update upload --out .local/rel
deno task live-update register --out .local/rel --channel internal --rollout 100
```

Cold start the app twice: the first start stages the bundle, the second runs it.
A bundle built with `JETLAG_FAIL_BOOT=1` never calls `ready()`; the plugin
resets after `readyTimeout` (10 s) and the app restores the last good bundle.
iOS web view logs are not readable from the host. Point `JETLAG_PACK_CHECK` at
any HTTPS URL to make the placeholder post its log lines to that origin's
`/__log`; on Android `adb logcat -s Capacitor/Console LiveUpdate` shows them.
