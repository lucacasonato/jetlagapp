import { fixtureTests } from "../testing.ts";

const VIEW = "packages/ui/src/Button.ts";

fixtureTests("no-view-imports", [
  {
    name: "fails: import of the client",
    file: VIEW,
    source: 'import { client } from "@jetlag/client";',
    count: 1,
  },
  {
    name: "fails: import of the bridge",
    file: VIEW,
    source: 'import { haptics } from "@jetlag/bridge";',
    count: 1,
  },
  {
    name: "fails: import of the API",
    file: VIEW,
    source: 'import { api } from "@jetlag/api";',
    count: 1,
  },
  {
    name: "fails: a subpath of a forbidden package",
    file: VIEW,
    source: 'import { x } from "@jetlag/client/store";',
    count: 1,
  },
  {
    name: "fails: type-only import",
    file: VIEW,
    source: 'import type { Question } from "@jetlag/api";',
    count: 1,
  },
  {
    name: "fails: dynamic import",
    file: VIEW,
    source: 'const m = await import("@jetlag/client");',
    count: 1,
  },
  {
    name: "fails: re-export",
    file: VIEW,
    source:
      'export { client } from "@jetlag/client"; export * from "@jetlag/bridge";',
    count: 2,
  },
  {
    name: "passes: other workspace packages",
    file: VIEW,
    source:
      'import { t } from "@jetlag/i18n"; import { km } from "@jetlag/rules";',
    count: 0,
  },
  {
    name: "passes: a package that only starts with the same letters",
    file: VIEW,
    source: 'import { x } from "@jetlag/client-utils";',
    count: 0,
  },
  {
    name: "passes: outside packages/ui",
    file: "packages/client/src/store.ts",
    source: 'import { api } from "@jetlag/api";',
    count: 0,
  },
  {
    name: "passes: apps are controllers",
    file: "apps/web/src/screens/Home.ts",
    source: 'import { client } from "@jetlag/client";',
    count: 0,
  },
]);
