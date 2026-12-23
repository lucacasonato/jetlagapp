# dev-stack

Supervisor for the local stack (05 §17). Needs Docker (or OrbStack), `mkcert`
and `deno` (see `mise.toml`).

```sh
pnpm dev:setup   # once: mkcert CA + certificate, pull images
pnpm dev:stack   # start everything, Ctrl-C stops it
pnpm dev:smoke   # S3 upload smoke test against the running stack
```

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
