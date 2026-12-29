# Build for the `web` Website service (05 §10.2).
#
# Railway builds this image and serves the static files in its /build
# folder from its CDN (the service's Output directory, `build`). Nothing
# runs at deploy time.
#
# Build from the repository root:
#   docker build -f deploy/railway/web.Dockerfile -t jetlag-web .
#
# The build reads these from the service's variables (build time only):
#   JETLAG_PUBLIC_API_URL, JETLAG_BUCKET_ORIGINS, JETLAG_BUNDLE_ID,
#   JETLAG_DEV_IDP_URL, JETLAG_APPLE_CLIENT_ID, JETLAG_GOOGLE_CLIENT_ID
# (see apps/web/scripts/finish-build.ts).

FROM node:24-trixie-slim@sha256:fc3d17e5f2086c620cceb5410af6a7b1e44e6e3079865fbd991101784c896fe6 AS build
COPY --from=denoland/deno:bin-2.9.5@sha256:0d1262facd139e815217c001945eb822c7a78584cf660142c34a6b53effec1aa /deno /usr/local/bin/deno
RUN npm install --global pnpm@12.30.1
ARG JETLAG_PUBLIC_API_URL
ARG JETLAG_BUCKET_ORIGINS
ARG JETLAG_BUNDLE_ID
ARG JETLAG_DEV_IDP_URL
ARG JETLAG_APPLE_CLIENT_ID
ARG JETLAG_GOOGLE_CLIENT_ID
# Railway passes the commit being built; it names the build when
# JETLAG_BUNDLE_ID is not set.
ARG RAILWAY_ENVIRONMENT_NAME=local
ARG RAILWAY_GIT_COMMIT_SHA=unknown
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile
RUN JETLAG_BUNDLE_ID="${JETLAG_BUNDLE_ID:-${RAILWAY_ENVIRONMENT_NAME}-$(printf %.8s "$RAILWAY_GIT_COMMIT_SHA")}" \
      pnpm --filter @jetlag/web build

# Only the static files: the Website serves this image's /build.
FROM scratch
COPY --from=build /repo/apps/web/build /build
