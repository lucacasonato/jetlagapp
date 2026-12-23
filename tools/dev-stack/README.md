# dev-stack

Supervisor for the local stack (05 §17). Needs Docker (or OrbStack), `mkcert`
and `deno` (see `mise.toml`).

```sh
pnpm dev:setup   # once: mkcert CA + certificate, pull images
pnpm dev:stack   # start everything, Ctrl-C stops it
pnpm dev:smoke   # S3 upload smoke test against the running stack
```

`pnpm dev:stack --pipeline` also builds and starts the map pipeline container
(osmium, GDAL, DuckDB, tippecanoe, pmtiles; the first build takes a few minutes)
and gives the api `MAP_PIPELINE_URL`. `pnpm dev:maps` then runs a build of
Monaco through the api's stub endpoint, follows the progress and checks the
artifacts in the local S3, the offline pack and its size estimate included
(needs network: Geofabrik and Protomaps). `--previous <mapVersionId>` names the
version the build replaces, and the delta from its pack is published and checked
too. The container shares the network of the `s3` service, so it reaches the
bucket at `https://localhost:9443` with the mkcert certificate. Offline check of
the image: `docker run --rm jetlag-map-pipeline:dev selftest`.

`dev:setup` is the only command that changes the system trust store: it runs
`mkcert -install` (macOS keychain, browsers; it may ask for your password). Use
`pnpm dev:setup --skip-trust` to only create the certificate in `.local/tls/`,
for example in CI, or set `CAROOT` to keep the CA out of your home directory.
The stack's own clients read the CA from `.local/tls/rootCA.pem`, so they work
without the CA being trusted by the system.

`dev:stack` runs `compose.yaml` (S3 on 9443, Mailpit on 8025 and 1025), creates
the buckets from 05 §3.4 with CORS rules, then starts the api on
`https://localhost:8443` with `MAIL=mailpit` and the mkcert certificate. Ports
and development credentials are in `src/config.ts`. Data of the S3 server lives
in the `jetlag-dev_s3-data` volume (`docker volume rm` to reset it).

Local S3 server: versitygw (pinned by tag and digest in `compose.yaml`). It
supports SigV4 presigned PUT/GET, multipart with `ListParts`, CORS and Range,
and serves TLS itself.
