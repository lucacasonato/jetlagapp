# iOS app

Capacitor 9 shell, Swift Package Manager only. Build locally with
`pnpm native:build:ios` (simulator, unsigned).

## Releasing to TestFlight

Pushing a tag `app-vYYYY.M.P` on `main` runs `.github/workflows/native-release.yml`.
The `ios` job runs `bundle exec fastlane ios internal` (in `fastlane/`) on a
`macos-26` runner with Xcode 26.6. It signs with `match`, uploads to TestFlight
and keeps the IPA and dSYMs as a workflow artifact. Pull requests that touch
native code only get the unsigned simulator build (`native.yml`).

`mise install` pins Ruby; Fastlane comes from the root `Gemfile`:
`bundle install`, then `cd apps/ios && bundle exec fastlane lanes`.

### What the product owner must create

Nothing below exists yet. The workflow reads all of it from the GitHub
environment `store-release` (Settings, Environments; turn on required
reviewers).

Accounts:

- Apple Developer Program membership for the team that owns `dev.lcas.jetlagapp`.
- A private GitHub repository for `match` (for example `jetlagapp-certificates`)
  and a fine-grained token with read and write on it.

In Apple Developer and App Store Connect:

1. Register the App ID `dev.lcas.jetlagapp` with the Associated Domains
   capability (the entitlements file needs it).
2. Create the app record in App Store Connect with that bundle id.
3. Create an App Store Connect API key (Users and Access, Integrations, Team
   Keys) with the App Manager role. Download the `.p8` once.
4. Create an internal TestFlight group and turn on automatic distribution for
   it. The lane does not wait for processing, so this is how builds reach it.

Then, from a checkout with Ruby from `mise` and the values below exported, run
`cd apps/ios && bundle exec fastlane certificates` once. It creates the
distribution certificate and profile and writes them, encrypted, to the match
repository.

`store-release` environment variables (not secret):

| Name | Value |
| --- | --- |
| `APPLE_TEAM_ID` | 10-character team id |
| `MATCH_GIT_URL` | clone URL of the match repository |

`store-release` environment secrets:

| Name | Value |
| --- | --- |
| `APP_STORE_CONNECT_KEY_ID` | key id of the API key |
| `APP_STORE_CONNECT_ISSUER_ID` | issuer id shown on the Keys page |
| `APP_STORE_CONNECT_KEY_P8_BASE64` | `base64 -i AuthKey_XXXX.p8` |
| `MATCH_PASSWORD` | a new passphrase that encrypts the match repository; also store it in the team password manager |
| `MATCH_GIT_BASIC_AUTHORIZATION` | `printf '%s' 'github-user:token' \| base64` |

One repository variable (Settings, Secrets and variables, Actions, Variables),
shared with Android: `NATIVE_BUILD_OFFSET`, optional, added to the workflow run
number to get the build number. Set it above the highest build already uploaded.

Push (APNs) keys are a separate task and are not used here.
