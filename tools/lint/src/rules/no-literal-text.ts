import { keyNameOf, nameOf, stringsIn } from "../ast.ts";
import { isUiScope } from "../scope.ts";
import { hasLetters, SPEAKING_CALLS, TEXT_NAMES } from "../shared.ts";

/**
 * Bans visible text literals in UI code: JSX text, string literals in
 * text-bearing props, and `announce()` arguments. Text comes from message
 * catalogs (05 §15, 04 §4.7). Punctuation, digits and symbols are allowed.
 *
 * This covers `.ts`/`.tsx`. The ESLint plugin (`tools/lint/eslint`) does the
 * same for `.svelte`, with the same word lists from `shared.ts`.
 */
const rule: Deno.lint.Rule = {
  create(context) {
    if (!isUiScope(context.filename)) return {};
    const report = (node: Deno.lint.Node, text: string) =>
      context.report({
        node,
        message: `Visible text literal ${JSON.stringify(text.trim())}.`,
        hint: "Use a message from the catalog (05 §15, 04 §4.7).",
      });
    return {
      JSXText(node) {
        if (hasLetters(node.value)) report(node, node.value);
      },
      JSXExpressionContainer(node) {
        const parent = node.parent;
        // Only children: attributes are handled by `JSXAttribute`.
        if (parent.type !== "JSXElement" && parent.type !== "JSXFragment") {
          return;
        }
        if (node.expression.type === "JSXEmptyExpression") return;
        const text = stringsIn(node.expression).find(hasLetters);
        if (text !== undefined) report(node, text);
      },
      JSXAttribute(node) {
        if (node.name.type !== "JSXIdentifier") return;
        if (!TEXT_NAMES.has(node.name.name.toLowerCase())) return;
        const value = node.value;
        if (value === null) return;
        const strings = value.type === "JSXExpressionContainer"
          ? (value.expression.type === "JSXEmptyExpression"
            ? []
            : stringsIn(value.expression))
          : stringsIn(value);
        const text = strings.find(hasLetters);
        if (text !== undefined) report(node, text);
      },
      Property(node) {
        if (node.parent.type !== "ObjectExpression") return;
        const key = keyNameOf(node.key, node.computed);
        if (key === undefined || !TEXT_NAMES.has(key.toLowerCase())) return;
        const text = stringsIn(node.value).find(hasLetters);
        if (text !== undefined) report(node, text);
      },
      CallExpression(node) {
        const callee = node.callee;
        const name = callee.type === "MemberExpression" && !callee.computed
          ? nameOf(callee.property)
          : nameOf(callee);
        if (name === undefined || !SPEAKING_CALLS.has(name)) return;
        for (const arg of node.arguments) {
          const text = stringsIn(arg).find(hasLetters);
          if (text !== undefined) report(arg, text);
        }
      },
    };
  },
};

export default rule;
