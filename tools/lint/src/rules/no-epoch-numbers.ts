import { calleeNames, keyNameOf, type Node, unwrap } from "../ast.ts";
import { isDeterministicScope } from "../scope.ts";

// Epoch seconds and milliseconds between 2000-01-01 and 2100-01-01.
const EPOCH_SECONDS = [946_684_800, 4_102_444_800] as const;
const EPOCH_MILLIS = [946_684_800_000, 4_102_444_800_000] as const;
// Common non-time constants that fall in the range above.
const NOT_EPOCH = new Set([2 ** 31 - 1, 2 ** 31]);

const TIME_LAST_WORDS = new Set([
  "at",
  "ms",
  "millis",
  "epoch",
  "timestamp",
  "time",
  "ts",
]);
const TIME_FIRST_WORDS = new Set(["duration"]);

function words(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .split(/[\s_-]+/)
    .filter((word) => word !== "")
    .map((word) => word.toLowerCase());
}

/** Whether a field name says "this holds a point in time or a duration". */
export function isTimeName(name: string): boolean {
  const parts = words(name);
  if (parts.length === 0) return false;
  return TIME_LAST_WORDS.has(parts[parts.length - 1]) ||
    TIME_FIRST_WORDS.has(parts[0]);
}

function isPowerOfTen(value: number): boolean {
  return Number.isInteger(Math.log10(value));
}

export function looksLikeEpoch(value: number): boolean {
  if (!Number.isInteger(value) || NOT_EPOCH.has(value) || isPowerOfTen(value)) {
    return false;
  }
  return (value >= EPOCH_SECONDS[0] && value <= EPOCH_SECONDS[1]) ||
    (value >= EPOCH_MILLIS[0] && value <= EPOCH_MILLIS[1]);
}

function isNumberType(
  annotation: { typeAnnotation: Node } | null | undefined,
): boolean {
  const type = annotation?.typeAnnotation.type;
  return type === "TSNumberKeyword" || type === "TSBigIntKeyword";
}

function isNumericValue(node: Node): boolean {
  const expr = unwrap(node);
  if (expr.type === "Literal") {
    return typeof expr.value === "number" || typeof expr.value === "bigint";
  }
  if (expr.type === "UnaryExpression") return isNumericValue(expr.argument);
  if (expr.type === "CallExpression") {
    const names = calleeNames(expr);
    // Zod: `z.number()`, `z.coerce.number()`, `z.int()`.
    return names[0] === "z" &&
      (names.includes("number") || names.includes("int"));
  }
  return false;
}

/**
 * Bans epoch numbers in deterministic code: number-typed fields whose names
 * say "time" (`createdAt`, `timeoutMs`, `durationSeconds`, `ts`), and numeric
 * literals in the epoch range. Time is Temporal on the wire and in storage
 * (05 §2.6.2).
 */
const rule: Deno.lint.Rule = {
  create(context) {
    if (!isDeterministicScope(context.filename)) return {};
    const reportField = (node: Node, name: string) =>
      context.report({
        node,
        message: `\`${name}\` looks like a time held as a number.`,
        hint:
          "Use Temporal.Instant, Duration or ZonedDateTime, or their ISO strings (05 §2.6.2).",
      });
    return {
      Literal(node) {
        if (typeof node.value !== "number") return;
        // Deno reports `null` for literals with `_` separators, so use `raw`.
        if (looksLikeEpoch(Number(node.raw.replaceAll("_", "")))) {
          context.report({
            node,
            message: `\`${node.raw}\` looks like an epoch timestamp.`,
            hint: "Use Temporal.Instant (05 §2.6).",
          });
        }
      },
      TSPropertySignature(node) {
        const name = keyNameOf(node.key, node.computed);
        if (name && isTimeName(name) && isNumberType(node.typeAnnotation)) {
          reportField(node, name);
        }
      },
      PropertyDefinition(node) {
        const name = keyNameOf(node.key, node.computed);
        if (!name || !isTimeName(name)) return;
        if (
          isNumberType(node.typeAnnotation) ||
          (node.value !== null && isNumericValue(node.value))
        ) {
          reportField(node, name);
        }
      },
      Property(node) {
        if (node.parent.type !== "ObjectExpression") return;
        const name = keyNameOf(node.key, node.computed);
        if (name && isTimeName(name) && isNumericValue(node.value)) {
          reportField(node, name);
        }
      },
      Identifier(node) {
        // Variables and parameters: `let nowMs: number`, `(ts: number) => …`.
        if (isTimeName(node.name) && isNumberType(node.typeAnnotation)) {
          reportField(node, node.name);
        }
      },
      VariableDeclarator(node) {
        if (
          node.id.type === "Identifier" && isTimeName(node.id.name) &&
          node.init !== null && isNumericValue(node.init)
        ) {
          reportField(node, node.id.name);
        }
      },
    };
  },
};

export default rule;
