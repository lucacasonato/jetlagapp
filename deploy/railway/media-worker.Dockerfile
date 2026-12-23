# Image for the `media-worker` service (05 §3.4, §10.2).
#
# Build from the repository root:
#   docker build -f deploy/railway/media-worker.Dockerfile -t jetlag-media-worker .
#
# The worker is the Deno program in workers/media, compiled into one binary.
# It runs libvips (vipsthumbnail, vipsheader) and ffmpeg (ffmpeg, ffprobe) as
# child processes. `media-worker doctor` checks that they run.

ARG DEBIAN_IMAGE=debian:trixie-slim@sha256:faa19aad47c2bab02ff384beff2e98af8a452d6a089015a639b502e123d48979

FROM node:24-trixie-slim@sha256:fc3d17e5f2086c620cceb5410af6a7b1e44e6e3079865fbd991101784c896fe6 AS app
COPY --from=denoland/deno:bin-2.9.5@sha256:0d1262facd139e815217c001945eb822c7a78584cf660142c34a6b53effec1aa /deno /usr/local/bin/deno
RUN npm install --global pnpm@12.30.1
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile --filter "@jetlag/media-worker..."
# Only the four tools may be started. The worker reads and writes /work.
RUN deno compile --no-prompt --output /out/media-worker \
      --allow-net --allow-env --allow-read --allow-write=/work,/tmp \
      --allow-run=ffmpeg,ffprobe,vipsthumbnail,vipsheader \
      workers/media/src/main.ts

FROM ${DEBIAN_IMAGE}
# Package versions are the ones the base image digest above resolves to. A
# newer base image needs these bumped. The libheif plugins decode HEIC and
# AVIF (HEVC, AV1) and encode AVIF.
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ca-certificates=20250419+deb13u1 \
      ffmpeg=7:7.1.6-0+deb13u1 \
      libvips-tools=8.16.1-1+deb13u2 \
      libheif-plugin-aomenc=1.23.7-2~deb13u1 \
      libheif-plugin-dav1d=1.23.7-2~deb13u1 \
      libheif-plugin-libde265=1.23.7-2~deb13u1 \
 && rm -rf /var/lib/apt/lists/*
RUN useradd --create-home --uid 10001 worker \
 && mkdir -p /work && chown worker /work
USER worker
COPY --from=app /out/media-worker /usr/local/bin/media-worker
ENV WORK_DIR=/work PORT=8080
EXPOSE 8080
RUN media-worker doctor
ENTRYPOINT ["media-worker"]
CMD ["serve"]
