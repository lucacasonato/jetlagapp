import type { Rule } from "eslint";
import { isUiScope } from "../../src/scope.ts";
import { hasLetters, SPEAKING_CALLS, TEXT_NAMES } from "../../src/shared.ts";
import {
  calleeNames,
  type EsNode,
  hasAncestor,
  keyNameOf,
  nameOf,
  stringsIn,
} from "../ast.ts";

/** Story files describe themselves with `defineMeta({ title, parameters })`. */
const META_CALL = "defineMeta";

/** True for `title` and everything under `parameters` of a `defineMeta` call. */
function isStoryMetadata(property: EsNode): boolean {
  const object = property.parent;
  const call = object?.parent;
  if (
    object?.type === "ObjectExpression" && call?.type === "CallExpression" &&
    nameOf(call["callee"] as EsNode) === META_CALL
  ) {
    const key = keyNameOf(
      property["key"] as EsNode,
      property["computed"] === true,
    );
    return key === "title" || key === "parameters";
  }
  return hasAncestor(property, (ancestor) => {
    if (ancestor.type !== "Property") return false;
    const key = keyNameOf(
      ancestor["key"] as EsNode,
      ancestor["computed"] === true,
    );
    return key === "parameters" && isStoryMetadata(ancestor);
  });
}

/** Inside `<style>` and `<script>` the parser also reports text nodes. */
const isCodeElement = (n: EsNode): boolean =>
  n.type === "SvelteStyleElement" || n.type === "SvelteScriptElement";

/**
 * Bans visible text literals in Svelte UI code: text nodes, string literals
 * in text-bearing attributes and props, and `announce()` arguments. Text comes
 * from message catalogs (05 §15, 04 §4.7). Punctuation, digits and symbols
 * are allowed. Story metadata (`defineMeta` title and parameters) is not UI.
 *
 * This is the `.svelte` counterpart of `src/rules/no-literal-text.ts`.
 */
const rule: Rule.RuleModule = {
  meta: {
    type: "problem",
    docs: { description: "No visible text literals in UI code (V2-6)." },
    schema: [],
    messages: {
      literal:
        "Visible text literal {{text}}. Use a message from the catalog (05 §15, 04 §4.7).",
    },
  },
  create(context) {
    if (!isUiScope(context.filename)) return {};
    const report = (n: EsNode, text: string) =>
      context.report({
        node: n as unknown as Rule.Node,
        messageId: "literal",
        data: { text: JSON.stringify(text.trim()) },
      });

    const listeners: Record<string, (n: EsNode) => void> = {
      SvelteText(n) {
        if (hasAncestor(n, isCodeElement)) return;
        const value = n["value"] as string;
        if (hasLetters(value)) report(n, value);
      },
      SvelteMustacheTag(n) {
        // A string in a child expression: `{ok ? "Yes" : "No"}`. Attribute
        // values are checked with their attribute.
        if (n.parent?.type === "SvelteAttribute" || n["kind"] !== "text") {
          return;
        }
        const text = stringsIn(n["expression"] as EsNode).find(hasLetters);
        if (text !== undefined) report(n, text);
      },
      SvelteAttribute(n) {
        const name = (n["key"] as EsNode)["name"] as string | undefined;
        if (name === undefined || !TEXT_NAMES.has(name.toLowerCase())) return;
        for (const part of n["value"] as EsNode[]) {
          const strings = part.type === "SvelteLiteral"
            ? [part["value"] as string]
            : part.type === "SvelteMustacheTag"
            ? stringsIn(part["expression"] as EsNode)
            : [];
          const text = strings.find(hasLetters);
          if (text !== undefined) {
            report(n, text);
            break;
          }
        }
      },
      Property(n) {
        if (n.parent?.type !== "ObjectExpression") return;
        const key = keyNameOf(n["key"] as EsNode, n["computed"] === true);
        if (key === undefined || !TEXT_NAMES.has(key.toLowerCase())) return;
        if (isStoryMetadata(n)) return;
        const text = stringsIn(n["value"] as EsNode).find(hasLetters);
        if (text !== undefined) report(n, text);
      },
      CallExpression(n) {
        const callee = n["callee"] as EsNode;
        const names = calleeNames(callee);
        const name = names[names.length - 1];
        if (name === undefined || !SPEAKING_CALLS.has(name)) return;
        for (const arg of n["arguments"] as EsNode[]) {
          const text = stringsIn(arg).find(hasLetters);
          if (text !== undefined) report(arg, text);
        }
      },
    };
    return listeners as Rule.RuleListener;
  },
};

export default rule;
