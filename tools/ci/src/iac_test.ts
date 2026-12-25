// Static checks on deploy/railway/railway.ts and the drift workflow (SEC-05,
// 05 §13 S3/S4). `railway.ts` is evaluated for both environments, the same way
// `railway config plan` does, and the resulting nodes are inspected. Nothing
// here talks to Railway. What the live project looks like is checked by the
// drift workflow and deploy/railway/iac-drift.md.
import { assert, assertEquals } from "@std/assert";
import program from "../../../deploy/railway/railway.ts";

const ROOT = new URL("../../../", import.meta.url);

function read(path: string): string {
  return Deno.readTextFileSync(new URL(path, ROOT));
}

// The parts of the graph nodes these tests look at.
interface Variable {
  type: string;
  isSealed?: boolean | null;
  value?: string | null;
}
interface Node {
  type: string;
  name: string;
  variables?: Record<string, Variable>;
  cdn?: { enabled?: boolean | null } | null;
}
interface Definition {
  resources?: (Node | Node[])[];
}

const ENVIRONMENTS = ["staging", "production"] as const;

function evaluate(environment: (typeof ENVIRONMENTS)[number]): Node[] {
  const ctx = { isEnvironment: (name: string) => name === environment };
  const definition = (program as unknown as (
    ctx: unknown,
    project: (name: string, definition: Definition) => Definition,
  ) => Definition)(ctx, (name, rest) => ({ name, ...rest }));
  return (definition.resources ?? []).flat();
}

/**
 * Names that hold a secret. Public ids (`APNS_KEY_ID`, `VAPID_PUBLIC_KEY`,
 * `LITESTREAM_ACCESS_KEY_ID`), file paths and key ids are not secrets.
 */
const SECRET =
  /TOKEN|SECRET|PEPPER|PASSWORD|CREDENTIAL|SERVICE_ACCOUNT|PRIVATE_KEY|ACCESS_KEY|_KEY$/;
const NOT_SECRET = /_KEY_ID$|_KEY_FILE$|PUBLIC_KEY$|_CURRENT$/;

function isSecretName(name: string): boolean {
  return SECRET.test(name) && !NOT_SECRET.test(name);
}

/** Secrets that `server/src/config.ts` reads. Add new ones when you see them. */
const SERVER_SECRETS = [
  "APNS_KEY",
  "APPLE_PRIVATE_KEY",
  "AUTH_SECRET",
  "DEPLOY_TOKEN",
  "FCM_SERVICE_ACCOUNT",
  "MAPS_S3_SECRET_ACCESS_KEY",
  "MAP_PIPELINE_TOKEN",
  "MEDIA_WORKER_TOKEN",
  "BREVO_API_KEY",
  "S3_SECRET_ACCESS_KEY",
  "UNLOCK_PEPPERS",
  "VAPID_PRIVATE_KEY",
];

Deno.test("secret names: the pattern covers the server's secrets only", () => {
  const names = new Set(
    [...read("server/src/config.ts").matchAll(/^ {2}([A-Z][A-Z0-9_]+): z\b/gm)]
      .map((m) => m[1]!),
  );
  assert(names.size > 20, "found the variables of the config schema");
  for (const name of SERVER_SECRETS) {
    assert(names.has(name), `${name} is in the server config`);
    assert(isSecretName(name), `${name} is recognised as a secret`);
  }
  // Public ids, key ids and file paths must not trip the check.
  for (
    const name of [
      "APNS_KEY_ID",
      "VAPID_PUBLIC_KEY",
      "TLS_KEY_FILE",
      "UNLOCK_PEPPER_CURRENT",
      "LITESTREAM_ACCESS_KEY_ID",
    ]
  ) {
    assert(!isSecretName(name), `${name} is not a secret`);
  }
});

for (const environment of ENVIRONMENTS) {
  Deno.test(`${environment}: secret variables are never plain values`, () => {
    for (const node of evaluate(environment)) {
      for (const [name, variable] of Object.entries(node.variables ?? {})) {
        if (!isSecretName(name)) continue;
        const ok = variable.type === "preserve" ||
          variable.type === "reference" ||
          variable.type === "sharedReference" ||
          (variable.type === "literal" && variable.isSealed === true &&
            (variable.value ?? "") === "");
        assert(
          ok,
          `${node.name}: ${name} must be preserve(), a ref() or sealed, ` +
            `not a ${variable.type} value in git`,
        );
      }
    }
  });

  Deno.test(`${environment}: hand-set secrets are declared with preserve()`, () => {
    const api = evaluate(environment).find((n) => n.name === "api");
    assert(api !== undefined, "api is in the file");
    for (const name of ["DEPLOY_TOKEN", "BREVO_API_KEY"]) {
      assertEquals(api.variables?.[name]?.type, "preserve", name);
    }
  });

  Deno.test(`${environment}: the CDN is off for api`, () => {
    const services = evaluate(environment).filter((n) => n.type === "service");
    const api = services.find((n) => n.name === "api");
    assert(api !== undefined, "api is in the file");
    assert(
      api.cdn !== undefined && api.cdn !== null,
      "api sets `cdn` explicitly, so removing it is a change",
    );
    assertEquals(api.cdn.enabled, false);
    // Only a static site (a Website) may use the CDN, never a service.
    for (const service of services) {
      assertEquals(service.cdn?.enabled ?? false, false, service.name);
    }
  });
}

const WORKFLOW = ".github/workflows/iac-drift.yml";

Deno.test("drift workflow: scheduled, manual, no pull request, bounded", () => {
  const text = read(WORKFLOW);
  const on = text.match(/^on:\n((?: {2,}.*\n|\n)+)/m)?.[1] ?? "";
  assert(/^ {2}schedule:/m.test(on), "has a schedule");
  assert(/^ {2}workflow_dispatch:/m.test(on), "can be run by hand");
  assert(
    !/pull_request|push:|issue_comment|workflow_run/.test(on),
    "no PR trigger",
  );
  assert(/^permissions:\n {2}contents: read\n/m.test(text), "read-only token");
  assert(/^ {4}timeout-minutes: \d+$/m.test(text), "job timeout");
  const steps = text.split(/^ {6}- /m).slice(1);
  assert(steps.length >= 4);
  for (const step of steps) {
    assert(
      /timeout-minutes:/.test(step),
      `step has a timeout: ${step.slice(0, 40)}`,
    );
  }
});

Deno.test("drift workflow: plans both environments and fails on a diff", () => {
  // Comments may name the flags they warn about.
  const text = read(WORKFLOW).split("\n")
    .filter((line) => !line.trimStart().startsWith("#")).join("\n");
  assert(text.includes("railway config plan"));
  assert(text.includes("--detailed-exit-code"));
  assert(text.includes("--file deploy/railway/railway.ts"));
  assert(!text.includes("config apply"), "never applies");
  assert(!text.includes("--show-values"), "never prints variable values");
  assert(!text.includes("--decrypt-variables"));
  assert(/environment: \[staging, production\]/.test(text));
  assert(text.includes("secrets.RAILWAY_TOKEN_STAGING"));
  assert(text.includes("secrets.RAILWAY_TOKEN_PRODUCTION"));
  // The railway CLI is pinned to an exact version.
  assert(/@railway\/cli@\d+\.\d+\.\d+\b/.test(text));
});

Deno.test("drift workflow: every action is pinned to a commit", () => {
  const uses = [...read(WORKFLOW).matchAll(/^\s*- uses: (\S+)/gm)];
  assert(uses.length > 0);
  for (const use of uses) {
    assert(/@[0-9a-f]{40}$/.test(use[1]!), `pinned: ${use[1]}`);
  }
});

Deno.test("the under-attack runbook exists and covers its parts", () => {
  const text = read("deploy/railway/runbooks/under-attack.md");
  for (
    const part of [
      "railway waf under-attack enable",
      "railway waf under-attack disable",
      "--duration",
      "Recognise an attack",
      "rate.ts",
      "email.ts",
      "circuit breaker",
      "Rollback",
      "product owner",
    ]
  ) {
    assert(text.includes(part), `runbook mentions ${part}`);
  }
});
