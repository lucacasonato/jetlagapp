// Kotlin emitter: kotlinx.serialization types for the bridge model (05 §1.7).
import { pascal } from "./model.ts";
import type { BridgeModel, Decl, Field, Type } from "./model.ts";

export const KOTLIN_PACKAGE = "dev.lcas.jetlagapp.bridge";

const KEYWORDS = new Set([
  "as",
  "break",
  "class",
  "continue",
  "do",
  "else",
  "false",
  "for",
  "fun",
  "if",
  "in",
  "interface",
  "is",
  "null",
  "object",
  "package",
  "return",
  "super",
  "this",
  "throw",
  "true",
  "try",
  "typealias",
  "typeof",
  "val",
  "var",
  "when",
  "while",
]);

const ident = (name: string): string =>
  KEYWORDS.has(name) ? `\`${name}\`` : name;

const str = (value: string): string =>
  `"${value.replace(/[\\"$]/g, (c) => `\\${c}`)}"`;

function doc(text: string | undefined, indent = ""): string {
  if (!text) return "";
  const lines = text.replaceAll("*/", "*&#47;").split("\n");
  return `${indent}/**\n${
    lines.map((l) => `${indent} * ${l}`.trimEnd()).join("\n")
  }\n${indent} */\n`;
}

function typeName(type: Type): string {
  switch (type.kind) {
    case "string":
      return "String";
    case "integer":
      return "Long";
    case "number":
      return "Double";
    case "boolean":
      return "Boolean";
    case "json":
      return "JsonElement";
    case "ref":
      return type.name;
    case "array":
      return `List<${typeName(type.item)}>`;
    case "map":
      return `Map<String, ${typeName(type.value)}>`;
    case "nullable":
      return `${typeName(type.inner)}?`;
  }
}

function entryName(value: string): string {
  const name = pascal(value);
  if (name === "") throw new Error(`cannot name enum value ${str(value)}`);
  return /^[0-9]/.test(name) ? `V${name}` : name;
}

function param(f: Field): string {
  const nullable = f.type.kind === "nullable";
  const type = typeName(f.type);
  const text = !f.required && !nullable
    ? `${type}? = null`
    : !f.required
    ? `${type} = null`
    : type;
  return `${doc(f.doc, "    ")}    val ${ident(f.name)}: ${text}`;
}

function struct(decl: Extract<Decl, { kind: "struct" }>): string {
  if (decl.fields.length === 0) {
    return `${doc(decl.doc)}@Serializable\ndata object ${decl.name}`;
  }
  return `${doc(decl.doc)}@Serializable\ndata class ${decl.name}(\n${
    decl.fields.map(param).join(",\n")
  },\n)`;
}

function enumDecl(decl: Extract<Decl, { kind: "enum" }>): string {
  const names = new Set<string>();
  const entries = decl.values.map((value) => {
    const name = entryName(value);
    if (names.has(name)) {
      throw new Error(`${decl.name}: duplicate entry ${name}`);
    }
    names.add(name);
    return `    @SerialName(${str(value)}) ${name},`;
  });
  return `${doc(decl.doc)}@Serializable\nenum class ${decl.name} {\n${
    entries.join("\n")
  }\n}`;
}

function taggedUnion(
  decl: Extract<Decl, { kind: "taggedUnion" }>,
  decls: ReadonlyMap<string, Decl>,
): string {
  const serializer = `${decl.name}Serializer`;
  const cases = decl.variants.map((v) =>
    `    data class ${pascal(v.name)}(val value: ${v.struct}) : ${decl.name}`
  );
  const encode = decl.variants.map((v) => {
    const own = decls.get(v.struct) as Extract<Decl, { kind: "struct" }>;
    const tag = v.tagValues.length === 1 ? str(v.tagValues[0]!) : "null";
    if (
      v.tagValues.length > 1 && !own.fields.some((f) => f.name === decl.tag)
    ) {
      throw new Error(`${decl.name}.${v.name}: tag property missing`);
    }
    return `                is ${decl.name}.${
      pascal(v.name)
    } -> encodeVariant(json, ${
      str(decl.tag)
    }, ${tag}, ${v.struct}.serializer(), value.value)`;
  });
  const decode = decl.variants.map((v) => {
    const cond = v.tagValues.map(str).join(", ");
    const strip = v.tagValues.length === 1 ? "true" : "false";
    return `            ${cond} -> ${decl.name}.${
      pascal(v.name)
    }(\n                decodeVariant(input.json, ${v.struct}.serializer(), obj, ${
      str(decl.tag)
    }, ${strip}),\n            )`;
  });
  return `${doc(decl.doc)}@Serializable(with = ${serializer}::class)
sealed interface ${decl.name} {
${cases.join("\n")}
}

object ${serializer} : KSerializer<${decl.name}> {
    override val descriptor: SerialDescriptor = JsonElement.serializer().descriptor

    override fun serialize(encoder: Encoder, value: ${decl.name}) {
        val output = encoder as? JsonEncoder ?: throw SerializationException("JSON only")
        val json = output.json
        output.encodeJsonElement(
            when (value) {
${encode.join("\n")}
            },
        )
    }

    override fun deserialize(decoder: Decoder): ${decl.name} {
        val input = decoder as? JsonDecoder ?: throw SerializationException("JSON only")
        val obj = input.decodeJsonElement().jsonObject
        return when (val tag = obj[${
    str(decl.tag)
  }]?.jsonPrimitive?.contentOrNull) {
${decode.join("\n")}
            else -> throw SerializationException("unknown ${decl.name} $tag")
        }
    }
}`;
}

const HELPERS = `private fun <T> encodeVariant(
    json: Json,
    tagKey: String,
    tag: String?,
    serializer: KSerializer<T>,
    value: T,
): JsonObject {
    val body = json.encodeToJsonElement(serializer, value).jsonObject
    return if (tag == null) body else JsonObject(mapOf(tagKey to JsonPrimitive(tag)) + body)
}

private fun <T> decodeVariant(
    json: Json,
    serializer: KSerializer<T>,
    obj: JsonObject,
    tagKey: String,
    dropTag: Boolean,
): T = json.decodeFromJsonElement(serializer, if (dropTag) JsonObject(obj - tagKey) else obj)`;

export function emitKotlin(model: BridgeModel): string {
  const decls = new Map(model.decls.map((d) => [d.name, d]));
  const sorted = [...model.decls].sort((a, b) => a.name.localeCompare(b.name));
  const blocks = sorted.map((decl) => {
    switch (decl.kind) {
      case "alias":
        return `${doc(decl.doc)}typealias ${decl.name} = ${
          typeName(decl.target)
        }`;
      case "enum":
        return enumDecl(decl);
      case "struct":
        return struct(decl);
      case "scalarUnion":
        return `${doc(decl.doc)}typealias ${decl.name} = JsonPrimitive`;
      case "taggedUnion":
        return taggedUnion(decl, decls);
    }
  });

  const methods = model.methods.map((m) =>
    `        ${str(m.name)} to BridgeMethodInfo(${
      m.capability === null ? "null" : str(m.capability)
    }, ${m.fireAndForget}),`
  );
  const events = model.events.map((e) =>
    `        ${str(e.name)} to ${str(e.capability)},`
  );
  const capabilities = model.capabilities.map((c) => `        ${str(c)},`);

  const protocol = `data class BridgeMethodInfo(
    /** Capability id that hello() has to report, or null. */
    val capability: String?,
    val fireAndForget: Boolean,
)

/** What the TypeScript bridge defines: its version, methods, events and capabilities. */
object BridgeProtocol {
    val VERSION = BridgeVersion(major = ${model.version.major}, minor = ${model.version.minor})

    /** Every capability id this bridge version defines. */
    val ALL_CAPABILITIES: List<String> = listOf(
${capabilities.join("\n")}
    )

    val METHODS: Map<String, BridgeMethodInfo> = mapOf(
${methods.join("\n")}
    )

    /** Event name to capability id. */
    val EVENTS: Map<String, String> = mapOf(
${events.join("\n")}
    )
}`;

  return `// Generated by \`deno task bridge:native\` from packages/bridge/schema/bridge.schema.json.
// Do not edit.

package ${KOTLIN_PACKAGE}

import kotlinx.serialization.KSerializer
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonDecoder
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonEncoder
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

${blocks.join("\n\n")}

${HELPERS}

${protocol}
`;
}
