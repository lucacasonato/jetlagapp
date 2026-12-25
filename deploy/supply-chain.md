# Supply chain

What keeps the dependencies and build inputs honest (05 §13, SEC-06).

## Pins

- npm packages: exact versions in every `package.json`, and `pnpm-lock.yaml`.
  Deno packages: `deno.lock`. Toolchain: `mise.toml`.
- GitHub Actions: a full commit SHA with the version in a comment. A test in
  `tools/ci` fails on any other form.
- Base images in every Dockerfile (`deploy/railway/*.Dockerfile`,
  `pipelines/maps/Dockerfile`): `tag@sha256:digest`, also for `COPY --from`. The
  same test fails on a tag without a digest. To move one by hand:
  `docker buildx imagetools inspect <image>:<tag>` and use the top-level
  `Digest`. The pinned Debian package versions in the media worker and map
  pipeline Dockerfiles must be bumped with a new Debian digest.

## Renovate

`renovate.json` is the config. Renovate only runs once the product owner
installs the Renovate GitHub App on the repository. Nothing else is needed:

1. Install the app (https://github.com/apps/renovate) for this repository only.
2. Merge the onboarding PR it opens, or close it: the config already exists.
3. Watch the "Dependency Dashboard" issue it creates.

What it does:

- Weekly PRs, Monday before 06:00 UTC, grouped: GitHub Actions, npm minor and
  patch, Deno dependencies, native dependencies, Docker base images, and
  lockfile maintenance. Majors are separate PRs.
- Keeps versions pinned (`rangeStrategy: pin`), pins Docker digests, and keeps
  the SHA pins and version comments of Actions.
- Playwright: the `@playwright/test` and `playwright-core` pins and the
  `mcr.microsoft.com/playwright` tag in the workflows are one PR. If they ever
  drift, `tools/ci` fails.
- Deno and pnpm: the version in `mise.toml`, `package.json` and the Dockerfiles
  is one PR each.
- Waits 3 days after a release before opening a PR (pnpm also holds new releases
  back). Security PRs ignore the schedule and the wait.
- Its PRs run the normal CI. It does not auto-merge. If a PR leaves `deno.lock`
  stale, CI fails on `git diff --exit-code deno.lock`; run `deno install` on the
  branch.

## Audits

`deno task audit` runs `pnpm audit --prod` and `deno audit` (Deno 2.9 has it),
and fails on advisories of **high** or **critical** severity. Moderate and low
are printed. `deno audit` cannot tell dev dependencies from production ones, so
it also covers build tools; `pnpm audit` is limited to production.

The workflow `.github/workflows/audit.yml` runs it when `pnpm-lock.yaml`,
`deno.lock` or `tools/audit/**` change, and every Monday, because advisories
appear against dependencies that did not change. It reads the lockfiles only and
takes about a minute. A failing Monday run notifies whoever last edited the cron
line of the workflow; there is no other alert.

An advisory with no usable fix goes in `tools/audit/allowlist.json`:

```json
{
  "id": "GHSA-xxxx-xxxx-xxxx",
  "tools": ["deno"],
  "package": "name",
  "reason": "Why it cannot be reached or why there is no fix.",
  "expires": "2027-03-31"
}
```

`tools` says which audit it applies to (`pnpm`, `deno` or both). After the
expiry date the run fails until someone renews the entry with a new reason, or
removes it. Use a short expiry (three months at most). Entries that match
nothing are printed so they can be removed.

## SBOM

CycloneDX JSON, made by Syft through `anchore/sbom-action`.

- Server images: `.github/workflows/sbom.yml` runs when a GitHub release is
  published (or by hand). It builds the `api` and `media-worker` images, scans
  each, and scans the lockfiles. The files are attached to the release and kept
  as workflow artifacts for 90 days. Publish a GitHub release for each
  production deploy you want an SBOM for.
- Apps: the `sbom` job of `native-release.yml` scans the tagged commit and keeps
  `sbom-app-<version>.cdx.json` as an artifact of the run.

The lockfile scans include dev dependencies. The compiled Deno binaries do not
list their npm packages, which is why the lockfiles are scanned too.

## CODEOWNERS

`.github/CODEOWNERS` lists the security-sensitive paths: auth, policy and
visibility, the public-route list, location privacy, the canary, deploy,
workflows and the dependency pins. A test in `tools/ci` fails when a listed path
no longer exists. Review requests alone do not block a merge: the product owner
turns on "Require review from Code Owners" in the branch protection rule for
`main`. While the owner is the only maintainer, GitHub does not let an author
approve their own PR, so decide whether to allow bypass for the owner.
