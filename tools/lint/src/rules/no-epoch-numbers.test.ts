import { fixtureTests } from "../testing.ts";

const RULES = "packages/rules/src/x.ts";

fixtureTests("no-epoch-numbers", [
  {
    name: "fails: epoch millis literal",
    file: RULES,
    source: "const x = 1_700_000_000_000;",
    count: 1,
  },
  {
    name: "fails: epoch seconds literal",
    file: RULES,
    source: "f(1700000000);",
    count: 1,
  },
  {
    name: "fails: number field named *At in an interface",
    file: RULES,
    source: "interface E { createdAt: number }",
    count: 1,
  },
  {
    name: "fails: number field named *Ms in a type",
    file: RULES,
    source: "type T = { timeoutMs: number; ok: string };",
    count: 1,
  },
  {
    name: "fails: snake_case field",
    file: RULES,
    source: "type T = { created_at: number };",
    count: 1,
  },
  {
    name: "fails: duration* field",
    file: RULES,
    source: "type T = { durationSeconds: number };",
    count: 1,
  },
  {
    name: "fails: class property",
    file: RULES,
    source: "class A { ts: number = 0; }",
    count: 1,
  },
  {
    name: "fails: object literal with a number",
    file: RULES,
    source: "const e = { startedAt: 12 };",
    count: 1,
  },
  {
    name: "fails: zod number",
    file: RULES,
    source: "const s = z.object({ expiresAt: z.number().int() });",
    count: 1,
  },
  {
    name: "fails: typed parameter",
    file: RULES,
    source: "function f(nowMs: number) {}",
    count: 1,
  },
  {
    name: "fails: variable initialised with a number",
    file: RULES,
    source: "const delayMs = 500;",
    count: 1,
  },
  {
    name: "fails in server",
    file: "server/src/x.ts",
    source: "type T = { updatedAt: number };",
    count: 1,
  },
  {
    name: "fails in packages/time",
    file: "packages/time/src/x.ts",
    source: "type T = { updatedAt: number };",
    count: 1,
  },
  {
    name: "fails in packages/geo",
    file: "packages/geo/src/x.ts",
    source: "type T = { updatedAt: number };",
    count: 1,
  },
  {
    name: "passes: Temporal and string fields",
    file: RULES,
    source: `interface E {
      createdAt: Temporal.Instant;
      expiresAt: string;
      timeout: Temporal.Duration;
    }
    const s = z.object({ expiresAt: z.string() });`,
    count: 0,
  },
  {
    name: "passes: ordinary numbers",
    file: RULES,
    source: `const radius = 1609;
    const big = 2147483647;
    const ns = 1_000_000_000;
    type T = { count: number; lat: number; latency: string };`,
    count: 0,
  },
  {
    name: "passes outside the scoped paths",
    file: "packages/client/src/x.ts",
    source: "type T = { createdAt: number }; const x = 1_700_000_000_000;",
    count: 0,
  },
]);
