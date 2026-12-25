# IaC drift, sealed secrets and the CDN (SEC-05)

05 §13 S3 and S4, security review F-14.

## Drift detection

`.github/workflows/iac-drift.yml` runs
`railway config plan --file
deploy/railway/railway.ts --detailed-exit-code` for
staging and production every Monday 05:17 UTC, and on demand (Actions, "IaC
drift", Run workflow). Exit 0 passes. Exit 2 (changes pending) and any error
fail the job. It has no `pull_request` trigger, a 10 minute job timeout and a
timeout on every step.

`config plan` only previews. It never applies. Variable values are redacted in
its output (`«hidden»`), and the workflow never passes `--show-values`.

GitHub emails the person who last edited the workflow's schedule when a
scheduled run fails. That is the only notification for now.

### Secrets for the product owner

Create one Railway **project token** per environment (Railway, project
`jetlagapp`, Settings, Tokens, pick the environment), then add them as GitHub
repository secrets:

| Secret                     | Environment | Required                                             |
| -------------------------- | ----------- | ---------------------------------------------------- |
| `RAILWAY_TOKEN_STAGING`    | staging     | Yes. The job fails without it.                       |
| `RAILWAY_TOKEN_PRODUCTION` | production  | No. Without it production is skipped with a warning. |

Scope: a project token is limited to one environment of one project. Railway has
no read-only token, so the token can also deploy and change variables in that
environment, even though this workflow only plans. Keep it to these two secrets,
never expose them to pull requests, and rotate them by creating a new token and
replacing the secret. The production token is optional for that reason: add it
when you are happy to keep a deploy-capable token in GitHub.

### When it fails

1. Open the failed run and read the plan.
2. If someone changed Railway by hand and the change is wanted, put it in
   `railway.ts`. If it is not wanted, run `railway config apply` for that
   environment (after the deploy gate's quiet window, see 05 §10.4).
3. If `railway.ts` changed in git and was never applied, apply it.
4. If the diff is a variable that is set by hand (a secret), declare it with
   `preserve()` in `railway.ts` (see below).
5. Do not run `apply` on production without reading the plan first. Changing a
   variable redeploys `api`, which is an outage (05 §10).

First run: the plan has never been run against these environments from CI, and
the `preserve()` entries below are new. If the first run reports removed
variables, tell the plan owner: either a hand-set variable is missing from the
file, or `preserve()` needs another form.

## Sealed secrets

`railway.ts` never holds a secret value. Secrets are set by hand as **sealed**
variables, which Railway cannot show again, and are declared in the file with
`preserve()` so the plan keeps them. `preserve()` cannot express "sealed", so
the file cannot enforce it. Two checks stand in:

**Static (every CI run).** `tools/ci/src/iac_test.ts` evaluates `railway.ts` for
staging and production and fails when a secret-like variable (name contains
`TOKEN`, `SECRET`, `PEPPER`, `PASSWORD`, `CREDENTIAL`, `SERVICE_ACCOUNT`,
`PRIVATE_KEY`, `ACCESS_KEY`, or ends in `_KEY`; public ids such as `_KEY_ID`
excluded) is a plain value. Allowed forms: `preserve()`, a `ref()` to another
resource (a bucket's keys), or a value with `isSealed: true`. It also fails when
`DEPLOY_TOKEN` or `BREVO_API_KEY` is not `preserve()`, and when
`server/src/config.ts` gains a secret-like variable the test does not know.

**Live (by hand, after setting or rotating a secret, and quarterly).** Railway's
docs say a pull with `--include-variables` inlines **non-sealed** variables and
leaves sealed ones as `preserve()`. So in an empty scratch directory, linked to
the environment:

    railway config pull --include-variables

Open `.railway/railway.ts`. Every secret (`DEPLOY_TOKEN`, `BREVO_API_KEY`, and
any of the names above) must appear as `preserve()`. A secret with a literal
value is not sealed: seal it in the dashboard (variable menu, Seal), which
cannot be undone and means the value can only be replaced. Then delete the
scratch directory, because it holds the values of every unsealed variable. This
was not run for SEC-05 (no Railway access), so the exact output format is
unconfirmed.

## CDN is off for `api`

Railway's CDN is opt-in per service, and `api` must never have it (05 §13 S4):
it would cache API responses at a global edge. The IaC has a field for it, and
`railway.ts` sets `cdn: { enabled: false }` on `api`. Railway plans that the
same as an omitted block, so it causes no drift, but it makes the intent
explicit, and the drift workflow fails if someone turns the CDN on in the
dashboard. `iac_test.ts` fails if `railway.ts` stops setting it or enables it.

To check live: `railway cdn status --service api` (with the environment linked)
must report caching off.

## Under attack

`deploy/railway/runbooks/under-attack.md`.
