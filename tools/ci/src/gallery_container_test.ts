// The gallery workflow runs in the official Playwright image, whose browsers
// are built for exactly one Playwright version. This fails when the image
// tag and the version in the lockfile drift apart.
import { assert, assertEquals } from "@std/assert";

const ROOT = new URL("../../../", import.meta.url);

function read(path: string): string {
  return Deno.readTextFileSync(new URL(path, ROOT));
}

function lockfileVersions(pkg: string): string[] {
  const escaped = pkg.replace(/[/.]/g, "\\$&");
  const re = new RegExp(`^  '?${escaped}@([^':(]+)'?:`, "gm");
  // Each package is listed under both `packages` and `snapshots`.
  const found = [...read("pnpm-lock.yaml").matchAll(re)].map((m) => m[1]!);
  return [...new Set(found)];
}

const WORKFLOWS = [
  ".github/workflows/gallery.yml",
  ".github/workflows/gallery-baselines.yml",
];

Deno.test("gallery container tag matches the locked Playwright version", () => {
  const tags = WORKFLOWS.map((path) => {
    const found = [
      ...read(path).matchAll(
        /^\s*image:\s*mcr\.microsoft\.com\/playwright:v([^\s-]+)-\S+\s*$/gm,
      ),
    ].map((m) => m[1]!);
    assertEquals(
      found.length,
      1,
      `${path} must use exactly one mcr.microsoft.com/playwright image`,
    );
    return found[0]!;
  });

  const test = lockfileVersions("@playwright/test");
  const core = lockfileVersions("playwright-core");
  assertEquals(test.length, 1, "expected one locked @playwright/test");
  assertEquals(core.length, 1, "expected one locked playwright-core");
  assertEquals(test[0], core[0]);
  for (const [i, path] of WORKFLOWS.entries()) {
    assertEquals(
      tags[i],
      test[0],
      `${path} image tag v${tags[i]} must match the locked Playwright ` +
        `${test[0]}; update the image tag in ${path}`,
    );
  }

  const manifest = JSON.parse(read("apps/gallery/package.json"));
  assert(
    manifest.devDependencies["@playwright/test"] === test[0],
    "apps/gallery/package.json must pin the locked @playwright/test",
  );
});
