import { calleeNames, keyNameOf, type Node, unwrap } from "../ast.ts";
import { isUiScope } from "../scope.ts";

/** `#fff`, `#ffffff80` and friends, as a whole value or after a separator. */
const HEX_COLOUR =
  /(?:^|[\s:,(\[])#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![\w-])/i;
/** `rgb(…)`, `oklch(…)`, `color-mix(…)` and friends. */
const COLOUR_FUNCTION =
  /(?:^|[^\w-])(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix)\(/i;
/** `12px`, `1.5rem`, `100vh`, as a whole value or after a separator. */
const SIZE_WITH_UNIT =
  /(?:^|[\s:,(\[])(-?(?:\d+\.?\d*|\.\d+))(?:px|rem|em|pt|vh|vw|vmin|vmax|dvh|svh|lvh|cqw|cqh)(?![\w-])/gi;

/** Style props where a bare number is a raw size. Compared lower-cased. */
const SIZE_PROPS = new Set([
  "width",
  "height",
  "minwidth",
  "maxwidth",
  "minheight",
  "maxheight",
  "padding",
  "paddingtop",
  "paddingbottom",
  "paddingleft",
  "paddingright",
  "margin",
  "margintop",
  "marginbottom",
  "marginleft",
  "marginright",
  "gap",
  "rowgap",
  "columngap",
  "top",
  "bottom",
  "left",
  "right",
  "inset",
  "fontsize",
  "lineheight",
  "letterspacing",
  "borderradius",
  "borderwidth",
]);

function rawProblem(text: string): string | undefined {
  if (HEX_COLOUR.test(text) || COLOUR_FUNCTION.test(text)) return "colour";
  for (const match of text.matchAll(SIZE_WITH_UNIT)) {
    if (Number(match[1]) !== 0) return "size";
  }
  return undefined;
}

function isNonZeroNumber(node: Node): boolean {
  const expr = unwrap(node);
  if (expr.type === "UnaryExpression") return isNonZeroNumber(expr.argument);
  return expr.type === "Literal" && typeof expr.value === "number" &&
    expr.value !== 0;
}

/** True for `x.style`, `x.style.y`, `x.style.y.z` and so on. */
function touchesStyle(node: Node): boolean {
  return calleeNames(node).includes("style");
}

/**
 * Bans raw colours, raw sizes and inline styles in UI code: the `style` prop,
 * `el.style…` writes, colour and unit literals in strings, and bare numbers
 * in size props. Styling comes from tokens and `@jetlag/ui` components
 * (04 §7.1).
 *
 * This covers `.ts`/`.tsx`. For `.svelte` see the TODO in `plugin.ts`.
 */
const rule: Deno.lint.Rule = {
  create(context) {
    if (!isUiScope(context.filename)) return {};
    const reportRaw = (node: Node, kind: string, text: string) =>
      context.report({
        node,
        message: `Raw ${kind} ${JSON.stringify(text.trim())}.`,
        hint: "Use design tokens and `@jetlag/ui` components (04 §7.1).",
      });
    const reportString = (node: Node, text: string) => {
      const kind = rawProblem(text);
      if (kind !== undefined) reportRaw(node, kind, text);
    };
    return {
      JSXAttribute(node) {
        if (node.name.type !== "JSXIdentifier") return;
        const name = node.name.name;
        if (name === "style") {
          context.report({
            node,
            message: "Inline `style` prop.",
            hint: "Use design tokens and `@jetlag/ui` components (04 §7.1).",
          });
          return;
        }
        const value = node.value;
        if (
          SIZE_PROPS.has(name.toLowerCase()) &&
          value?.type === "JSXExpressionContainer" &&
          value.expression.type !== "JSXEmptyExpression" &&
          isNonZeroNumber(value.expression)
        ) {
          reportRaw(node, "size", name);
        }
      },
      Property(node) {
        if (node.parent.type !== "ObjectExpression") return;
        const key = keyNameOf(node.key, node.computed);
        if (
          key !== undefined && SIZE_PROPS.has(key.toLowerCase()) &&
          isNonZeroNumber(node.value)
        ) {
          reportRaw(node, "size", key);
        }
      },
      Literal(node) {
        if (typeof node.value !== "string") return;
        // Import and export paths are not styles.
        const parent = node.parent;
        if (
          parent.type === "ImportDeclaration" ||
          parent.type === "ExportAllDeclaration" ||
          parent.type === "ExportNamedDeclaration"
        ) return;
        reportString(node, node.value);
      },
      TemplateElement(node) {
        reportString(node, node.cooked ?? node.raw);
      },
      AssignmentExpression(node) {
        if (node.left.type === "MemberExpression" && touchesStyle(node.left)) {
          context.report({
            node,
            message: "Inline style written through `.style`.",
            hint: "Use design tokens and `@jetlag/ui` components (04 §7.1).",
          });
        }
      },
      CallExpression(node) {
        const callee = node.callee;
        if (callee.type !== "MemberExpression") return;
        const names = calleeNames(callee);
        const method = names[names.length - 1];
        const first = node.arguments[0];
        const writesStyleAttr = method === "setAttribute" &&
          first?.type === "Literal" && first.value === "style";
        const writesStyleProp = names.includes("style") &&
          (method === "setProperty" || method === "removeProperty");
        if (writesStyleAttr || writesStyleProp) {
          context.report({
            node,
            message: "Inline style written through the DOM.",
            hint: "Use design tokens and `@jetlag/ui` components (04 §7.1).",
          });
        }
      },
    };
  },
};

export default rule;
