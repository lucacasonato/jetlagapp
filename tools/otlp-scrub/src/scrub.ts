// Scrubs OTLP/JSON payloads before they leave the machine (PLAT-09).
//
// Deno's built-in spans for `Deno.serve` and `fetch` record `url.full`,
// `url.path` and `url.query`, and Deno takes no span processor to change that
// (setting the attribute again on the active span adds a second entry and the
// first one is still exported). Tokens, coordinates and signed URLs can sit in
// a URL, so the exporter points at the relay in `main.ts`, which cleans every
// attribute and forwards.
import { GEO_KEY, scrubText, scrubUrl } from "@jetlag/api/scrub";

/** Attributes that are dropped, whatever they hold. */
const DROPPED = /^(url\.(query|fragment|query_string)|http\.query)$/;
/** Attributes that hold a URL or a path that may carry a query. */
const URLISH =
  /^(url\.full|url\.path|url\.original|http\.url|http\.target|http\.route)$/;

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Obj = { [key: string]: Json };

const isObj = (value: Json | undefined): value is Obj =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** An OTLP `AnyValue`, scrubbed. `asUrl` treats strings as URLs. */
function scrubAnyValue(value: Json, asUrl: boolean): Json {
  if (!isObj(value)) return value;
  const out: Obj = {};
  for (const [kind, inner] of Object.entries(value)) {
    if (kind === "stringValue" && typeof inner === "string") {
      out[kind] = asUrl ? scrubUrl(inner) : scrubText(inner);
    } else if (
      kind === "arrayValue" && isObj(inner) && Array.isArray(inner["values"])
    ) {
      out[kind] = {
        ...inner,
        values: inner["values"].map((v) => scrubAnyValue(v, asUrl)),
      };
    } else if (
      kind === "kvlistValue" && isObj(inner) && Array.isArray(inner["values"])
    ) {
      out[kind] = { ...inner, values: scrubAttributes(inner["values"]) };
    } else {
      out[kind] = inner as Json;
    }
  }
  return out;
}

/** `[{key, value}]` with the sensitive ones dropped or cleaned. */
export function scrubAttributes(attributes: Json[]): Json[] {
  const out: Json[] = [];
  for (const attribute of attributes) {
    if (!isObj(attribute) || typeof attribute["key"] !== "string") {
      out.push(attribute);
      continue;
    }
    const key = attribute["key"];
    if (DROPPED.test(key) || GEO_KEY.test(key)) continue;
    out.push({
      ...attribute,
      value: scrubAnyValue(attribute["value"] ?? null, URLISH.test(key)),
    });
  }
  return out;
}

function scrubNode(node: Json): Json {
  if (Array.isArray(node)) return node.map(scrubNode);
  if (!isObj(node)) return node;
  const out: Obj = {};
  for (const [key, value] of Object.entries(node)) {
    if (key === "resource") {
      // Set by us and by Railway, never derived from a request.
      out[key] = value;
    } else if (key === "attributes" && Array.isArray(value)) {
      out[key] = scrubAttributes(value);
    } else if (
      (key === "name" || key === "message") && typeof value === "string"
    ) {
      out[key] = scrubText(value);
    } else if (key === "body") {
      out[key] = scrubAnyValue(value, false);
    } else {
      out[key] = scrubNode(value);
    }
  }
  return out;
}

/** Cleans a parsed OTLP request body (traces, metrics or logs). */
export function scrubOtlp(payload: Json): Json {
  return scrubNode(payload);
}

export type { Json };
