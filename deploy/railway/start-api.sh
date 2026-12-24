#!/bin/sh
# Start command of the `api` service (05 §10.2): bring back any database that
# is missing from the volume, then run the server under Litestream. On SIGTERM
# Litestream forwards the signal, waits for the server to exit and does a last
# sync before it exits itself (05 §10.4 step 6).
set -eu

: "${DATA_DIR:=/data}"
export DATA_DIR
for name in LITESTREAM_ENDPOINT LITESTREAM_BUCKET LITESTREAM_REGION \
  LITESTREAM_ACCESS_KEY_ID LITESTREAM_SECRET_ACCESS_KEY \
  LITESTREAM_FORCE_PATH_STYLE; do
  eval "value=\${$name:-}"
  if [ -z "$value" ]; then
    echo "start-api: $name is not set; refusing to start without backups" >&2
    exit 1
  fi
done

# A fresh volume (disaster recovery) has no database files. Restore each from
# its replica; do nothing if the file exists or the replica is empty.
for db in main ephemeral; do
  litestream restore -config /etc/litestream.yml \
    -if-db-not-exists -if-replica-exists "$DATA_DIR/$db.db"
done

# Deno's own spans (`Deno.serve`, `fetch`) record `url.full` and `url.query`,
# which can carry tokens and coordinates, and Deno has no hook to clean them.
# So the exporter talks to a local relay that scrubs every payload and forwards
# it to Railway's collector (PLAT-09, deploy/railway/observability.md). This
# fails closed: the exporter always targets the local relay, so if the relay
# isn't running or can't deliver, spans are dropped. There is no path that
# sends them to Railway unscrubbed. `OTLP_EXPORT=off` turns export off.
if [ "${OTLP_EXPORT:-on}" = "off" ]; then
  export OTEL_TRACES_EXPORTER=none OTEL_METRICS_EXPORTER=none \
    OTEL_LOGS_EXPORTER=none
elif [ -n "${OTEL_EXPORTER_OTLP_ENDPOINT:-}" ]; then
  OTLP_SCRUB_UPSTREAM="$OTEL_EXPORTER_OTLP_ENDPOINT" \
    OTLP_SCRUB_HEADERS="${OTEL_EXPORTER_OTLP_HEADERS:-}" \
    /app/jetlag-otlp-scrub &
fi
export OTEL_EXPORTER_OTLP_ENDPOINT="http://127.0.0.1:4318"
export OTEL_EXPORTER_OTLP_PROTOCOL="http/json"
unset OTEL_EXPORTER_OTLP_HEADERS OTEL_EXPORTER_OTLP_TRACES_ENDPOINT \
  OTEL_EXPORTER_OTLP_METRICS_ENDPOINT OTEL_EXPORTER_OTLP_LOGS_ENDPOINT \
  OTEL_EXPORTER_OTLP_TRACES_HEADERS OTEL_EXPORTER_OTLP_METRICS_HEADERS \
  OTEL_EXPORTER_OTLP_LOGS_HEADERS OTEL_EXPORTER_OTLP_TRACES_PROTOCOL \
  OTEL_EXPORTER_OTLP_METRICS_PROTOCOL OTEL_EXPORTER_OTLP_LOGS_PROTOCOL

exec litestream replicate -config /etc/litestream.yml -exec /app/jetlag-server
