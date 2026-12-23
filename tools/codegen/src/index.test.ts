import {
  assert,
  assertEquals,
  assertStringIncludes,
  assertThrows,
} from "@std/assert";
import { generateBridgeTypes, SchemaError } from "./index.ts";

const SCHEMA = "packages/bridge/schema/bridge.schema.json";

function schema(defs: Record<string, unknown>): string {
  return JSON.stringify({
    "x-bridgeVersion": { major: 2, minor: 7 },
    $defs: defs,
    "x-methods": {
      hello: { capability: null, fireAndForget: false },
      "nav.select": { capability: "nav.v1", fireAndForget: true },
    },
    "x-events": { "nav.tabSelect": { capability: "nav.v1" } },
  });
}

Deno.test("the committed schema generates both files, the same way twice", async () => {
  const text = await Deno.readTextFile(SCHEMA);
  const a = generateBridgeTypes(text);
  const b = generateBridgeTypes(text);
  assertEquals(a, b);
  assertStringIncludes(a.swift, "public struct BridgeHello: Codable");
  assertStringIncludes(a.kotlin, "data class BridgeHello(");
  assertStringIncludes(a.swift, "BridgeVersion(major: 1, minor: 0)");
  assertStringIncludes(a.kotlin, "BridgeVersion(major = 1, minor = 0)");
});

Deno.test("every named def of the committed schema has a Swift and a Kotlin type", async () => {
  const text = await Deno.readTextFile(SCHEMA);
  const files = generateBridgeTypes(text);
  const defs = Object.keys(JSON.parse(text).$defs as object);
  assert(defs.length > 50);
  for (const name of defs) {
    assert(
      new RegExp(`(struct|enum|typealias) ${name}\\b`).test(files.swift),
      `Swift ${name}`,
    );
    assert(
      new RegExp(`(class|object|interface|typealias|enum class) ${name}\\b`)
        .test(files.kotlin),
      `Kotlin ${name}`,
    );
  }
});

Deno.test("struct fields: optional keys, nullable values, required nulls", () => {
  const { swift, kotlin } = generateBridgeTypes(schema({
    Thing: {
      type: "object",
      description: "A thing.",
      properties: {
        id: { type: "string" },
        note: { type: "string" },
        body: { type: ["string", "null"] },
        count: { type: "integer" },
      },
      required: ["id", "body"],
      additionalProperties: false,
    },
  }));
  assertStringIncludes(swift, "/// A thing.");
  assertStringIncludes(swift, "public var note: String?");
  assertStringIncludes(swift, "note: String? = nil");
  assertStringIncludes(swift, "public var body: String?");
  // A required nullable key is written as null, an optional one is left out.
  assertStringIncludes(swift, "try container.encode(body, forKey: .body)");
  assertStringIncludes(
    swift,
    "try container.encodeIfPresent(note, forKey: .note)",
  );
  assertStringIncludes(kotlin, "val id: String,");
  assertStringIncludes(kotlin, "val note: String? = null,");
  assertStringIncludes(kotlin, "val body: String?,");
  assertStringIncludes(kotlin, "val count: Long? = null,");
});

Deno.test("enums, scalar unions, maps and any-JSON", () => {
  const { swift, kotlin } = generateBridgeTypes(schema({
    Mode: { type: "string", enum: ["modal", "end-game", "default"] },
    Value: { type: ["string", "number", "null"] },
    Args: {
      type: "object",
      propertyNames: { type: "string" },
      additionalProperties: { type: ["string", "number", "boolean"] },
    },
    Raw: {
      type: "object",
      propertyNames: { type: "string" },
      additionalProperties: {},
    },
  }));
  assertStringIncludes(swift, 'case endGame = "end-game"');
  assertStringIncludes(swift, 'case `default` = "default"');
  assertStringIncludes(swift, "public enum Value: Codable");
  assertStringIncludes(swift, "public typealias Args = [String: ArgsValue]");
  assertStringIncludes(swift, "public typealias Raw = [String: JSONValue]");
  assertStringIncludes(kotlin, '@SerialName("end-game") EndGame,');
  assertStringIncludes(kotlin, "typealias Value = JsonPrimitive");
  assertStringIncludes(kotlin, "typealias Args = Map<String, ArgsValue>");
  assertStringIncludes(kotlin, "typealias Raw = Map<String, JsonElement>");
});

Deno.test("tagged unions drop a single tag and keep a multi-value one", () => {
  const { swift, kotlin } = generateBridgeTypes(schema({
    Status: {
      oneOf: [
        {
          type: "object",
          properties: {
            id: { type: "string" },
            state: { type: "string", const: "queued" },
          },
          required: ["id", "state"],
          additionalProperties: false,
        },
        {
          type: "object",
          properties: {
            state: { type: "string", enum: ["a", "b"] },
          },
          required: ["state"],
          additionalProperties: false,
        },
      ],
    },
  }));
  assertStringIncludes(swift, "case queued(StatusQueued)");
  assertStringIncludes(swift, "case aB(StatusAB)");
  assertStringIncludes(swift, 'case "a", "b":');
  assertStringIncludes(swift, "public var state: StatusABState");
  assert(!/struct StatusQueued[^}]*state/.test(swift));
  assertStringIncludes(
    kotlin,
    "data class Queued(val value: StatusQueued) : Status",
  );
  assertStringIncludes(kotlin, '"a", "b" ->');
});

Deno.test("the protocol tables carry the version, methods and events", () => {
  const { swift, kotlin } = generateBridgeTypes(schema({}));
  assertStringIncludes(swift, "BridgeVersion(major: 2, minor: 7)");
  assertStringIncludes(
    swift,
    '"nav.select": BridgeMethodInfo(capability: "nav.v1", fireAndForget: true),',
  );
  assertStringIncludes(swift, '"nav.tabSelect": "nav.v1",');
  assertStringIncludes(kotlin, '"hello" to BridgeMethodInfo(null, false),');
});

Deno.test("unsupported schemas fail loudly", () => {
  assertThrows(
    () => generateBridgeTypes(schema({ Bad: { allOf: [{ type: "string" }] } })),
    SchemaError,
  );
  assertThrows(
    () =>
      generateBridgeTypes(schema({
        Bad: {
          type: "object",
          properties: { "not-an-identifier": { type: "string" } },
        },
      })),
    SchemaError,
    "not a valid identifier",
  );
  assertThrows(
    () =>
      generateBridgeTypes(schema({
        Bad: { type: "array", items: { $ref: "#/$defs/Missing" } },
      })),
    SchemaError,
    "unknown type Missing",
  );
});
