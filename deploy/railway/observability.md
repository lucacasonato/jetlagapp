# Observability setup (PLAT-08, 05 §9)

Parts of this are not in `railway.ts` because the IaC schema has no field for
them. This file records what exists and how to recreate it.

## In `railway.ts`

- `tracing: { enabled: true }` on `api`. Railway injects `OTEL_EXPORTER_OTLP_*`
  on the next deploy.
- `OTEL_DENO=true` and `OTEL_DENO_CONSOLE=ignore` as service variables.
- `api.Dockerfile` sets `ENV OTEL_DENO=true` before `deno compile`. A compiled
  Deno binary reads the OTel switch at **compile time**; the runtime variable
  alone leaves it silent (checked locally against an OTLP receiver).

## App metrics

`server/src/metrics.ts` defines `jetlag.http.server.duration`,
`jetlag.timer.lateness`, `jetlag.event_loop.lag` and `jetlag.process.rss`. They
go out over the OTLP endpoint Deno is given. Railway's docs say its receiver
"accepts traces only", so whether it takes these metrics is unconfirmed. After
the next deploy of `main` check:

    railql-validate: metric jetlag.http.server.duration{service=api}
    railql-query:    spans{service=api component=service}

If the metric is unknown after a few minutes, Railway is not ingesting custom
metrics. Set `OTEL_METRICS_EXPORTER=none` on `api` to stop export errors in the
logs and tell the plan owner.

## Deploy outage (PLAT-06)

On boot the api records the outage from the old process's last heartbeat to its
own ready: the log line `deploy.outage{outage, boot, from, readyAt}`, the
histogram `jetlag.deploy.outage` (seconds), and `lastOutage` in
`GET /admin/deploy-readiness`. Target 30 s, budget 120 s (05 §10.4). Add a panel
for `jetlag.deploy.outage` once custom metrics resolve (above). Until then read
the log line with `logs{service=api event=deploy.outage}`.
`deno task deploy-gate probe` measures the same thing from outside.

## Dashboard panels (staging, created with `update-observability-dashboard`)

Memory vs limit, volume free, CPU, server errors by event, server span p95 by
name, client errors by fingerprint. Add the custom-metric panels (§9.2) once the
metrics above resolve, for example
`metric jetlag.http.server.duration{service=api} | p95` by `http.route`,
`jetlag.timer.lateness` p99, `jetlag.event_loop.lag` p99.

## Monitors (manual)

`create-monitor` only attaches to service-metric blocks, and the tools can't
create those. In the dashboard use Add block, then a service metrics block (CPU,
memory, disk, network egress) for `api`, then add a monitor to each. Starting
thresholds: CPU above 0.8 vCPU, memory above 80% of the limit, disk above 80%
used, egress to be set after the first measurements.

## Email send breaker (SEC-02)

When too many sign-in mails go out, the api stops sending and logs
`auth.send_breaker_open{count, max, window, cooldown}` at level `error`, once
per trip: `logs{service=api @event=auth.send_breaker_open}`. Page on it. The
breaker closes after the cooldown. `auth.proof_refused` (warn) counts sends
without a valid proof, `auth.rate_limited` the per-address limits. See
`docs/email-send-abuse.md`.

## Webhook to the pager relay (manual until the destination is chosen)

Webhooks are project-wide. Events: `Deployment.failed`, `Deployment.crashed`,
`Deployment.oom_killed`, `Monitor.triggered`, `Monitor.resolved`,
`VolumeAlert.triggered`, `VolumeAlert.resolved`. Railway does not sign payloads,
so add a custom header `Authorization: Bearer <PAGER_RELAY_SECRET>`.

`tools/pager-relay` receives `POST /alert`, checks the secret and forwards to
`PAGER_DESTINATION_URL` as JSON (`PAGER_DESTINATION_KIND=json`) or as a Pushover
form (`pushover`, needs `PAGER_PUSHOVER_TOKEN` and `PAGER_PUSHOVER_USER`). It
answers 502 when the destination fails, so Railway retries. Run it where it can
be reached from Railway, then:

    create-webhook url=https://<relay>/alert
    update-webhook ... headers Authorization
    test-webhook ...

## Scrubbing Deno's own spans (PLAT-09)

Deno's built-in spans for `Deno.serve` and `fetch` record `url.full`, `url.path`
and `url.query`. Deno has no span processor or switch to change that. Setting
the attribute again on the active span does not help either: the export then
holds both the old and the new value (checked against a local collector on Deno
2.9.5). Tokens, coordinates and signed URLs can be in a URL, so exported spans
go through a relay.

- `tools/otlp-scrub` is a small process (`/app/jetlag-otlp-scrub`, compiled
  without `OTEL_DENO`, so it does not trace itself). It listens on
  `127.0.0.1:4318`, drops `url.query` and `url.fragment`, cleans `url.full`,
  `url.path` and every other string attribute with `@jetlag/api/scrub` (tokens,
  emails, IPs, coordinates, query strings), drops geo keys, and forwards to the
  collector with its headers.
- `start-api.sh` always points the api exporter at the relay (`127.0.0.1:4318`,
  `OTEL_EXPORTER_OTLP_PROTOCOL=http/json`) and starts the relay when
  `OTEL_EXPORTER_OTLP_ENDPOINT` is set. It fails closed: if the relay isn't
  running, can't read a body (it answers 415 to anything but JSON) or can't
  deliver (collector refuses JSON, is down, returns 4xx/5xx), the spans are
  dropped. Nothing is ever sent to Railway unscrubbed, and there is no setting
  that does that.
- Failures are counted and logged as one `otlp_scrub.forward_failed` line per
  minute at most (`reason`, `status`, `failures` since the last line,
  `totalFailures`). Query it with
  `logs{service=api @event=otlp_scrub.forward_failed}`.
- Kill switch: `OTLP_EXPORT=off` on `api` sets all three OTel exporters to
  `none`, so nothing is exported at all.
- Custom spans (`withSpan`) are also scrubbed when created
  (`server/src/otel.ts`).
- `tools/otlp-scrub/src/e2e.test.ts` runs a real Deno process with
  `OTEL_DENO=true` against the relay and a fake collector and checks that
  nothing sensitive arrives. A control run without the relay checks that the
  same spans do carry the secrets, so the test shows the relay is what scrubs.

Not verified on Railway: that its collector accepts OTLP/JSON (the OTLP spec
requires protobuf, JSON is optional), and which endpoint variables it injects.
The relay assumes one base endpoint (`OTEL_EXPORTER_OTLP_ENDPOINT`) with the
standard `/v1/traces`, `/v1/metrics` and `/v1/logs` paths. After the next
staging deploy check that spans still show up
(`railql-query: spans{service=api}`) and look for `otlp_scrub.forward_failed`
lines. If the collector refuses JSON, no spans arrive until the plan owner picks
a way forward: a relay that re-encodes to protobuf, or `OTLP_EXPORT=off`.

## Push providers (SRV-20)

With `PUSH=real` or `sandbox` the api starts with whichever push providers have
credentials: APNs (`APNS_KEY`, `APNS_KEY_ID`, `APNS_TEAM_ID`), FCM
(`FCM_SERVICE_ACCOUNT`) and Web Push (`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`,
`VAPID_SUBJECT`). A provider with some of its variables set is a config error
that names the missing one (`parseConfig`, so a config dry run catches it). A
provider with none set is disabled:

- The api logs one `warn` line per disabled provider at start,
  `@event=push.provider_disabled` with `platform` (`ios`, `android` or `web`)
  and `variables`. Query it with
  `logs{service=api @event=push.provider_disabled}`.
- Pushes to that platform are not sent. Their `push_outbox` rows end as `failed`
  after one attempt, and `push.result` logs `status=disabled` at debug level.
  Nothing is retried.
- `/readyz` does not depend on push providers.

Set the variables and redeploy to enable a provider.

## Client errors (PLAT-09)

- `POST /v1/telemetry/errors`: public, 64 KB body, 20 reports per batch, 30
  reports/min per `deviceId`, 300/min per /24 (/48), sampling per fingerprint
  above 1000/min. Scrubbed again on receipt, stored in `client_errors`
  (`ephemeral.db`), logged as `@event=client_error`.
- Source maps: the web build runs
  `deno task symbols:upload-js --dir <dist>
  --bundle-id <id>` with
  `SYMBOLS_ENDPOINT`, `SYMBOLS_BUCKET`, `SYMBOLS_ACCESS_KEY_ID`,
  `SYMBOLS_SECRET_ACCESS_KEY` (and `SYMBOLS_REGION`). Maps land in `symbols`
  under `js/{bundleId}/{path}.map` and are removed from the build output. Build
  with `sourcemap: "hidden"`.
- `GET /admin/errors` and `GET /admin/errors/{fingerprint}` (admin scope
  `errors`) list fingerprints and return the sample stack resolved through the
  maps. Until the S3 driver exists (SRV-07a) the api reads maps from its one
  blob store.

### Native crash capture (NAT-08)

- iOS: MetricKit crash, hang, CPU and disk-write diagnostics. Android: JVM
  crashes from an uncaught exception handler, native crashes (tombstone, API
  31+) and ANRs from `ApplicationExitInfo` (API 30+). Native code scrubs and
  sends them to `POST /v1/telemetry/errors` on the next launch, with
  `release.bundleId = "native"` and the build number of the binary that crashed.
  CPU and disk-write exceptions are sent as kind `hang` (the wire format has no
  kind for them), told apart by `name`.
- The api does not resolve native stacks (05 §9.4: offline on demand, so Xcode
  tooling stays off Railway). `GET /admin/errors/{fingerprint}` shows them with
  `symbolication: "unsupported"`. To resolve one, save that JSON and run
  `deno task symbols:resolve --report <file> --fetch` (needs the `SYMBOLS_*`
  variables with read access; iOS also needs Xcode for `atos`). `--dsym <dSYM>`
  or `--mapping <mapping.txt>` use local files instead.
- The store-release workflow uploads
  `symbols/ios/{nativeBuild}/JetLag.app.dSYM.zip` and
  `symbols/android/{nativeBuild}/mapping.txt` after each build. The product
  owner sets, in the `store-release` environment: secrets `SYMBOLS_ENDPOINT`,
  `SYMBOLS_BUCKET`, `SYMBOLS_ACCESS_KEY_ID`, `SYMBOLS_SECRET_ACCESS_KEY` (a
  write key for the `symbols` bucket) and the variable `SYMBOLS_REGION`. Native
  symbols are kept for every build still in the stores, so the bucket needs no
  expiry rule for `ios/` and `android/`.
