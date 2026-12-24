// The gallery and e2e workflows run in the official Playwright image, whose
// browsers are built for exactly one Playwright version. This fails when the
// image tag and the version in the lockfile drift apart. It also keeps the
// service containers of the e2e web job on the images of compose.yaml.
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
  ".github/workflows/browser.yml",
  ".github/workflows/gallery.yml",
  ".github/workflows/gallery-baselines.yml",
  ".github/workflows/e2e.yml",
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

function images(path: string): string[] {
  return [...read(path).matchAll(/^\s*image:\s*(\S+)\s*$/gm)].map((m) => m[1]!);
}

Deno.test("e2e service containers use the images of compose.yaml", () => {
  const compose = images("compose.yaml");
  const services = images(".github/workflows/e2e.yml").filter(
    (image) => !image.startsWith("mcr.microsoft.com/playwright:"),
  );
  assertEquals(
    services.map((image) => image.split(":")[0]).sort(),
    ["axllent/mailpit", "versity/versitygw"],
    "the web job needs the S3 server and Mailpit as services",
  );
  for (const image of services) {
    assert(
      compose.includes(image),
      `${image} in e2e.yml must be an image of compose.yaml (tag and digest)`,
    );
  }
});
