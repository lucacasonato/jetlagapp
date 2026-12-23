import { isViewScope } from "../scope.ts";
import { forbiddenViewImport } from "../shared.ts";

/**
 * View modules in `packages/ui` may not import `@jetlag/client`,
 * `@jetlag/bridge` or `@jetlag/api` (V2-17, 04 §7.0). A view renders from
 * props and reports actions through callbacks. Controllers own the code that
 * talks to the client, the bridge and the API, and pass view-models in.
 * Type-only imports count too: a view that needs the type defines it itself
 * or takes it from a shared package.
 *
 * This covers `.ts`/`.tsx`. The ESLint plugin (`tools/lint/eslint`) does the
 * same for `.svelte`.
 */
const rule: Deno.lint.Rule = {
  create(context) {
    if (!isViewScope(context.filename)) return {};
    const check = (node: Deno.lint.Node, source: Deno.lint.Node | null) => {
      if (
        source === null || source.type !== "Literal" ||
        typeof source.value !== "string"
      ) return;
      const name = forbiddenViewImport(source.value);
      if (name === undefined) return;
      context.report({
        node,
        message: `A view module imports ${JSON.stringify(source.value)}.`,
        hint: `Views may not import ${name} (V2-17). Pass data in as props ` +
          "and report actions through callbacks; a controller does the rest.",
      });
    };
    return {
      ImportDeclaration: (node) => check(node, node.source),
      ExportAllDeclaration: (node) => check(node, node.source),
      ExportNamedDeclaration: (node) => check(node, node.source),
      ImportExpression: (node) => check(node, node.source),
    };
  },
};

export default rule;
