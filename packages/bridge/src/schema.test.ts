import { expect, test } from "vitest";
import checkedIn from "../schema/bridge.schema.json" with { type: "json" };
import { ALL_CAPABILITIES } from "./capabilities.ts";
import { BRIDGE_EVENTS, BRIDGE_METHODS } from "./protocol.ts";
import { buildBridgeJsonSchema, renderBridgeJsonSchema } from "./schema.ts";
import { BRIDGE_VERSION } from "./version.ts";

type Json = Record<string, unknown>;

test("schema/bridge.schema.json is up to date (run `pnpm --filter @jetlag/bridge schema`)", () => {
  expect(JSON.parse(renderBridgeJsonSchema())).toEqual(checkedIn);
});

test("the schema carries the bridge version", () => {
  expect(buildBridgeJsonSchema()["x-bridgeVersion"]).toEqual(BRIDGE_VERSION);
});

function collectRefs(node: unknown, into: Set<string>) {
  if (Array.isArray(node)) node.forEach((n) => collectRefs(n, into));
  else if (node && typeof node === "object") {
    for (const [k, v] of Object.entries(node)) {
      if (k === "$ref" && typeof v === "string") into.add(v);
      else collectRefs(v, into);
    }
  }
}

test("every $ref resolves to a definition", () => {
  const schema = buildBridgeJsonSchema() as Json;
  const defs = schema["$defs"] as Json;
  const refs = new Set<string>();
  collectRefs(schema, refs);
  expect(refs.size).toBeGreaterThan(20);
  for (const ref of refs) {
    expect(ref.startsWith("#/$defs/")).toBe(true);
    expect(defs).toHaveProperty([ref.slice("#/$defs/".length)]);
  }
});

test("every method and event is described", () => {
  const schema = buildBridgeJsonSchema() as Json;
  expect(Object.keys(schema["x-methods"] as Json).sort()).toEqual(
    Object.keys(BRIDGE_METHODS).sort(),
  );
  expect(Object.keys(schema["x-events"] as Json).sort()).toEqual(
    Object.keys(BRIDGE_EVENTS).sort(),
  );
});

test("time values are strings in the schema, never numbers", () => {
  const defs = buildBridgeJsonSchema()["$defs"] as Record<string, Json>;
  expect(defs["InstantString"]).toMatchObject({ type: "string" });
  expect(defs["DurationString"]).toMatchObject({ type: "string" });
  const fix = defs["Fix"] as { properties: Record<string, Json> };
  expect(fix.properties["at"]).toEqual({ $ref: "#/$defs/InstantString" });
});

test("capability ids are unique, versioned and sorted into groups", () => {
  expect(new Set(ALL_CAPABILITIES).size).toBe(ALL_CAPABILITIES.length);
  for (const c of ALL_CAPABILITIES) {
    expect(c).toMatch(/^[a-zA-Z]+(\.[a-zA-Z]+)*\.v\d+$/);
  }
});
