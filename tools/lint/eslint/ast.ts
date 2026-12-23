// Small AST helpers for the ESLint rules. Svelte scripts and template
// expressions are ESTree, so these mirror `../src/ast.ts` (which is written
// for `deno lint`'s node types). Nodes are typed loosely on purpose: the
// svelte parser adds node types that `estree` does not know.

export interface EsNode {
  readonly type: string;
  readonly parent?: EsNode | null;
  readonly [key: string]: unknown;
}

const node = (value: unknown): EsNode | undefined =>
  typeof value === "object" && value !== null && "type" in value
    ? value as EsNode
    : undefined;

const str = (value: unknown): string | undefined =>
  typeof value === "string" ? value : undefined;

/** Name of an identifier, or the value of a string literal. */
export function nameOf(n: EsNode | null | undefined): string | undefined {
  if (n === null || n === undefined) return undefined;
  if (n.type === "Identifier") return str(n["name"]);
  if (n.type === "Literal") return str(n["value"]);
  return undefined;
}

/** Key name of a property-like node, ignoring computed keys. */
export function keyNameOf(key: EsNode, computed: boolean): string | undefined {
  if (computed && key.type !== "Literal") return undefined;
  return nameOf(key);
}

/** Strips type-only wrappers (`x as T`, `x!`, `x satisfies T`). */
export function unwrap(n: EsNode): EsNode {
  let current = n;
  while (
    current.type === "TSAsExpression" ||
    current.type === "TSNonNullExpression" ||
    current.type === "TSSatisfiesExpression" ||
    current.type === "TSTypeAssertion"
  ) {
    const inner = node(current["expression"]);
    if (inner === undefined) break;
    current = inner;
  }
  return current;
}

/**
 * String values an expression can evaluate to directly: literals, template
 * strings (quasi text only), and the branches of `?:`, `||`, `&&`, `??`.
 */
export function stringsIn(n: EsNode): string[] {
  const expr = unwrap(n);
  switch (expr.type) {
    case "Literal":
      return typeof expr["value"] === "string" ? [expr["value"]] : [];
    case "TemplateLiteral": {
      const quasis = (expr["quasis"] as EsNode[]) ?? [];
      return quasis.map((q) => {
        const value = q["value"] as { cooked?: string | null; raw: string };
        return value.cooked ?? value.raw;
      });
    }
    case "ConditionalExpression":
      return [
        ...stringsIn(expr["consequent"] as EsNode),
        ...stringsIn(expr["alternate"] as EsNode),
      ];
    case "LogicalExpression":
      return [
        ...stringsIn(expr["left"] as EsNode),
        ...stringsIn(expr["right"] as EsNode),
      ];
    default:
      return [];
  }
}

/**
 * Names along a callee chain: `ctx.log.child({}).info` gives
 * `["ctx", "log", "child", "info"]`.
 */
export function calleeNames(n: EsNode): string[] {
  const expr = unwrap(n);
  switch (expr.type) {
    case "Identifier":
      return [str(expr["name"]) ?? ""];
    case "MemberExpression": {
      const computed = expr["computed"] === true;
      const property = computed
        ? undefined
        : nameOf(expr["property"] as EsNode);
      return [
        ...calleeNames(expr["object"] as EsNode),
        ...(property ? [property] : []),
      ];
    }
    case "CallExpression":
      return calleeNames(expr["callee"] as EsNode);
    default:
      return [];
  }
}

/** True for a non-zero number literal, also with a unary sign. */
export function isNonZeroNumber(n: EsNode): boolean {
  const expr = unwrap(n);
  if (expr.type === "UnaryExpression") {
    return isNonZeroNumber(expr["argument"] as EsNode);
  }
  return expr.type === "Literal" && typeof expr["value"] === "number" &&
    expr["value"] !== 0;
}

/** True if `n` or one of its ancestors satisfies `test`. */
export function hasAncestor(
  n: EsNode,
  test: (ancestor: EsNode) => boolean,
): boolean {
  for (let p = n.parent; p !== null && p !== undefined; p = p.parent) {
    if (test(p)) return true;
  }
  return false;
}
