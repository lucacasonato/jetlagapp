# Image for the `api` service and the `backup` cron service (05 §10.2, §10.7).
# Build context is the repo root. `api` starts `/app/start-api.sh` (the default
# CMD); `backup` overrides the start command with `/app/jetlag-backup nightly`.

FROM denoland/deno:bin-2.9.5 AS deno

# Litestream release binaries, checked against the checksums published with
# v0.5.21 (checksums.txt on the GitHub release).
FROM debian:bookworm-slim AS litestream
ARG TARGETARCH
ARG LITESTREAM_VERSION=0.5.21
ARG LITESTREAM_SHA256_AMD64=c6bf22d41d4d33a1b7bdcab72babba74f412d20b3404ac4079dd32902c914cb6
ARG LITESTREAM_SHA256_ARM64=9633042e7586712b44412c8e4326175cb27ffd23f44696a2cea82100685be066
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl \
  && rm -rf /var/lib/apt/lists/*
RUN set -eu; \
  case "$TARGETARCH" in \
    amd64) arch=x86_64; sha="$LITESTREAM_SHA256_AMD64" ;; \
    arm64) arch=arm64; sha="$LITESTREAM_SHA256_ARM64" ;; \
    *) echo "unsupported architecture: $TARGETARCH" >&2; exit 1 ;; \
  esac; \
  file="litestream-${LITESTREAM_VERSION}-linux-${arch}.tar.gz"; \
  curl -fsSL -o "/tmp/$file" \
    "https://github.com/benbjohnson/litestream/releases/download/v${LITESTREAM_VERSION}/$file"; \
  echo "$sha  /tmp/$file" | sha256sum -c -; \
  tar -xzf "/tmp/$file" -C /usr/local/bin litestream

FROM node:24-bookworm-slim AS build
COPY --from=deno /deno /usr/local/bin/deno
RUN corepack enable
WORKDIR /src
COPY . .
RUN pnpm install --frozen-lockfile --filter "@jetlag/server..." --filter "@jetlag/backup..." --filter "@jetlag/otlp-scrub..."
# The OTLP scrubbing relay (PLAT-09) must not trace itself, so it is compiled
# before OTEL_DENO is set.
RUN deno compile \
  --allow-net=127.0.0.1,0.0.0.0 --allow-env \
  --output /out/jetlag-otlp-scrub tools/otlp-scrub/src/main.ts
# `deno compile` bakes in the OTel switch from the build environment. Setting
# OTEL_DENO only at runtime leaves a compiled binary without any export.
ENV OTEL_DENO=true
RUN deno compile \
  --allow-net --allow-env --allow-read=/data --allow-write=/data \
  --output /out/jetlag-server server/src/main.ts
# The backup tool needs every permission: without `--allow-all` Deno turns off
# ATTACH, which `VACUUM INTO` depends on (tools/backup/src/snapshot.ts).
RUN deno compile -A --output /out/jetlag-backup tools/backup/src/main.ts

FROM debian:bookworm-slim
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates \
  && rm -rf /var/lib/apt/lists/*
COPY --from=litestream /usr/local/bin/litestream /usr/local/bin/litestream
COPY --from=build /out/jetlag-server /app/jetlag-server
COPY --from=build /out/jetlag-backup /app/jetlag-backup
COPY --from=build /out/jetlag-otlp-scrub /app/jetlag-otlp-scrub
COPY deploy/railway/litestream.yml /etc/litestream.yml
COPY deploy/railway/start-api.sh /app/start-api.sh
# Railway mounts the volume at /data, at container start.
WORKDIR /data
CMD ["/bin/sh", "/app/start-api.sh"]
