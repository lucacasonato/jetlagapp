import type { Rule } from "eslint";
import { isViewScope } from "../../src/scope.ts";
import { forbiddenViewImport } from "../../src/shared.ts";
import type { EsNode } from "../ast.ts";

/**
 * View modules in `packages/ui` may not import `@jetlag/client`,
 * `@jetlag/bridge` or `@jetlag/api` (V2-17, 04 §7.0). A view renders from
 * props and reports actions through callbacks. Controllers own the code that
 * talks to the client, the bridge and the API, and pass view-models in.
 * Type-only imports count too.
 *
 * This is the `.svelte` counterpart of `src/rules/no-view-imports.ts`.
 */
const rule: Rule.RuleModule = {
  meta: {
    type: "problem",
    docs: {
      description: "Views may not import the client, the bridge or the API.",
    },
    schema: [],
    messages: {
      forbidden:
        "A view module imports {{specifier}}. Views may not import {{name}} (V2-17): pass data in as props and report actions through callbacks; a controller does the rest.",
    },
  },
  create(context) {
    if (!isViewScope(context.filename)) return {};
    const check = (n: EsNode) => {
      const source = n["source"] as EsNode | null | undefined;
      if (
        source === null || source === undefined || source.type !== "Literal" ||
        typeof source["value"] !== "string"
      ) return;
      const name = forbiddenViewImport(source["value"]);
      if (name === undefined) return;
      context.report({
        node: n as unknown as Rule.Node,
        messageId: "forbidden",
        data: { specifier: JSON.stringify(source["value"]), name },
      });
    };
    const listeners: Record<string, (n: EsNode) => void> = {
      ImportDeclaration: check,
      ExportAllDeclaration: check,
      ExportNamedDeclaration: check,
      ImportExpression: check,
    };
    return listeners as Rule.RuleListener;
  },
};

export default rule;
