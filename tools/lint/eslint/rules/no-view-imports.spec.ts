import { component, svelteTester, UI_FILE } from "../tester.ts";
import rule from "./no-view-imports.ts";

const bad = (name: string, script: string, errors = 1) => ({
  name,
  code: component("<div></div>", script),
  filename: UI_FILE,
  errors,
});
const good = (name: string, script: string, filename = UI_FILE) => ({
  name,
  code: component("<div></div>", script),
  filename,
});

svelteTester().run("no-view-imports", rule, {
  invalid: [
    bad(
      "fails: import of the client",
      'import { client } from "@jetlag/client";',
    ),
    bad(
      "fails: import of the bridge",
      'import { haptics } from "@jetlag/bridge";',
    ),
    bad("fails: import of the API", 'import { api } from "@jetlag/api";'),
    bad(
      "fails: a subpath of a forbidden package",
      'import { x } from "@jetlag/client/store";',
    ),
    bad(
      "fails: type-only import",
      'import type { Question } from "@jetlag/api";',
    ),
    bad("fails: dynamic import", 'const m = import("@jetlag/client");'),
    bad(
      "fails: re-export",
      'export { client } from "@jetlag/client"; export * from "@jetlag/bridge";',
      2,
    ),
    {
      name: "fails: a module script",
      code:
        '<script module lang="ts">\n  import { client } from "@jetlag/client";\n</script>\n<div></div>',
      filename: UI_FILE,
      errors: 1,
    },
  ],
  valid: [
    good(
      "passes: other workspace packages",
      'import { t } from "@jetlag/i18n"; import { km } from "@jetlag/rules";',
    ),
    good(
      "passes: a package that only starts with the same letters",
      'import { x } from "@jetlag/client-utils";',
    ),
    good("passes: relative imports", 'import { x } from "../a.ts";'),
    good(
      "passes: outside packages/ui",
      'import { api } from "@jetlag/api";',
      "packages/client/src/Example.svelte",
    ),
    good(
      "passes: apps are controllers",
      'import { client } from "@jetlag/client";',
      "apps/web/src/screens/Home.svelte",
    ),
  ],
});
