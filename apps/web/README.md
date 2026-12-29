# Web app

The Jet Lag web app: a SvelteKit 3 single-page app (05 §1.8) that is also what
the iOS and Android shells embed. Views are `@jetlag/ui`; this app holds the
controllers (V2-17): the HTTP and WebSocket clients, the offline store, the
error reporter, the router.

## Layout

| Path                      | What                                                                                   |
| ------------------------- | -------------------------------------------------------------------------------------- |
| `src/routes/`             | One folder per route of 03 §1.4. Pages only render `<Screen id=…>`                     |
| `src/lib/screens.ts`      | The route table: titles, sign-in need, parent screen, tab. Tested against the folders  |
| `src/lib/controllers/`    | App boot, clients, router back, error capture, return-to, dev probe                    |
| `src/lib/Screen.svelte`   | The stack screen frame of every route (controller)                                     |
| `src/views/`              | Views of this app: props in, callbacks out                                             |
| `src/build/`              | CSP, `_headers` and `config.json` content, shared by the build and the tests           |
| `scripts/finish-build.ts` | After `vite build`: writes `_headers` and `config.json`, checks the policy is in place |
| `scripts/serve.ts`        | Serves `build/` like the Website and forwards the api paths to the local api           |

Route groups: `(app)` is the app context with four tabs, `(plain)` has no shell
(Welcome and the sign-in link), `games/[gameId]` is the game shell with its own
four tabs. Each group has its own `+error.svelte` and a `<svelte:boundary>`, so
a failing screen keeps the tabs around it. A screen without its SCR-* task is a
placeholder (a title and a catalog message). `Screen.svelte` takes the body of a
built one as its children.

Built so far: the invite landing (`/join/:token`), join with a code (`/join`)
and the lobby (`/rooms/:roomId`, SCR-06). Each has a controller in `src/lib/`
(`LobbyScreen.svelte`, `JoinInviteScreen.svelte`, `JoinCodeScreen.svelte`) over
plain classes in `src/lib/controllers/` (`lobby.ts`, `rooms.ts`, `join.ts`) that
a test can drive with a fake api, and views in `src/views/` that take props
only. The lobby reads the room again every three seconds, because rooms have no
realtime stream yet.

## Sign-in (SCR-01)

`/welcome`, `/sign-in`, `/sign-in/email`, `/sign-in/code`, `/sign-in/passkey`,
`/sign-in/profile`, `/auth/link/:token` and `/auth/social/callback` are the
screens of 03 §3. The controllers are `SignInFlow` (email code, magic link,
passkeys, Apple and Google, `lib/controllers/sign-in.ts`), `Account` (the
profile) and `Primers` (the permission primer:
`app.primers.ask("notifications")` shows the sheet and answers when the person
has decided). The session is the api's: an HttpOnly refresh cookie, traded for
tokens at boot.

- Apple and Google go through `lib/controllers/social.ts`. With
  `JETLAG_DEV_IDP_URL` both buttons open the dev issuer's account chooser and
  come back to `/auth/social/callback`. Without it, Google uses its own endpoint
  and Apple its JS script, each only when its client id is set.
- A build with a dev issuer also sets `globalThis.__jetlagDev.askPrimer(kind)`
  so the E2E suite can open a primer before a screen does.
- The shells will run passkeys and the provider sheets through the bridge
  (`TODO(NAT-06)` in `passkeys.ts`, `social.ts`, `app.ts`).

The copy is in `messages/en` (draft, `messages/VOICE.md`). `pnpm messages`
compiles it into `src/generated/` (not committed).

## Notifications (SCR-16)

- **Where a tap opens.** `@jetlag/api` (`notifications.ts`) holds one row per
  notification of 03 §7.2 (`NOTIFICATION_TYPES`: message key, category, target
  screen) and builds the route from ids (`notificationRoute`). The server writes
  that route into every push (`server/src/push/settings.ts`, `pushRouting`), and
  `reminders.ts` writes it into local notifications. A tap reaches the page the
  same way on every platform: the service worker's `notificationclick` posts to
  a window or opens one at the route, the shells report `push.tap` over the
  bridge (a cold start too: they keep the tap until a listener exists).
  `AppRoot` goes to `tapDestination` (`controllers/notification-taps.ts`). A
  route names no `?from=`, so the page picks its own tab (a question stays over
  the third tab). A route with no screen in this version opens the start. A
  signed-out person goes to Welcome and comes back to the route after sign-in
  (`return-to.ts`).
- **Settings.** Profile → Notifications (`/profile/notifications`,
  `NotificationsScreen` over `NotificationSettingsModel` and
  `NotificationsView`) edits the account's settings
  (`GET`/`PUT /v1/me/notifications`). Questions, deadlines, turns, curses and
  pauses have no switch (03 §7.4). The server reads the settings for every push
  (`PushService`, option `settings`): a switched-off category, the master
  switch, quiet hours outside a game day and hiding details are applied before
  anything is queued.

## Run it

With the local stack (`pnpm dev:setup` once, then `pnpm dev:stack`):

```sh
pnpm --filter @jetlag/web dev       # Vite, https://localhost:5173
pnpm --filter @jetlag/web build && pnpm --filter @jetlag/web preview
                                    # the built files, https://localhost:4173
```

Both forward `/v1`, `/healthz`, `/readyz` and `/internal/dev` to the api at
`https://localhost:8443` (`JETLAG_API_URL`, moved by `JETLAG_PORT_OFFSET`). The
page and the api then share an origin: the api has no CORS for browsers yet, and
the refresh cookie is `SameSite=Strict`. They use the stack's certificate from
`.local/tls` when it exists. `5173` and `4173` are in the api's `WEB_ORIGINS`.

`pnpm e2e:web` builds the app, serves the build with `scripts/serve.ts` on its
own port set and runs `tools/e2e/web/app.spec.ts` against it.

## Build

```sh
pnpm --filter @jetlag/web build     # build/: static files, SPA fallback in index.html
```

Settings are environment variables at build time, and end up in
`build/config.json` and in the policy:

| Variable                  | Meaning                                                                                                  |
| ------------------------- | -------------------------------------------------------------------------------------------------------- |
| `JETLAG_PUBLIC_API_URL`   | Origin of the api. Unset: the page's own origin (dev and preview proxy)                                  |
| `JETLAG_BUCKET_ORIGINS`   | Comma separated bucket origins that clients upload to and read from                                      |
| `JETLAG_BUNDLE_ID`        | Names the build: source maps and error reports use it                                                    |
| `JETLAG_DEV_IDP_URL`      | Local and staging: the dev issuer behind Sign in with Apple and Google                                   |
| `JETLAG_APPLE_CLIENT_ID`  | The Apple Services ID. Set, it adds Apple's script and endpoint to the policy                            |
| `JETLAG_GOOGLE_CLIENT_ID` | The Google OAuth client id for the web                                                                   |
| `JETLAG_APP_ENV`          | `local`, `staging` or `production` (unset is production). Test tools are built in only for the first two |

### Simulated location (local and staging only)

On the in-game Map tab, Alt/Option+L arms "set location": the next click on the
map is where this device is. Alt/Option+L again, or Esc, cancels. Shift+Alt/
Option+L, or "Stop simulating" on the chip, goes back to the real position. The
Game tab's Map section has the same, for a phone with no keyboard. The position
is kept per tab session (`sessionStorage`) and reaches everything that asks
where the device is: the map's dot and following, distances, a place's details,
the position of a shared location and of a radar or thermometer answer. The
game's server reads positions too (the end game, the tracker, a hider's anchor,
what it works out when a question is asked), so the page also sends the made-up
position every few seconds, marked `sim: true`. A server with
`APP_ENV=production` drops those fixes; any other keeps them, and for 20 seconds
after one it ignores the account's real fixes (a shell's own sharing runs on
beside the simulator). That is what lets one tester play both sides.

It is in the dev server and in builds with `JETLAG_APP_ENV=local|staging`. Any
other build leaves the code out (`vite.config.ts` replaces
`import.meta.env.JETLAG_SIMULATED_LOCATION` with `"0"`), `config.json` then has
no `appEnv`, and `scripts/finish-build.ts` fails a production build that still
carries it.

### Skip the hiding period (local and staging only)

In the same Testing section of the Game tab, "Skip the hiding period" (a hold,
or a swipe on a phone) ends the rest of the hiding period now. It shows once
this device knows the hider team has confirmed its station, which only the hider
team's devices do. It sends `TestSkipHiding`, and the server's rules end the
period by the code the timeout uses (`HidingPeriodEnded`, `ZoneChanged`, the
feed line and the notifications), at the server's clock. A `TestHidingSkipped`
line stays in the log, and the audit log marks it as testing. A server with
`APP_ENV=production` refuses the intent (`error.test_tools_disabled`), and the
page behind the button has the same build gate as the simulator
(`lib/SkipHiding.svelte`, marked `data-skip-hiding` for `finish-build.ts`).

### Where the position comes from

`lib/controllers/device-location.ts` is the one provider. In the iOS and Android
shells it reads the shell's own location service through `bridge.location`
(`getCurrent`, `startWatch` and `location.fix` events, capability
`location.foreground.v1`), the one the run's background sharing uses, so the OS
asks once, in the app's name, and not a second time for the web view's origin.
On the web, and in a shell too old to have the capability, it reads
`navigator.geolocation`. The permission primers and the lobby's readiness row
read the shell's permission the same way.

The live-update channel is not a build setting: the native shell holds it
(`apps/native/capacitor.config.ts`), and `startNative` reads it from there.

`build/_headers` is the Website's header file (05 §13): the full policy plus
`frame-ancestors 'none'`, HSTS with preload, `Referrer-Policy`,
`Permissions-Policy` and `nosniff`. The same policy is a `<meta>` tag in
`index.html`, so it also applies in the shells. SvelteKit starts the app with
one inline script and allows it by hash. `scripts/finish-build.ts` moves it to
`_app/immutable/boot.<hash>.js`, drops the hash and fails the build on any
inline script or script allowance left in the page (`src/build/security.ts`).
The policy allows `jetlag-pack:` in `connect-src` and `worker-src` (NAT-07b)
and, besides our own files, only the api, its socket and the bucket origins. The
one inline allowance is `style-src-attr 'unsafe-inline'`: the components set
custom properties through `style` attributes. Scripts and stylesheets get none.
Zod's code generation is turned off (`src/lib/zod.ts`) because it needs `eval`.

Source maps are written hidden. A release uploads them and removes them from the
output, then checks that none is left:

```sh
JETLAG_BUNDLE_ID=2026.12.25-1 JETLAG_PUBLIC_API_URL=https://api.<domain> \
JETLAG_BUCKET_ORIGINS=https://<bucket endpoint> \
SYMBOLS_ENDPOINT=… SYMBOLS_BUCKET=… SYMBOLS_ACCESS_KEY_ID=… SYMBOLS_SECRET_ACCESS_KEY=… \
  pnpm --filter @jetlag/web run build:release
```

## Service worker (CLI-05)

`src/service-worker.ts` is bundled by SvelteKit to `build/service-worker.js`;
the logic is in `src/worker/` (tested with fakes) and `src/lib/packs/`. The page
registers it itself (`lib/controllers/web-shell.ts`, production builds only,
never in a shell), so there is no inline registration script.

- **Shell.** One cache per build (`jl-shell-<version>`), filled completely at
  install from the build manifest plus `config.json`. A failed file fails the
  install and the old build stays. Any route answers with the cached
  `index.html`, so a deep link starts offline. The api, `/.well-known/` and
  `_app/version.json` are never touched. `config.json` is read from the network
  first; a different `bundleId` than the installed one makes the worker look for
  its new script at once.
- **Update.** A new worker waits. The page swaps it in (`jetlag.skip-waiting`,
  then reload) when `canApply` allows, today outside `/games/`; otherwise the
  browser swaps at the next cold start. A page that stays open checks every 30
  minutes, and when it comes back to the front or online.
- **Push.** The worker shows `title` and `body` of the server's payload and
  reads only `tag`, `requireInteraction` and the ids `route`, `gameId`,
  `subject`, `notification`. Images, icons, actions and other fields are
  dropped; an unreadable payload shows the generic catalog text. A tap focuses
  an open window and posts the route to it (the bridge's `push.tap`, handled in
  `AppRoot`), or opens a new window at the route.
- **Packs.** `bridge.packs` on the web (`lib/packs/`) downloads into OPFS,
  verified per 8 MiB chunk and resumable (`seek()` then `write()`, no rename,
  SPK-S2). The worker answers `GET /_packs/<mapVersionId>/<file>` from OPFS with
  Range support, so `packSource` and GL JS work as in the shells. `baseUrl`
  fails until the worker controls the page, and `packSource` then falls back to
  the network.

`tools/e2e/web/service-worker.spec.ts` covers install, offline start, update,
push (Chromium, DevTools protocol) and packs in Chromium, Firefox and WebKit:

```sh
pnpm --filter @jetlag/web build && PORT=4990 node apps/web/scripts/serve.ts &
E2E_WEB_URL=http://localhost:4990 pnpm --filter @jetlag/e2e exec playwright test web/service-worker.spec.ts
```

## Deploy the preview (Railway Website, PLAT-05)

Not done by this task: nothing in Railway was changed. To create the `web`
Website service in the `staging` environment (05 §10.2):

1. Source: the GitHub repository, branch `main`, with PR previews on.
2. Build command:
   `pnpm install --frozen-lockfile && pnpm --filter @jetlag/web run build`. The
   build needs Node 24, pnpm and Deno (versions in `mise.toml`): `pnpm messages`
   runs the i18n compiler with Deno.
3. Publish directory: `apps/web/build`. SPA fallback on. Railway reads
   `_headers` from the published directory.
4. Variables at build time: `JETLAG_PUBLIC_API_URL` (the staging api's public
   URL), `JETLAG_BUCKET_ORIGINS` (the media and the maps bucket: the map reads
   its files from the signed links of `mapVersions.access`), `JETLAG_BUNDLE_ID`
   (the commit). Native builds take the same `JETLAG_BUCKET_ORIGINS`
   (`apps/native/scripts/build-web.sh`).
5. Add the Website's origin to `WEB_ORIGINS` of the `api` service (it is also
   the origin of magic links), and to the CORS rules of both buckets, with
   `capacitor://localhost` and `https://localhost` for the shells. The maps
   bucket needs `GET` and `HEAD`, any request header (the basemap is read with
   `Range`) and `Content-Range` exposed.

Before a deployed preview can sign in or load anything, two things are needed
that this app does not provide:

- **Credentialed CORS on the api** (`server/src/server.ts` has the TODO: the
  allow-list, preflight and `Access-Control-Allow-Credentials` for the refresh
  cookie). A static Website is another origin than the api.
- The SPA fallback must also serve paths with a dot in the last segment, such as
  `/auth/link/vch_abc.def`. `scripts/serve.ts` does. Check the Website does too.
