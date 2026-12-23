# Gallery

Storybook for `@jetlag/ui`, plus its tests. `pnpm --filter @jetlag/gallery dev`
runs it, `build` writes the static build to `storybook-static/`.

## Tests

They run against the static build (`build` first), served by `e2e/serve.ts`.

| Command            | What it runs                                                 |
| ------------------ | ------------------------------------------------------------ |
| `test:a11y`        | axe on every story and variant, in Chromium                  |
| `test:interaction` | interaction tests, in Chromium                               |
| `test:vr`          | screenshots compared with the committed baselines            |
| `test:vr:update`   | writes baselines (all of them, or `--project=chromium` etc.) |

Chromium screenshots every variant of every story. WebKit and Firefox only take
the variants marked `core` in `e2e/stories.ts` (light, dark, `ar-XB`, 200% font)
and also run the interaction tests.

## Visual baselines

Baselines are per browser and platform, and only the Linux ones are committed:
`e2e/__screenshots__/<browser>-linux/`. They must be made in the same container
image as CI, because fonts and rasterising differ elsewhere. A missing baseline
fails the test, it is never written by a normal run. While a browser has no
baselines at all (none are committed yet), CI skips its visual tests with a
notice; it fails on a missing one as soon as that browser has any.

To add or update them (a story was added, or a visual change is intended):

1. Push the branch and run the "Gallery baselines" workflow on it, in the
   Actions tab or with `gh workflow run gallery-baselines.yml --ref <branch>`.
2. Replace the baselines with the artifacts of that run, from the repo root:

   ```sh
   for p in chromium webkit firefox; do
     rm -rf apps/gallery/e2e/__screenshots__/$p-linux
     gh run download <run-id> -n gallery-baselines-$p \
       -D apps/gallery/e2e/__screenshots__/$p-linux
   done
   ```

3. Look at the changed images, then commit them with the change. The PNGs are
   stored in Git LFS (`.gitattributes`), so run `git lfs install` once per clone
   first, and check that `git lfs ls-files` lists the new files before you push.
   The workflows check out with `lfs: true`.

To regenerate one browser locally, in the Playwright image (the tag is in
`.github/workflows/gallery.yml`). Use `--platform linux/amd64` on Apple silicon
so the pixels match the CI runners. It copies the repo without your host
`node_modules`, and takes a while under emulation:

```sh
docker run --rm --platform linux/amd64 --ipc=host -e HOME=/root \
  -v "$PWD":/repo mcr.microsoft.com/playwright:v1.66.1-noble bash -c '
    mkdir /work && cd /repo &&
    tar --exclude=node_modules --exclude=storybook-static --exclude=.git -cf - . |
      tar -C /work -xf - &&
    cd /work && npm i -g pnpm@12 deno@2.9.5 &&
    pnpm install --frozen-lockfile --filter "@jetlag/gallery..." &&
    pnpm --filter @jetlag/gallery build &&
    pnpm --filter @jetlag/gallery run test:vr:update --project=chromium --workers=6 &&
    cp -r apps/gallery/e2e/__screenshots__/. /repo/apps/gallery/e2e/__screenshots__/'
```
