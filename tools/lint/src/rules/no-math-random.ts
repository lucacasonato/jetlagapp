import { nameOf } from "../ast.ts";
import { isDeterministicScope } from "../scope.ts";

/**
 * Bans `Math.random` in deterministic code. Randomness comes from the seeded
 * RNG passed in by the caller (05 §11.1).
 */
const rule: Deno.lint.Rule = {
  create(context) {
    if (!isDeterministicScope(context.filename)) return {};
    return {
      MemberExpression(node) {
        if (nameOf(node.object) !== "Math") return;
        const name = node.computed
          ? (node.property.type === "Literal"
            ? nameOf(node.property)
            : undefined)
          : nameOf(node.property);
        if (name !== "random") return;
        context.report({
          node,
          message: "`Math.random` is not allowed in this package.",
          hint: "Use the injected, seeded RNG (05 §11.1).",
        });
      },
    };
  },
};

export default rule;
