import type { Rule } from "eslint";
import { isUiScope } from "../../src/scope.ts";
import {
  COLOUR_ATTRIBUTES,
  rawCssColour,
  rawProblem,
  SIZE_PROPS,
} from "../../src/shared.ts";
import {
  calleeNames,
  type EsNode,
  isNonZeroNumber,
  keyNameOf,
  stringsIn,
} from "../ast.ts";

const HINT = "Use design tokens and `@jetlag/ui` components (04 §7.1).";

/**
 * Bans raw colours, raw sizes and inline styles in Svelte UI code: the
 * `style` attribute, `style:prop` directives (a `style:--custom` directive
 * that passes a token is allowed, as the way a component hands a token to
 * its own CSS), `el.style…` writes, colour and unit literals in strings, and
 * bare numbers in size props. In `<style>` blocks literal colours are banned
 * (use the token variables). Sizes there are allowed: hairlines, device
 * frames and `rem` layouts that are not tokens yet.
 *
 * This is the `.svelte` counterpart of `src/rules/no-raw-style.ts`.
 */
const rule: Rule.RuleModule = {
  meta: {
    type: "problem",
    docs: { description: "No raw colours, sizes or inline styles in UI code." },
    schema: [],
    messages: {
      raw: `Raw {{kind}} {{text}}. ${HINT}`,
      inline: `{{what}}. ${HINT}`,
    },
  },
  create(context) {
    if (!isUiScope(context.filename)) return {};
    const reportRaw = (n: EsNode, kind: string, text: string) =>
      context.report({
        node: n as unknown as Rule.Node,
        messageId: "raw",
        data: { kind, text: JSON.stringify(text.trim()) },
      });
    const reportInline = (n: EsNode, what: string) =>
      context.report({
        node: n as unknown as Rule.Node,
        messageId: "inline",
        data: { what },
      });
    const reportString = (n: EsNode, text: string) => {
      const kind = rawProblem(text);
      if (kind !== undefined) reportRaw(n, kind, text);
    };
    const touchesStyle = (n: EsNode) => calleeNames(n).includes("style");

    const listeners: Record<string, (n: EsNode) => void> = {
      SvelteAttribute(n) {
        const name = ((n["key"] as EsNode)["name"] as string | undefined)
          ?.toLowerCase();
        if (name === undefined) return;
        if (name === "style") {
          reportInline(n, "Inline `style` attribute");
          return;
        }
        if (!COLOUR_ATTRIBUTES.has(name)) return;
        for (const part of n["value"] as EsNode[]) {
          const strings = part.type === "SvelteLiteral"
            ? [part["value"] as string]
            : part.type === "SvelteMustacheTag"
            ? stringsIn(part["expression"] as EsNode)
            : [];
          for (const text of strings) {
            if (rawCssColour(text)) reportRaw(n, "colour", text);
          }
        }
      },
      SvelteStyleDirective(n) {
        const key = n["key"] as EsNode;
        const name = (key["name"] as EsNode)["name"] as string;
        if (!name.startsWith("--")) {
          reportInline(n, `Inline style \`${name}\``);
          return;
        }
        for (const part of (n["value"] as EsNode[]) ?? []) {
          const strings = part.type === "SvelteLiteral"
            ? [part["value"] as string]
            : [];
          for (const text of strings) reportString(n, text);
        }
      },
      SvelteStyleElement(n) {
        const text = (n["children"] as EsNode[])
          .map((c) => (c["value"] as string | undefined) ?? "")
          .join("");
        const match = text.match(
          /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![\w-])|(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\([^)]*\)/i,
        );
        if (match !== null) reportRaw(n, "colour", match[0]);
      },
      Property(n) {
        if (n.parent?.type !== "ObjectExpression") return;
        const key = keyNameOf(n["key"] as EsNode, n["computed"] === true);
        if (
          key !== undefined && SIZE_PROPS.has(key.toLowerCase()) &&
          isNonZeroNumber(n["value"] as EsNode)
        ) {
          reportRaw(n, "size", key);
        }
      },
      Literal(n) {
        if (typeof n["value"] !== "string") return;
        const parent = n.parent;
        if (
          parent?.type === "ImportDeclaration" ||
          parent?.type === "ExportAllDeclaration" ||
          parent?.type === "ExportNamedDeclaration"
        ) return;
        reportString(n, n["value"]);
      },
      TemplateElement(n) {
        const value = n["value"] as { cooked?: string | null; raw: string };
        reportString(n, value.cooked ?? value.raw);
      },
      AssignmentExpression(n) {
        const left = n["left"] as EsNode;
        if (left.type === "MemberExpression" && touchesStyle(left)) {
          reportInline(n, "Inline style written through `.style`");
        }
      },
      CallExpression(n) {
        const callee = n["callee"] as EsNode;
        if (callee.type !== "MemberExpression") return;
        const names = calleeNames(callee);
        const method = names[names.length - 1];
        const first = (n["arguments"] as EsNode[])[0];
        const writesStyleAttr = method === "setAttribute" &&
          first?.type === "Literal" && first["value"] === "style";
        const writesStyleProp = names.includes("style") &&
          (method === "setProperty" || method === "removeProperty");
        if (writesStyleAttr || writesStyleProp) {
          reportInline(n, "Inline style written through the DOM");
        }
      },
    };
    return listeners as Rule.RuleListener;
  },
};

export default rule;
