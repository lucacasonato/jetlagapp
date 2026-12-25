// Supply chain pins (SEC-06, 05 §13): base images by digest, actions by
// commit SHA, and a CODEOWNERS file that still points at real paths.
import { assert } from "@std/assert";

const ROOT = new URL("../../../", import.meta.url);

function read(path: string): string {
  return Deno.readTextFileSync(new URL(path, ROOT));
}

function exists(path: string): boolean {
  try {
    Deno.statSync(new URL(path, ROOT));
    return true;
  } catch {
    return false;
  }
}

function* files(dir: string): Generator<string> {
  for (const entry of Deno.readDirSync(new URL(dir, ROOT))) {
    const path = `${dir}${entry.name}`;
    if (entry.isDirectory) {
      if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
      yield* files(`${path}/`);
    } else {
      yield path;
    }
  }
}

const DOCKERFILES = [
  ...files("deploy/"),
  ...files("pipelines/"),
  ...files("workers/"),
  ...files("tools/"),
].filter((p) => /(^|\/)(Dockerfile|[^/]*\.Dockerfile)$/.test(p));

Deno.test("every Dockerfile is found", () => {
  assert(
    DOCKERFILES.includes("deploy/railway/api.Dockerfile") &&
      DOCKERFILES.includes("deploy/railway/media-worker.Dockerfile") &&
      DOCKERFILES.includes("pipelines/maps/Dockerfile"),
    `found ${DOCKERFILES.join(", ")}`,
  );
});

Deno.test("every base image in every Dockerfile is pinned by digest", () => {
  for (const path of DOCKERFILES) {
    const args = new Map<string, string>();
    const stages = new Set<string>();
    for (const line of read(path).split("\n")) {
      const arg = /^ARG\s+(\w+)=(\S+)\s*$/.exec(line);
      if (arg) args.set(arg[1]!, arg[2]!);
      const from = /^FROM\s+(?:--platform=\S+\s+)?(\S+)(?:\s+AS\s+(\S+))?/i
        .exec(line);
      const copy = /^COPY\s+--from=(\S+)/.exec(line);
      const ref = from?.[1] ?? copy?.[1];
      if (ref) {
        const resolved = ref.replace(
          /\$\{(\w+)\}/g,
          (_, name: string) => args.get(name) ?? `\${${name}}`,
        );
        // A stage of this file, or an empty image.
        if (!stages.has(resolved) && resolved !== "scratch") {
          assert(
            /@sha256:[0-9a-f]{64}$/.test(resolved),
            `${path}: ${line.trim()} must pin the image by digest`,
          );
        }
      }
      if (from?.[2]) stages.add(from[2]);
    }
  }
});

Deno.test("every workflow action is pinned to a commit SHA", () => {
  for (const path of files(".github/workflows/")) {
    for (const m of read(path).matchAll(/^\s*-?\s*uses:\s*(\S+)/gm)) {
      const ref = m[1]!;
      if (ref.startsWith("./")) continue;
      assert(
        /@[0-9a-f]{40}$/.test(ref),
        `${path}: ${ref} must be pinned to a full commit SHA`,
      );
    }
  }
});

Deno.test("CODEOWNERS only lists paths that exist and covers the sensitive ones", () => {
  const patterns = read(".github/CODEOWNERS")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"))
    .map((l) => l.split(/\s+/)[0]!);
  for (const pattern of patterns) {
    if (pattern === "*") continue;
    assert(pattern.startsWith("/"), `${pattern} must be anchored at the root`);
    assert(!pattern.includes("*"), `${pattern}: list exact paths`);
    assert(exists(pattern.slice(1)), `CODEOWNERS lists missing ${pattern}`);
  }
  for (
    const required of [
      "*",
      "/server/src/auth/",
      "/packages/rules/src/visibility.ts",
      "/packages/api/src/contract.test.ts",
      "/server/src/canary/",
      "/deploy/",
      "/.github/",
    ]
  ) {
    assert(patterns.includes(required), `CODEOWNERS must list ${required}`);
  }
});
