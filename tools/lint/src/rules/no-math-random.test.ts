import { fixtureTests } from "../testing.ts";

fixtureTests("no-math-random", [
  {
    name: "fails in rules",
    file: "packages/rules/src/x.ts",
    source: "const r = Math.random();",
    count: 1,
  },
  {
    name: "fails: computed access",
    file: "packages/rules/src/x.ts",
    source: 'Math["random"]();',
    count: 1,
  },
  {
    name: "fails in server",
    file: "server/src/x.ts",
    source: "const r = Math.random();",
    count: 1,
  },
  {
    name: "passes: other Math functions",
    file: "packages/rules/src/x.ts",
    source: "Math.floor(x); Math.max(a, b);",
    count: 0,
  },
  {
    name: "passes: injected rng",
    file: "packages/rules/src/x.ts",
    source: "const r = rng.next();",
    count: 0,
  },
  {
    name: "passes outside the scoped paths",
    file: "packages/ui/src/x.ts",
    source: "const r = Math.random();",
    count: 0,
  },
]);
