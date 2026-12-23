# Android app

Capacitor 9 shell (AGP 9.4.1, `compileSdk` and `targetSdk` 37, `minSdk` 26).
Build locally with `pnpm native:build:android` (debug and unsigned release).

## Releasing to the Play internal track

Pushing a tag `app-vYYYY.M.P` on `main` runs `.github/workflows/native-release.yml`.
The `android` job runs `bundle exec fastlane android internal` (in `fastlane/`)
on an Ubuntu runner, builds `bundleRelease`, signs it with the upload key and
uploads it to the internal testing track. The AAB and R8 `mapping.txt` are kept
as a workflow artifact. Pull requests that touch native code only get the
unsigned build (`native.yml`).

Gradle reads the signing config from the environment only
(`JETLAG_UPLOAD_KEYSTORE_FILE`, `JETLAG_UPLOAD_KEYSTORE_PASSWORD`,
`JETLAG_UPLOAD_KEY_ALIAS`, `JETLAG_UPLOAD_KEY_PASSWORD`). Without a keystore
file the release build stays unsigned. `JETLAG_VERSION_NAME` and
`JETLAG_VERSION_CODE` set the version; the release workflow takes them from the
tag and the run number.

`mise install` pins Java 21 and Ruby; Fastlane comes from the root `Gemfile`.

### What the product owner must create

Nothing below exists yet. The workflow reads all of it from the GitHub
environment `store-release` (Settings, Environments; turn on required
reviewers). It is the same environment the iOS job uses.

Accounts:

- Google Play Console developer account.
- A Google Cloud project linked to it, with a service account (see below).

In Play Console:

1. Create the app with package name `dev.lcas.jetlagapp` and enrol it in Play
   App Signing.
2. Upload the first bundle by hand to the internal testing track, built with
   the upload key (`./gradlew bundleRelease` with the variables above set). The
   API cannot make the first release of a new app.
3. Until the app has passed its first review, Play only accepts draft releases
   from the API. Set the variable `PLAY_RELEASE_STATUS` to `draft` until then,
   then remove it.
4. Create a service account in the Cloud project, invite its email in Users and
   permissions, and grant it release access to this app only. Create a JSON key
   for it.
5. Add the internal testers list to the internal testing track.

Upload key, created once by a person and backed up in the team password
manager:

```
keytool -genkeypair -v -keystore upload.jks -alias upload \
  -keyalg RSA -keysize 4096 -validity 10000
```

Register its certificate as the upload key when enrolling in Play App Signing.

`store-release` environment variables (not secret):

| Name | Value |
| --- | --- |
| `PLAY_RELEASE_STATUS` | optional, `draft` until the first review passes |

The repository variable `NATIVE_BUILD_OFFSET` (see the iOS README) also sets
the version code.

`store-release` environment secrets:

| Name | Value |
| --- | --- |
| `ANDROID_UPLOAD_KEYSTORE_BASE64` | `base64 -i upload.jks` |
| `ANDROID_UPLOAD_KEYSTORE_PASSWORD` | keystore password |
| `ANDROID_UPLOAD_KEY_ALIAS` | `upload`, or whatever alias was used |
| `ANDROID_UPLOAD_KEY_PASSWORD` | key password |
| `PLAY_SERVICE_ACCOUNT_JSON` | the whole service account JSON key |
