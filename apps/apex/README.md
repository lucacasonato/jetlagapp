# Apex site

The static Website on the apex domain (05 §10.2). It holds a landing page and
the files that tie the domain to the apps:

- `/.well-known/apple-app-site-association` (`applinks` for `/join/*` and
  `/l/*`, and `webcredentials` for passkeys),
- `/.well-known/assetlinks.json` (app links and passkeys, with the release and
  upload certificates),
- `_headers`: a policy that allows no script, connection or frame, HSTS with
  preload, `Referrer-Policy`, `Permissions-Policy`, `nosniff`, and
  `Content-Type: application/json` for the two files above.

```sh
pnpm --filter @jetlag/apex build            # build/
pnpm --filter @jetlag/apex build:release    # fails while a placeholder is left
pnpm --filter @jetlag/apex apk-key-hash     # the Android part of PASSKEY_ORIGINS
```

## Values to fill in

`app-association.json` has placeholders. A release build refuses them.

| Field                       | Where it comes from                                               |
| --------------------------- | ----------------------------------------------------------------- |
| `appleTeamId`               | Apple Developer account, Membership details (10 characters)       |
| `androidCertSha256.release` | Play Console, App signing: "App signing key certificate", SHA-256 |
| `androidCertSha256.upload`  | Play Console, App signing: "Upload key certificate", SHA-256      |

The fingerprints are written `AB:CD:...` with 32 bytes in upper case.

## Passkey origins for the api

The api accepts passkeys from the web origin and from the Android app. An
Android origin is `android:apk-key-hash:` and the base64url of the certificate's
SHA-256. `pnpm apk-key-hash` prints one for each certificate. Set the api's
`PASSKEY_ORIGINS` to the web origins plus that output, comma separated:

```
PASSKEY_ORIGINS=https://app.<domain>,android:apk-key-hash:<release>,android:apk-key-hash:<upload>
```

The upload hash only matters for builds installed outside the store (internal
tracks sign with the upload key). Drop it from `PASSKEY_ORIGINS` and
`assetlinks.json` if none is ever used for passkeys.

## Not here yet

The `/join/{token}` and `/l/{token}` paths fall through to the web app when the
app is not installed. This site serves no such path yet.

## Creating the Website

Creating the Railway Website for `build/` and pointing the apex domain at it is
an infrastructure step (`deploy/railway`). The domain must serve the two
`.well-known` files over https at the apex with no redirect.
