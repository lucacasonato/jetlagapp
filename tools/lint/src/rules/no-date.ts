import { nameOf } from "../ast.ts";
import { isDeterministicScope } from "../scope.ts";

const GLOBAL_OBJECTS = new Set(["globalThis", "window", "self", "global"]);

/**
 * Bans `Date` (`new Date`, `Date.now`, `Date` types, `globalThis.Date`) and
 * `.getTime()` in deterministic code. Time goes through Temporal and an
 * injected clock (05 §2.6).
 */
const rule: Deno.lint.Rule = {
  create(context) {
    if (!isDeterministicScope(context.filename)) return {};
    const report = (node: Deno.lint.Node) =>
      context.report({
        node,
        message: "`Date` is not allowed in this package.",
        hint: "Use Temporal types and the injected Clock (05 §2.6).",
      });
    return {
      Identifier(node) {
        if (node.name !== "Date") return;
        const parent = node.parent;
        switch (parent.type) {
          case "MemberExpression":
            // `x.Date` is only the global when `x` is a global object.
            if (parent.property === node && !parent.computed) {
              const owner = nameOf(parent.object);
              if (owner === undefined || !GLOBAL_OBJECTS.has(owner)) return;
            }
            break;
          case "Property":
          case "PropertyDefinition":
          case "MethodDefinition":
          case "TSPropertySignature":
          case "TSMethodSignature":
            if (parent.key === node && !parent.computed) return;
            break;
          case "ImportSpecifier":
          case "ExportSpecifier":
            return;
        }
        report(node);
      },
      CallExpression(node) {
        const callee = node.callee;
        if (
          callee.type === "MemberExpression" && !callee.computed &&
          nameOf(callee.property) === "getTime"
        ) {
          context.report({
            node,
            message: "`.getTime()` is not allowed in this package.",
            hint: "Use Temporal.Instant and Duration arithmetic (05 §2.6).",
          });
        }
      },
    };
  },
};

export default rule;
