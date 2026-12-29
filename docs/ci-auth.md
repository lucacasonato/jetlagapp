# CI access to the deploy gate and the release routes (SEC-07)

The staging deploy gate and the live-update release call routes of the api that
can hold a deploy or change what installed apps run. They hold no stored secret.
A workflow proves who it is with a GitHub Actions OIDC token, and the api trades
it for a credential that holds one scope for 45 minutes.

## How it works

1. The job has `permissions: id-token: write` and runs in a GitHub environment.
   `tools/deploy-gate/src/oidc.ts` asks GitHub for an OIDC token with the
   audience `CI_OIDC_AUDIENCE`.
2. It posts the token to `POST /v1/auth/admin/ci/token`. The api checks:
   - the signature, against GitHub's keys
     (`https://token.actions.githubusercontent.com/.well-known/jwks`, fetched on
     demand, cached, fetched again when a token names an unknown key);
   - `iss` is `https://token.actions.githubusercontent.com`, `aud` is the
     configured audience, `exp`, `iat` and `nbf` hold, and the token lives at
     most an hour;
   - `repository` (and `repository_id` if configured), `environment`, `ref` and
     the workflow file in `job_workflow_ref` match one grant (below), and the
     workflow file's own ref is allowed too;
   - the token's `jti` was not traded before. Rows are kept 24 h past their
     expiry, so a replay finds them.
3. A grant gives exactly one scope: `deploy` or `release`. The reply is
   `{ accessToken, accessExpiresAt, scope }`. The credential is
   `jlci.<id>.<secret>` and only its hash is stored (`ci_tokens`).
4. The routes take that bearer:

   | Scope     | Routes                                                                                                                                      |
   | --------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
   | `deploy`  | `GET /admin/deploy-readiness`, `PUT` and `DELETE /admin/deploy-pending`                                                                     |
   | `release` | `POST /admin/app/bundles`, `GET /admin/app/channels/{channel}`, and `PUT`/`POST`/`DELETE` on `/admin/app/channels/{channel}/{bundleId}/...` |

   A deploy credential on a release route (and the other way round) is a 403.
   Neither reaches any other route.
5. Interactive access to the same routes needs an active admin with the `deploy`
   or `release` scope (`jetlag-server admin grant --scopes ...`) and a step-up
   in the last five minutes. A session of the admin CLI passes, because its
   approval was a step-up.
6. Every call is written to `admin_audit`, with the outcome (`ok`, `denied`,
   `error`) and the problem code. The kind is `deploy.call` or `release.call`
   (`deploy.token` and `release.token` for the exchange). A CI run is named by
   repository, workflow, environment, ref and run id (`principal = 'ci'`); an
   admin by `admin_user_id`. Without the audit service (no database) the routes
   answer 503.

```sql
SELECT at, principal, kind, details_json FROM admin_audit
WHERE kind LIKE '%.call' OR kind LIKE '%.token' ORDER BY at DESC;
```

## Server configuration

Two variables on the `api` service, in each environment that has CI callers.
Neither is secret.

| Variable           | Value                                                                                 |
| ------------------ | ------------------------------------------------------------------------------------- |
| `CI_OIDC_AUDIENCE` | Any string both sides agree on, such as `jetlag-api`. The workflows request it.       |
| `CI_OIDC_GRANTS`   | JSON array of grants. Without it nobody can trade a token (the exchange answers 503). |

Each grant:

```json
{
  "scope": "deploy",
  "repository": "lucacasonato/jetlagapp",
  "repositoryId": "123456789",
  "workflow": ".github/workflows/staging-deploy-gate.yml",
  "environment": "staging-deploy",
  "refs": ["refs/heads/main"]
}
```

- `refs` match the run's `ref`; a trailing `*` matches a prefix
  (`refs/tags/web-v*`).
- `repositoryId` is optional. Set it (the number from
  `gh api repos/<owner>/<name> --jq .id`) so that a deleted and recreated
  repository with the same name is not trusted.
- A workflow file or an environment can hold one scope only. The api refuses to
  start when two grants break that. A scope can have several grants (staging and
  production).

Staging, with the deploy gate:

```
CI_OIDC_AUDIENCE=jetlag-api
CI_OIDC_GRANTS=[{"scope":"deploy","repository":"lucacasonato/jetlagapp","workflow":".github/workflows/staging-deploy-gate.yml","environment":"staging-deploy","refs":["refs/heads/main"]},{"scope":"release","repository":"lucacasonato/jetlagapp","workflow":".github/workflows/web-release.yml","environment":"web-release","refs":["refs/tags/web-v*"]}]
```

Production only needs the `release` grant until it has a deploy gate. Changing
variables redeploys the `api`, so on staging go through the gate (or use the
emergency path in `deploy/railway/staging-drill.md`).

## GitHub setup (product owner)

1. Environment `staging-deploy` (Settings, Environments): deployment branches
   limited to `main`. No required reviewers: the gate runs on every push.
2. Environment `web-release`: required reviewers, and deployment tags limited to
   `web-v*`. The tag rule is what keeps a branch from releasing: the release
   grant only accepts `refs/tags/web-v*`, and GitHub only lets a tag run in this
   environment if it matches.
3. Repository variable `CI_OIDC_AUDIENCE`, the same value as on the api. (The
   other variables stay as they are: `STAGING_API_URL`, and `RELEASE_API_URL` in
   `web-release`.)
4. Protect `main` and the `web-v*` tags so that only people who may deploy and
   release can create them.

The workflows already have `id-token: write` on the job and the environment
names above. If you rename an environment, change the workflow and the grant.

## Cutover and cleanup (product owner)

Order matters, because the staging deploy waits for the gate:

1. Do the GitHub setup above, then set `CI_OIDC_AUDIENCE` and `CI_OIDC_GRANTS`
   on the staging and production `api` (a redeploy on the old code is harmless:
   it ignores them).
2. Set the repository variable `ALLOW_PRE_OIDC_API` to `true`, then merge
   SEC-07. The gate of that first push runs against the old api, which has no
   exchange route and answers 404. A 404 fails the gate (and so holds the
   staging deploy) by default. With the variable set, the gate prints a warning
   and a summary saying it was NOT enforced, and lets that one deploy go. Any
   other refusal (401, 403, 503) still fails it. If you forgot the variable and
   the push's gate failed, start the workflow by hand (`workflow_dispatch`) with
   `allow_pre_oidc_api` (or `skip`) and redeploy.
3. Check a gate run: its log shows `quiet window after ...` and `admin_audit`
   has `deploy.token` and `deploy.call` rows.
4. Delete the repository variable `ALLOW_PRE_OIDC_API` now. While it is set a
   gate against an api without the route passes unenforced. Then delete the old
   secrets: `DEPLOY_TOKEN` on the `api` service (both environments),
   `STAGING_DEPLOY_TOKEN` (repository secret) and `RELEASE_API_TOKEN`
   (`web-release` environment secret). Nothing reads them any more.
5. Make the admins who may release by hand: `jetlag-server admin grant --email
   <address> --scopes ...,release`. The `deploy` scope is for the same on the
   gate.

## Local stack and manual use

`pnpm dev:stack` starts the dev issuer, which also signs GitHub-shaped tokens
for a repository `dev/jetlag` (`/github/token?grant=deploy|release`). The api
trusts it by default with `APP_ENV=local` or `test`, with the audience
`jetlag-dev-ci` and grants for both workflows. To run a tool against it:

```sh
export ACTIONS_ID_TOKEN_REQUEST_URL='http://localhost:8444/github/token?grant=release'
export ACTIONS_ID_TOKEN_REQUEST_TOKEN=dev CI_OIDC_AUDIENCE=jetlag-dev-ci
deno task live-update status --channel internal
```

`API_BEARER` takes any bearer the api accepts on these routes, such as the
access token of an admin session with the `release` or `deploy` scope. That is
the interactive path, and it is audited as the admin. (The admin CLI keeps its
token in the OS keychain and has no command that prints it yet.)

## Staging web deploy

`staging-web-deploy.yml` deploys the web app to the staging Website after CI and
Web pass on main. Railway has no OIDC login, so it is the one stored deploy
credential here: a Railway **project token** for the staging environment only
(it cannot touch production).

1. Railway, project `jetlagapp`, Settings, Tokens: create a token for the
   `staging` environment.
2. `gh secret set RAILWAY_STAGING_TOKEN` (repository secret) and paste it.
3. Repository variable `JETLAG_BUCKET_ORIGINS_STAGING`: the staging media and
   maps bucket origins (already set).

The api and the media worker are not deployed from here: staging builds them
from `main` through Railway's GitHub source, production has none.

## What this does not cover

- A person who can push to `main` can change a workflow, but not what GitHub
  signs into the token: the `environment` and `job_workflow_ref` claims come
  from the run, and the environment's branch or tag rule decides which refs may
  use it. Keep those rules on, and keep `CODEOWNERS` on `.github/`.
- The credential lasts 45 minutes and has no revocation call. Deleting a row of
  `ci_tokens` revokes it at once; removing the grant stops new ones.
- Calls with no credential, and calls of a signed-in user who is no admin, are
  not written to `admin_audit`: there is nobody to name, and anyone on the
  internet could fill the table. They appear as `http.request` log lines with a
  401 or 403 (and a `ci.call` line with `principal` `none` or `admin`).
