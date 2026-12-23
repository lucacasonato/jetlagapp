import { calleeNames, keyNameOf, nameOf, type Node, unwrap } from "../ast.ts";
import { isNoGeoLogsScope } from "../scope.ts";

/** Names that make a call a log call when they appear in the callee chain. */
const LOGGER_NAMES = new Set([
  "log",
  "logger",
  "console",
  "logEvent",
  "audit",
]);

/** Words that mean "a coordinate". A name matches if any of its words does. */
const GEO_WORDS = new Set([
  "lat",
  "lng",
  "lon",
  "long",
  "latitude",
  "longitude",
  "latlng",
  "lnglat",
  "coord",
  "coords",
  "coordinate",
  "coordinates",
  "position",
  "geo",
  "geopoint",
  "location",
]);

function words(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .split(/[\s_.\-]+/)
    .filter((word) => word !== "")
    .map((word) => word.toLowerCase());
}

export function isGeoName(name: string): boolean {
  return words(name).some((word) => GEO_WORDS.has(word));
}

function isLogCall(callee: Node): boolean {
  return calleeNames(callee).some((name) => LOGGER_NAMES.has(name));
}

function isSpanAttributeCall(callee: Node): boolean {
  const names = calleeNames(callee);
  const last = names[names.length - 1];
  return last === "setAttribute" || last === "setAttributes" ||
    last === "addEvent";
}

/**
 * Finds geo-named keys and values inside an argument: object keys,
 * identifiers, member accesses, and template interpolations. Function bodies
 * are not searched.
 */
function findGeo(node: Node, found: Node[]): void {
  const expr = unwrap(node);
  switch (expr.type) {
    case "Identifier":
      if (isGeoName(expr.name)) found.push(expr);
      break;
    case "MemberExpression": {
      const prop = expr.computed ? undefined : nameOf(expr.property);
      if (prop !== undefined && isGeoName(prop)) found.push(expr);
      else findGeo(expr.object, found);
      break;
    }
    case "ObjectExpression":
      for (const prop of expr.properties) {
        if (prop.type === "SpreadElement") {
          findGeo(prop.argument, found);
          continue;
        }
        const key = keyNameOf(prop.key, prop.computed);
        if (key !== undefined && isGeoName(key)) found.push(prop);
        else findGeo(prop.value, found);
      }
      break;
    case "ArrayExpression":
      for (const element of expr.elements) {
        if (element !== null) findGeo(element, found);
      }
      break;
    case "TemplateLiteral":
      for (const inner of expr.expressions) findGeo(inner, found);
      break;
    case "BinaryExpression":
    case "LogicalExpression":
      findGeo(expr.left, found);
      findGeo(expr.right, found);
      break;
    case "ConditionalExpression":
      findGeo(expr.consequent, found);
      findGeo(expr.alternate, found);
      break;
    case "SpreadElement":
      findGeo(expr.argument, found);
      break;
    case "CallExpression":
      // `JSON.stringify(position)`, `String(lat)`: look at the arguments.
      for (const arg of expr.arguments) findGeo(arg, found);
      break;
  }
}

/**
 * Bans coordinates in log calls and span attributes: fields or values named
 * `lat`, `lng`, `latitude`, `coords`, `position`, `location` and similar. The
 * logger takes typed fields and `GeoPoint` serialises to `"[geo]"`, but this
 * catches the mistake before it gets that far (05 §9.3).
 */
const rule: Deno.lint.Rule = {
  create(context) {
    if (!isNoGeoLogsScope(context.filename)) return {};
    return {
      CallExpression(node) {
        const found: Node[] = [];
        if (isLogCall(node.callee)) {
          for (const arg of node.arguments) findGeo(arg, found);
        } else if (isSpanAttributeCall(node.callee)) {
          // `span.setAttribute("geo.lat", 1)`: the key is a string.
          const [first, ...rest] = node.arguments;
          const key = first === undefined ? undefined : nameOf(first);
          if (key !== undefined && isGeoName(key)) found.push(first);
          for (const arg of rest) findGeo(arg, found);
        }
        for (const hit of found) {
          context.report({
            node: hit,
            message: "Coordinates must not be logged.",
            hint:
              'Log the opaque game or user id instead. `GeoPoint` serialises to "[geo]" (05 §9.3).',
          });
        }
      },
    };
  },
};

export default rule;
