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
