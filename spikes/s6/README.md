# Spike S6: live-update round trip (throwaway)

Proves 05 §1.5 with `@capawesome/capacitor-live-update` 9.1.0 on Capacitor
9.2.1, self-hosted: signed zip bundles in an S3 bucket (`app-bundles`), our own
manifest endpoint, no Capawesome Cloud. Nothing here is production code except
as a design reference for NAT-02, the release CI and `GET /v1/app/bundle`.

| File                                                               | Role                                                                                                                                                                                   |
| ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `publish.ts`                                                       | Release CI stand-in: builds a variant, zips, signs (RSA SHA-256), uploads `bundle.zip` + `meta.json`, moves the channel pointer. Also `unpublish` (server-side rollback) and `tamper`. |
| `manifest.ts`                                                      | `GET /v1/app/bundle` stand-in: channel + `requiresNative` + rollout filter, presigned URL or 204.                                                                                      |
| `web/`                                                             | Test bundle: the boot self-check, `ready()`, update check and `downloadBundle` + `setNextBundle`.                                                                                      |
| `app/capacitor.config.ts`                                          | Plugin config (`publicKey`, `readyTimeout: 10000`, `autoUpdateStrategy: none`).                                                                                                        |
| `setup-app.sh`                                                     | Builds a scratch app outside the repo from the NAT-01 shells (`apps/` is not modified).                                                                                                |
| `make-certs.sh`, `android-trust-ca.sh`                             | Signing keys, throwaway TLS CA, emulator trust.                                                                                                                                        |
| `android-cold-start.sh`, `ios-cold-start.sh`, `manifest-matrix.sh` | Test helpers.                                                                                                                                                                          |

## Run

```sh
export S6_DIR=/tmp/s6
sh spikes/s6/make-certs.sh
# S3 (the dev stack's own port 9443 may be taken): versitygw with the spike cert
docker run -d --name s6-s3 -p 127.0.0.1:9543:9543 -v $S6_DIR/tls:/tls:ro \
  -v s6-s3-data:/data versity/versitygw:v1.12.0 --port=:9543 \
  --cert=/tls/cert.pem --key=/tls/key.pem --region=us-east-1 \
  --access=jetlag-dev --secret=jetlag-dev-secret posix /data
sh spikes/s6/pub.sh init
sh spikes/s6/pub.sh publish v1
deno run --no-lock -A spikes/s6/manifest.ts &
sh spikes/s6/setup-app.sh
# Android: cd $S6_DIR/app/android && ./gradlew assembleDebug, install the apk,
# adb reverse tcp:9543 tcp:9543 tcp:9544 tcp:9544, android-trust-ca.sh $S6_DIR/tls
```

Debug the apk: after `publish`, each cold start stages the next bundle and the
following one runs it.
