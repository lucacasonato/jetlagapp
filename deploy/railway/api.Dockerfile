# Image for the `api` service (05 §10.2). Build context is the repo root.
# TODO(PLAT-07): add Litestream and start with `litestream replicate -exec`.

FROM denoland/deno:bin-2.9.5 AS deno

FROM node:24-bookworm-slim AS build
COPY --from=deno /deno /usr/local/bin/deno
RUN corepack enable
WORKDIR /src
COPY . .
RUN pnpm install --frozen-lockfile --filter "@jetlag/server..."
RUN deno compile \
  --allow-net --allow-env --allow-read=/data --allow-write=/data \
  --output /out/jetlag-server server/src/main.ts

FROM debian:bookworm-slim
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates \
  && rm -rf /var/lib/apt/lists/*
COPY --from=build /out/jetlag-server /app/jetlag-server
# Railway mounts the volume at /data, at container start.
WORKDIR /data
CMD ["/app/jetlag-server"]
