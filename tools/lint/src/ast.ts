// Small AST helpers shared by the rules.

export type Node = Deno.lint.Node;

/** Name of an identifier, or the value of a string literal. */
export function nameOf(node: Node | null | undefined): string | undefined {
  if (node === null || node === undefined) return undefined;
  if (node.type === "Identifier" || node.type === "JSXIdentifier") {
    return node.name;
  }
  if (node.type === "Literal" && typeof node.value === "string") {
    return node.value;
  }
  return undefined;
}

/** Key name of a property-like node, ignoring computed keys. */
export function keyNameOf(
  key: Node,
  computed: boolean,
): string | undefined {
  if (computed && key.type !== "Literal") return undefined;
  return nameOf(key);
}

/** Strips type-only wrappers (`x as T`, `x!`, `x satisfies T`). */
export function unwrap(node: Node): Node {
  let current = node;
  while (
    current.type === "TSAsExpression" ||
    current.type === "TSNonNullExpression" ||
    current.type === "TSSatisfiesExpression" ||
    current.type === "TSTypeAssertion"
  ) {
    current = current.expression;
  }
  return current;
}

/**
 * String values an expression can evaluate to directly: literals, template
 * strings (quasi text only), and the branches of `?:`, `||`, `&&`, `??`.
 */
export function stringsIn(node: Node): string[] {
  const expr = unwrap(node);
  switch (expr.type) {
    case "Literal":
      return typeof expr.value === "string" ? [expr.value] : [];
    case "TemplateLiteral":
      return expr.quasis.map((quasi) => quasi.cooked ?? quasi.raw);
    case "ConditionalExpression":
      return [...stringsIn(expr.consequent), ...stringsIn(expr.alternate)];
    case "LogicalExpression":
      return [...stringsIn(expr.left), ...stringsIn(expr.right)];
    default:
      return [];
  }
}

/**
 * Names along a callee chain: `ctx.log.child({}).info` gives
 * `["ctx", "log", "child", "info"]`.
 */
export function calleeNames(node: Node): string[] {
  const expr = unwrap(node);
  switch (expr.type) {
    case "Identifier":
      return [expr.name];
    case "MemberExpression": {
      const prop = expr.computed ? undefined : nameOf(expr.property);
      return [...calleeNames(expr.object), ...(prop ? [prop] : [])];
    }
    case "CallExpression":
      return calleeNames(expr.callee);
    default:
      return [];
  }
}
