import { fixtureTests } from "../testing.ts";

const RULES = "packages/rules/src/x.ts";

fixtureTests("no-date", [
  { name: "fails: new Date", file: RULES, source: "new Date();", count: 1 },
  { name: "fails: Date.now", file: RULES, source: "Date.now();", count: 1 },
  { name: "fails: Date()", file: RULES, source: "Date();", count: 1 },
  {
    name: "fails: Date type",
    file: RULES,
    source: "export function f(d: Date) {}",
    count: 1,
  },
  {
    name: "fails: globalThis.Date",
    file: RULES,
    source: "globalThis.Date.now();",
    count: 1,
  },
  {
    name: "fails: instanceof Date",
    file: RULES,
    source: "x instanceof Date;",
    count: 1,
  },
  { name: "fails: getTime", file: RULES, source: "a.getTime();", count: 1 },
  {
    name: "fails in packages/time",
    file: "packages/time/src/x.ts",
    source: "Date.now();",
    count: 1,
  },
  {
    name: "fails in packages/geo",
    file: "packages/geo/src/x.ts",
    source: "Date.now();",
    count: 1,
  },
  {
    name: "fails in server",
    file: "server/src/x.ts",
    source: "Date.now();",
    count: 1,
  },
  {
    name: "fails with an absolute path",
    file: "/home/runner/work/repo/server/src/x.ts",
    source: "Date.now();",
    count: 1,
  },
  {
    name: "passes: Temporal",
    file: RULES,
    source: "const now = Temporal.Instant.from(s);",
    count: 0,
  },
  {
    name: "passes: Intl.DateTimeFormat and PlainDate",
    file: RULES,
    source:
      "new Intl.DateTimeFormat(); Temporal.PlainDate.from(s); const x = { Date: 1 }; y.Date;",
    count: 0,
  },
  {
    name: "passes outside the scoped paths",
    file: "packages/client/src/x.ts",
    source: "Date.now();",
    count: 0,
  },
  {
    name: "passes in tools",
    file: "tools/lint/src/x.ts",
    source: "new Date();",
    count: 0,
  },
]);
