# map-pipeline image (02 §2.1, 05 §10.6.1).
#
# Build from the repository root:
#   docker build -f pipelines/maps/Dockerfile -t jetlag-map-pipeline .
#
# Tools, all pinned:
#   osmium-tool, GDAL (Debian trixie packages, versions below)
#   DuckDB 2.0.1 with the spatial extension installed at build time
#   tippecanoe 2.79.0 (built from source)
#   pmtiles (go-pmtiles) 1.31.2
# The pipeline itself is the Deno program in pipelines/maps/runner, compiled
# into one binary.
# The same image runs the OSM mirror (`maps-pipeline osm-update`, 02 §2.2.1)
# as the `osm-mirror` cron service, with the planet on a volume at OSM_DIR.

ARG DEBIAN_IMAGE=debian:trixie-slim@sha256:faa19aad47c2bab02ff384beff2e98af8a452d6a089015a639b502e123d48979

# ---- tippecanoe ----
FROM ${DEBIAN_IMAGE} AS tippecanoe
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ca-certificates curl build-essential libsqlite3-dev zlib1g-dev \
 && rm -rf /var/lib/apt/lists/*
ARG TIPPECANOE_VERSION=2.79.0
ARG TIPPECANOE_SHA256=b0fd9df49b6efc988288ea48774822c6de19eb48428017f27ee0b3b01d44f05d
RUN curl -fsSL -o /tmp/tippecanoe.tar.gz \
      "https://github.com/felt/tippecanoe/archive/refs/tags/${TIPPECANOE_VERSION}.tar.gz" \
 && echo "${TIPPECANOE_SHA256}  /tmp/tippecanoe.tar.gz" | sha256sum -c - \
 && mkdir /tmp/tippecanoe && tar -xzf /tmp/tippecanoe.tar.gz -C /tmp/tippecanoe --strip-components=1 \
 && make -C /tmp/tippecanoe -j"$(nproc)" \
 && make -C /tmp/tippecanoe install PREFIX=/opt/tippecanoe

# ---- DuckDB and pmtiles binaries ----
FROM ${DEBIAN_IMAGE} AS binaries
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl \
 && rm -rf /var/lib/apt/lists/*
ARG TARGETARCH
ARG DUCKDB_VERSION=2.0.1
ARG DUCKDB_SHA256_AMD64=b676268be4d39e4e41a904442c9796c9914e645cc085c7505f048f2c992b5eca
ARG DUCKDB_SHA256_ARM64=84e37891fcc45c887e30220f51a4914995cd8174139e87f8efd311ac83c956a7
ARG PMTILES_VERSION=1.31.2
ARG PMTILES_SHA256_AMD64=3ed7dbf4ec2e6dfe5e25b6f70d1ffc932729f93c86db353bf514dd71010a312f
ARG PMTILES_SHA256_ARM64=f8bd47e7ea866863489cad588fbaf2f31f42e5821f7a03f009b3769f05801cb1
RUN set -eu; \
    case "${TARGETARCH}" in \
      amd64) duck_sha="${DUCKDB_SHA256_AMD64}"; pm_sha="${PMTILES_SHA256_AMD64}"; pm_arch=x86_64 ;; \
      arm64) duck_sha="${DUCKDB_SHA256_ARM64}"; pm_sha="${PMTILES_SHA256_ARM64}"; pm_arch=arm64 ;; \
      *) echo "unsupported architecture ${TARGETARCH}" >&2; exit 1 ;; \
    esac; \
    mkdir -p /opt/bin; \
    curl -fsSL -o /tmp/duckdb.tar.gz \
      "https://github.com/duckdb/duckdb/releases/download/v${DUCKDB_VERSION}/duckdb-cli-linux-${TARGETARCH}.tar.gz"; \
    echo "${duck_sha}  /tmp/duckdb.tar.gz" | sha256sum -c -; \
    tar -xzf /tmp/duckdb.tar.gz -C /opt/bin duckdb; \
    curl -fsSL -o /tmp/pmtiles.tar.gz \
      "https://github.com/protomaps/go-pmtiles/releases/download/v${PMTILES_VERSION}/go-pmtiles_${PMTILES_VERSION}_Linux_${pm_arch}.tar.gz"; \
    echo "${pm_sha}  /tmp/pmtiles.tar.gz" | sha256sum -c -; \
    tar -xzf /tmp/pmtiles.tar.gz -C /opt/bin pmtiles

# ---- the pipeline program ----
FROM node:24-trixie-slim@sha256:fc3d17e5f2086c620cceb5410af6a7b1e44e6e3079865fbd991101784c896fe6 AS app
COPY --from=denoland/deno:bin-2.9.5@sha256:0d1262facd139e815217c001945eb822c7a78584cf660142c34a6b53effec1aa /deno /usr/local/bin/deno
RUN npm install --global pnpm@12.30.1
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile --filter "@jetlag/maps-pipeline..."
RUN deno compile --no-prompt --output /out/maps-pipeline \
      --allow-net --allow-read --allow-write --allow-env \
      --allow-run=osmium,duckdb,pmtiles,ogr2ogr,gdalwarp,gdalbuildvrt,tippecanoe \
      pipelines/maps/runner/src/main.ts

# ---- runtime ----
FROM ${DEBIAN_IMAGE}
# Debian package versions are pinned to the ones the base image digest above
# resolves to. A newer base image needs these bumped.
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ca-certificates=20250419+deb13u1 \
      osmium-tool=1.18.0-1 \
      gdal-bin=3.10.3+dfsg-1 \
      libsqlite3-0 zlib1g libstdc++6 \
 && rm -rf /var/lib/apt/lists/*
COPY --from=tippecanoe /opt/tippecanoe/bin/ /usr/local/bin/
COPY --from=binaries /opt/bin/ /usr/local/bin/
RUN useradd --create-home --uid 10001 pipeline \
 && mkdir -p /work && chown pipeline /work
USER pipeline
ENV HOME=/home/pipeline
# The spatial extension is installed now, so jobs never download it.
RUN duckdb -c "INSTALL spatial" && duckdb -c "LOAD spatial; SELECT ST_AsText(ST_Point(1, 2))"
COPY --from=app /out/maps-pipeline /usr/local/bin/maps-pipeline
# Fixtures for `maps-pipeline selftest`.
COPY --from=app /repo/pipelines/maps/runner/fixtures /opt/fixtures
ENV WORK_DIR=/work PORT=8090 FIXTURES_DIR=/opt/fixtures
EXPOSE 8090
ENTRYPOINT ["maps-pipeline"]
CMD ["serve"]
