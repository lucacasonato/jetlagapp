# dev-stack

Supervisor for the local stack (05 §17). Needs Docker (or OrbStack), `mkcert`
and `deno` (see `mise.toml`).

```sh
pnpm dev:setup   # once: mkcert CA + certificate, pull images
pnpm dev:stack   # start everything, Ctrl-C stops it
pnpm dev:smoke   # S3 upload smoke test against the running stack
```

`pnpm dev:stack --pipeline` also builds and starts the map pipeline container
(osmium, GDAL, DuckDB, tippecanoe, pmtiles; the first build takes a few minutes)
and gives the api `MAP_PIPELINE_URL`. `pnpm dev:maps` then runs a build of
Monaco through the api's stub endpoint, follows the progress and checks the
artifacts in the local S3, the offline pack and its size estimate included
(needs network: Geofabrik and Protomaps). `--previous <mapVersionId>` names the
version the build replaces, and the delta from its pack is published and checked
too. The container shares the network of the `s3` service, so it reaches the
bucket at `https://localhost:9443` with the mkcert certificate. Offline check of
the image: `docker run --rm jetlag-map-pipeline:dev selftest`.

## Simulator and emulator

```sh
pnpm dev:stack --ios        # iOS simulator "jetlag-dev"
pnpm dev:stack --android    # Android emulator "jetlag-dev"
pnpm dev:stack --all        # both; add --headless for no device window
pnpm dev:route walking      # play packages/fixtures/gpx/walking.gpx on both
```

While the containers and the api start, each device is booted (created on first
use), gets the mkcert root, and gets the debug shell built and installed. The
apps open once the api is ready. Devices that this run booted are shut down on
Ctrl-C (`--keep-devices` leaves them running).

- iOS: `xcrun simctl keychain <device> add-root-cert`. The simulator uses the
  host's network, so `localhost` works as is.
- Android: `adb reverse` for every port in `REVERSE_PORTS`, and the root goes
  into the user CA store (`/data/misc/user/0/cacerts-added`), which only the
  debug variant trusts. This needs `adb root`, so the AVD uses the newest
  `google_apis` system image (Google Play images are production builds and can't
  be rooted). The AVD is created from `config.ini` if missing (no `avdmanager`
  needed). `ANDROID_HOME` defaults to `~/Library/Android/sdk`.
- Camera and microphone: the AVD has the virtual-scene back camera and uses the
  host microphone. An AVD created before this needs
  `hw.camera.back=virtualscene`, `hw.camera.front=emulated` and
  `hw.audioInput=yes` in its `config.ini`. The iOS simulator has no camera:
  debug builds capture a generated frame or clip (with GPS and location
  metadata, to exercise the strip step) instead.
- The shell loads the bundle in `apps/native/placeholder`, which for now only
  checks that the api is reachable over trusted TLS. Android's log shows the
  result (`[android] bundle: ...`); on iOS take a screenshot
  (`xcrun simctl io <udid> screenshot x.png`).
- `dev:route <walking|train|end_game_approach|file.gpx> [--ios] [--android]
  [--speed <x>]`
  plays a route on the running devices: `simctl location start` on iOS,
  `adb emu geo fix` per fix on Android. `--speed 10` is ten times the recorded
  speed. Ctrl-C stops it.
- Build logs and the emulator log are in `.local/logs/`.
- The api gets `--allow-run=xcrun,adb` when a device is selected, for the local
  push driver (05 §17.4).

Ports are fixed, and `dev:stack` stops with a message that names the busy ones
if another stack is running. `JETLAG_PORT_OFFSET=<n>` shifts every port and the
compose project by `n`, which is how `pnpm e2e:web` runs next to a development
stack. It can't be combined with `--ios`, `--android` or `--all`: the shells are
built for the default ports. The stack also runs the dev OIDC issuer
(`server/src/dev-issuer.ts`, port 8444) and starts the api with `IDP=dev`. It
signs ID tokens for fixture Apple and Google accounts, so sign-in works offline
(05 §17.4). The api trusts it only with `APP_ENV=local|test`.
`GET /<apple|google>/authorize?nonce=<sha256 hex of
the server nonce>&state=…&redirect_uri=…`
shows the account chooser, and `POST /<provider>/token {fixture, nonce}` answers
a token without it.

`dev:setup` is the only command that changes the system trust store: it runs
`mkcert -install` (macOS keychain, browsers; it may ask for your password). Use
`pnpm dev:setup --skip-trust` to only create the certificate in `.local/tls/`,
for example in CI, or set `CAROOT` to keep the CA out of your home directory.
The stack's own clients read the CA from `.local/tls/rootCA.pem`, so they work
without the CA being trusted by the system.

`dev:stack` runs `compose.yaml` (S3 on 9443, Mailpit on 8025 and 1025), creates
the buckets from 05 §3.4 with CORS rules, then starts the api on
`https://localhost:8443` with `MAIL=mailpit` and the mkcert certificate. Ports
and development credentials are in `src/config.ts`. Data of the S3 server lives
in the `jetlag-dev_s3-data` volume (`docker volume rm` to reset it).

Local S3 server: versitygw (pinned by tag and digest in `compose.yaml`). It
supports SigV4 presigned PUT/GET, multipart with `ListParts`, CORS and Range,
and serves TLS itself.

## Media worker

Voice messages, photos and videos become playable only after the media worker
(`workers/media`) has processed them: the client's `complete` call puts a
`media.process` job in the api's `jobs` table, and the api hands it to the
worker at `MEDIA_WORKER_URL`. Without a worker the file stays `uploaded`
("processing" in the app) forever.

`dev:stack` runs the worker with Deno on `http://127.0.0.1:8092` and gives the
api its URL and token. The worker runs ffmpeg, ffprobe, vipsthumbnail and
vipsheader from the host, so install them first:

```sh
brew install ffmpeg vips                     # macOS
sudo apt-get install ffmpeg libvips-tools    # Debian, Ubuntu
```

The stack checks that each of them runs before it starts the worker. When one is
missing, or installed but failing (after a Homebrew upgrade ffmpeg can lose a
library; `ffmpeg -version` shows it and `brew upgrade ffmpeg vips` fixes it),
the stack starts without the worker and says which. `--no-media-worker` leaves
it off on purpose. The e2e suites start their stack with it, like CI, whose
runners have neither tool. The worker's scratch files are in
`.local/media-worker/`. It runs without `--watch`: restart the stack after
editing `workers/media`.

## Without Docker (CI container jobs)

A CI job that runs in a container has no Docker, but can get S3 and Mailpit as
service containers. Point the stack at them and it starts no container:

```sh
JETLAG_S3_ENDPOINT=http://s3:9000 \
JETLAG_MAILPIT_URL=http://mailpit:8025 JETLAG_MAILPIT_SMTP=mailpit:1025 \
pnpm dev:stack
```

`JETLAG_MAILPIT_URL` and `JETLAG_MAILPIT_SMTP` (`host:port`) go together; either
service can be external alone. The stack still creates the buckets and still
serves the api over the mkcert certificate
(`pnpm dev:setup --skip-trust
--skip-images` makes it without Docker). The S3
server is plain http there, so the stack serves it to the api and the browsers
on `https://localhost:9443` through a small proxy (`src/s3-proxy.ts`).
`--pipeline` can't be combined with `JETLAG_S3_ENDPOINT`. See
`.github/workflows/e2e.yml`.
