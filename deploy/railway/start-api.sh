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

exec litestream replicate -config /etc/litestream.yml -exec /app/jetlag-server
