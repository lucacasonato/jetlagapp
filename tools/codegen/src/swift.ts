// Swift emitter: Codable types for the bridge model (05 §1.7).
import { camel } from "./model.ts";
import type { BridgeModel, Decl, Field, ScalarMember, Type } from "./model.ts";

const KEYWORDS = new Set([
  "Any",
  "Self",
  "as",
  "associatedtype",
  "break",
  "case",
  "catch",
  "class",
  "continue",
  "default",
  "defer",
  "deinit",
  "do",
  "else",
  "enum",
  "extension",
  "fallthrough",
  "false",
  "fileprivate",
  "for",
  "func",
  "guard",
  "if",
  "import",
  "in",
  "init",
  "inout",
  "internal",
  "is",
  "let",
  "nil",
  "open",
  "operator",
  "private",
  "precedencegroup",
  "protocol",
  "public",
  "repeat",
  "rethrows",
  "return",
  "self",
  "static",
  "struct",
  "subscript",
  "super",
  "switch",
  "throw",
  "throws",
  "true",
  "try",
  "typealias",
  "var",
  "where",
  "while",
]);

const ident = (name: string): string =>
  KEYWORDS.has(name) ? `\`${name}\`` : name;

const str = (value: string): string => JSON.stringify(value);

function doc(text: string | undefined, indent = ""): string {
  if (!text) return "";
  return text.split("\n").map((line) => `${indent}/// ${line}`.trimEnd())
    .join("\n") + "\n";
}

function typeName(type: Type): string {
  switch (type.kind) {
    case "string":
      return "String";
    case "integer":
      return "Int";
    case "number":
      return "Double";
    case "boolean":
      return "Bool";
    case "json":
      return "JSONValue";
    case "ref":
      return type.name;
    case "array":
      return `[${typeName(type.item)}]`;
    case "map":
      return `[String: ${typeName(type.value)}]`;
    case "nullable":
      return `${typeName(type.inner)}?`;
  }
}

/** Swift case name for a string value. */
function caseName(value: string): string {
  const name = camel(value);
  if (name === "") throw new Error(`cannot name enum value ${str(value)}`);
  return ident(/^[0-9]/.test(name) ? `v${name}` : name);
}

const isNullable = (field: Field): boolean => field.type.kind === "nullable";

function fieldType(field: Field): string {
  const type = typeName(field.type);
  // Optional keys and nullable values are both optionals in Swift.
  return field.required || isNullable(field) ? type : `${type}?`;
}

function struct(decl: Extract<Decl, { kind: "struct" }>): string {
  const lines: string[] = [];
  lines.push(
    `${
      doc(decl.doc)
    }public struct ${decl.name}: Codable, Sendable, Equatable {`,
  );
  for (const f of decl.fields) {
    lines.push(
      `${doc(f.doc, "    ")}    public var ${ident(f.name)}: ${fieldType(f)}`,
    );
  }
  const params = decl.fields.map((f) => {
    const type = fieldType(f);
    return `${ident(f.name)}: ${type}${
      type.endsWith("?") && !f.required ? " = nil" : ""
    }`;
  });
  lines.push("");
  lines.push(`    public init(${params.join(", ")}) {`);
  for (const f of decl.fields) {
    lines.push(`        self.${ident(f.name)} = ${ident(f.name)}`);
  }
  lines.push("    }");

  // A required key with a null value has to be written as null. The
  // synthesized encoder would leave the key out.
  if (decl.fields.some((f) => f.required && isNullable(f))) {
    lines.push("");
    lines.push("    private enum CodingKeys: String, CodingKey {");
    for (const f of decl.fields) {
      lines.push(`        case ${ident(f.name)} = ${str(f.name)}`);
    }
    lines.push("    }");
    lines.push("");
    lines.push("    public func encode(to encoder: Encoder) throws {");
    lines.push(
      "        var container = encoder.container(keyedBy: CodingKeys.self)",
    );
    for (const f of decl.fields) {
      const call = f.required ? "encode" : "encodeIfPresent";
      lines.push(
        `        try container.${call}(${ident(f.name)}, forKey: .${
          ident(f.name)
        })`,
      );
    }
    lines.push("    }");
  }
  lines.push("}");
  return lines.join("\n");
}

function enumDecl(decl: Extract<Decl, { kind: "enum" }>): string {
  const names = new Set<string>();
  const cases = decl.values.map((value) => {
    const name = caseName(value);
    if (names.has(name)) {
      throw new Error(`${decl.name}: duplicate case ${name}`);
    }
    names.add(name);
    return `    case ${name} = ${str(value)}`;
  });
  return `${
    doc(decl.doc)
  }public enum ${decl.name}: String, Codable, Sendable, Equatable, CaseIterable {\n${
    cases.join("\n")
  }\n}`;
}

const SCALAR_CASES: Record<ScalarMember, { name: string; type?: string }> = {
  string: { name: "string", type: "String" },
  number: { name: "number", type: "Double" },
  boolean: { name: "bool", type: "Bool" },
  null: { name: "null" },
};

function scalarUnion(decl: Extract<Decl, { kind: "scalarUnion" }>): string {
  // Booleans first: JSONDecoder does not read `true` as a number or a string,
  // but the order keeps that independent of the decoder.
  const order: ScalarMember[] = ["null", "boolean", "number", "string"];
  const members = order.filter((m) => decl.members.includes(m));
  const lines: string[] = [];
  lines.push(
    `${doc(decl.doc)}public enum ${decl.name}: Codable, Sendable, Equatable {`,
  );
  for (const m of members) {
    const c = SCALAR_CASES[m];
    lines.push(`    case ${c.name}${c.type ? `(${c.type})` : ""}`);
  }
  lines.push("");
  lines.push("    public init(from decoder: Decoder) throws {");
  lines.push("        let container = try decoder.singleValueContainer()");
  for (const m of members) {
    const c = SCALAR_CASES[m];
    if (c.type) {
      lines.push(
        `        if let value = try? container.decode(${c.type}.self) {`,
      );
      lines.push(`            self = .${c.name}(value)`);
    } else {
      lines.push("        if container.decodeNil() {");
      lines.push(`            self = .${c.name}`);
    }
    lines.push("            return");
    lines.push("        }");
  }
  lines.push("        throw DecodingError.typeMismatch(");
  lines.push(`            ${decl.name}.self,`);
  lines.push(
    `            DecodingError.Context(codingPath: decoder.codingPath, debugDescription: "unexpected JSON type")`,
  );
  lines.push("        )");
  lines.push("    }");
  lines.push("");
  lines.push("    public func encode(to encoder: Encoder) throws {");
  lines.push("        var container = encoder.singleValueContainer()");
  lines.push("        switch self {");
  for (const m of members) {
    const c = SCALAR_CASES[m];
    if (c.type) {
      lines.push(
        `        case .${c.name}(let value): try container.encode(value)`,
      );
    } else lines.push(`        case .${c.name}: try container.encodeNil()`);
  }
  lines.push("        }");
  lines.push("    }");
  lines.push("}");
  return lines.join("\n");
}

function taggedUnion(
  decl: Extract<Decl, { kind: "taggedUnion" }>,
  decls: ReadonlyMap<string, Decl>,
): string {
  const lines: string[] = [];
  lines.push(
    `${doc(decl.doc)}public enum ${decl.name}: Codable, Sendable, Equatable {`,
  );
  for (const v of decl.variants) {
    lines.push(`    case ${ident(v.name)}(${v.struct})`);
  }
  lines.push("");
  lines.push(
    `    private enum TagKey: String, CodingKey { case tag = ${
      str(decl.tag)
    } }`,
  );
  lines.push("");
  lines.push("    public init(from decoder: Decoder) throws {");
  lines.push(
    "        let container = try decoder.container(keyedBy: TagKey.self)",
  );
  lines.push(
    "        let tag = try container.decode(String.self, forKey: .tag)",
  );
  lines.push("        switch tag {");
  for (const v of decl.variants) {
    const values = v.tagValues.map(str).join(", ");
    lines.push(`        case ${values}:`);
    lines.push(
      `            self = .${ident(v.name)}(try ${v.struct}(from: decoder))`,
    );
  }
  lines.push("        default:");
  lines.push("            throw DecodingError.dataCorruptedError(");
  lines.push("                forKey: .tag, in: container,");
  lines.push(
    `                debugDescription: "unknown ${decl.name} \\(tag)"`,
  );
  lines.push("            )");
  lines.push("        }");
  lines.push("    }");
  lines.push("");
  lines.push("    public func encode(to encoder: Encoder) throws {");
  lines.push("        switch self {");
  for (const v of decl.variants) {
    lines.push(`        case .${ident(v.name)}(let value):`);
    const own = decls.get(v.struct) as Extract<Decl, { kind: "struct" }>;
    if (v.tagValues.length === 1) {
      lines.push(
        "            var container = encoder.container(keyedBy: TagKey.self)",
      );
      lines.push(
        `            try container.encode(${
          str(v.tagValues[0]!)
        }, forKey: .tag)`,
      );
    } else if (!own.fields.some((f) => f.name === decl.tag)) {
      throw new Error(`${decl.name}.${v.name}: tag property missing`);
    }
    lines.push("            try value.encode(to: encoder)");
  }
  lines.push("        }");
  lines.push("    }");
  lines.push("}");
  return lines.join("\n");
}

const JSON_VALUE = `/// Any JSON value.
public enum JSONValue: Codable, Sendable, Equatable {
    case null
    case bool(Bool)
    case number(Double)
    case string(String)
    case array([JSONValue])
    case object([String: JSONValue])

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if container.decodeNil() {
            self = .null
        } else if let value = try? container.decode(Bool.self) {
            self = .bool(value)
        } else if let value = try? container.decode(Double.self) {
            self = .number(value)
        } else if let value = try? container.decode(String.self) {
            self = .string(value)
        } else if let value = try? container.decode([JSONValue].self) {
            self = .array(value)
        } else {
            self = .object(try container.decode([String: JSONValue].self))
        }
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        switch self {
        case .null: try container.encodeNil()
        case .bool(let value): try container.encode(value)
        case .number(let value): try container.encode(value)
        case .string(let value): try container.encode(value)
        case .array(let value): try container.encode(value)
        case .object(let value): try container.encode(value)
        }
    }
}`;

export function emitSwift(model: BridgeModel): string {
  const decls = new Map(model.decls.map((d) => [d.name, d]));
  const sorted = [...model.decls].sort((a, b) => a.name.localeCompare(b.name));
  const blocks = sorted.map((decl) => {
    switch (decl.kind) {
      case "alias":
        return `${doc(decl.doc)}public typealias ${decl.name} = ${
          typeName(decl.target)
        }`;
      case "enum":
        return enumDecl(decl);
      case "struct":
        return struct(decl);
      case "scalarUnion":
        return scalarUnion(decl);
      case "taggedUnion":
        return taggedUnion(decl, decls);
    }
  });

  const methods = model.methods.map((m) =>
    `        ${str(m.name)}: BridgeMethodInfo(capability: ${
      m.capability === null ? "nil" : str(m.capability)
    }, fireAndForget: ${m.fireAndForget}),`
  );
  const events = model.events.map((e) =>
    `        ${str(e.name)}: ${str(e.capability)},`
  );
  const capabilities = model.capabilities.map((c) => `        ${str(c)},`);

  const protocol = `public struct BridgeMethodInfo: Sendable, Equatable {
    /// Capability id that hello() has to report, or nil.
    public let capability: String?
    public let fireAndForget: Bool
}

/// What the TypeScript bridge defines: its version, methods, events and capabilities.
public enum BridgeProtocol {
    public static let version = BridgeVersion(major: ${model.version.major}, minor: ${model.version.minor})

    /// Every capability id this bridge version defines.
    public static let allCapabilities: [String] = [
${capabilities.join("\n")}
    ]

    public static let methods: [String: BridgeMethodInfo] = [
${methods.join("\n")}
    ]

    /// Event name to capability id.
    public static let events: [String: String] = [
${events.join("\n")}
    ]
}`;

  return `// Generated by \`deno task bridge:native\` from packages/bridge/schema/bridge.schema.json.
// Do not edit.

import Foundation

${JSON_VALUE}

${blocks.join("\n\n")}

${protocol}
`;
}
