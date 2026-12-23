// Reads the bridge JSON Schema (packages/bridge/schema/bridge.schema.json)
// into a small language-neutral model that the Swift and Kotlin emitters share.
//
// Only the constructs the schema export produces are supported. Anything else
// throws, so a new kind of schema fails loudly here instead of generating
// types that silently differ from the TypeScript side. Validation keywords
// (pattern, minimum, ...) are ignored: the TypeScript side validates, native
// code just decodes.

export type Json = Record<string, unknown>;

export type Type =
  | { readonly kind: "string" }
  | { readonly kind: "integer" }
  | { readonly kind: "number" }
  | { readonly kind: "boolean" }
  /** Any JSON value. */
  | { readonly kind: "json" }
  | { readonly kind: "ref"; readonly name: string }
  | { readonly kind: "array"; readonly item: Type }
  /** Object with string keys. */
  | { readonly kind: "map"; readonly value: Type }
  | { readonly kind: "nullable"; readonly inner: Type };

export interface Field {
  readonly name: string;
  readonly type: Type;
  /** The key has to be present (it may still be null). */
  readonly required: boolean;
  readonly doc: string | undefined;
}

export type ScalarMember = "string" | "number" | "boolean" | "null";

export interface Variant {
  /** Case name, from the tag values: `["apns", "fcm"]` gives `apnsFcm`. */
  readonly name: string;
  readonly tagValues: readonly string[];
  /** The struct holding the variant's fields. */
  readonly struct: string;
}

export type Decl =
  | {
    readonly kind: "alias";
    readonly name: string;
    readonly target: Type;
    readonly doc: string | undefined;
  }
  | {
    readonly kind: "enum";
    readonly name: string;
    readonly values: readonly string[];
    readonly doc: string | undefined;
  }
  | {
    readonly kind: "struct";
    readonly name: string;
    readonly fields: readonly Field[];
    readonly doc: string | undefined;
  }
  /** A scalar that may be one of several JSON primitives. */
  | {
    readonly kind: "scalarUnion";
    readonly name: string;
    readonly members: readonly ScalarMember[];
    readonly doc: string | undefined;
  }
  /** Objects told apart by one string property. */
  | {
    readonly kind: "taggedUnion";
    readonly name: string;
    readonly tag: string;
    readonly variants: readonly Variant[];
    readonly doc: string | undefined;
  };

export interface MethodInfo {
  readonly name: string;
  readonly capability: string | null;
  readonly fireAndForget: boolean;
}

export interface EventInfo {
  readonly name: string;
  readonly capability: string;
}

export interface BridgeModel {
  readonly version: { readonly major: number; readonly minor: number };
  readonly decls: readonly Decl[];
  readonly methods: readonly MethodInfo[];
  readonly events: readonly EventInfo[];
  /** Every capability id, sorted. */
  readonly capabilities: readonly string[];
}

const DEFS = "#/$defs/";

export class SchemaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SchemaError";
  }
}

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isEnum = (schema: Json): boolean => Array.isArray(schema["enum"]);

const isEmptyObject = (schema: Json): boolean =>
  schema["type"] === "object" && schema["additionalProperties"] === false;

const describe = (schema: Json): string | undefined =>
  typeof schema["description"] === "string" ? schema["description"] : undefined;

export const pascal = (text: string): string =>
  text.split(/[^A-Za-z0-9]+/).filter(Boolean)
    .map((word) => word[0]!.toUpperCase() + word.slice(1)).join("");

export const camel = (text: string): string => {
  const value = pascal(text);
  return value[0]!.toLowerCase() + value.slice(1);
};

function enumValues(schema: Json, where: string): string[] {
  const values = schema["enum"];
  if (!Array.isArray(values) || values.some((v) => typeof v !== "string")) {
    throw new SchemaError(`${where}: only string enums are supported`);
  }
  return values as string[];
}

/** `type: [..]` lists of JSON primitives. `integer` counts as number. */
function scalarMembers(schema: Json): ScalarMember[] | null {
  const type = schema["type"];
  if (!Array.isArray(type)) return null;
  const allowed = ["string", "number", "integer", "boolean", "null"];
  if (!type.every((t) => allowed.includes(t))) {
    throw new SchemaError(`unsupported type list ${JSON.stringify(type)}`);
  }
  const members = new Set<ScalarMember>(
    type.map((t) => t === "integer" ? "number" : t as ScalarMember),
  );
  return [...members];
}

function primitive(type: unknown): Type | null {
  switch (type) {
    case "string":
      return { kind: "string" };
    case "integer":
      return { kind: "integer" };
    case "number":
      return { kind: "number" };
    case "boolean":
      return { kind: "boolean" };
    default:
      return null;
  }
}

class Builder {
  readonly decls = new Map<string, Decl>();

  add(decl: Decl): void {
    if (this.decls.has(decl.name)) {
      throw new SchemaError(`type name ${decl.name} is used twice`);
    }
    this.decls.set(decl.name, decl);
  }

  /** A def from `$defs`, or a type that needs a name. */
  named(name: string, schema: Json): void {
    this.add(this.namedDecl(name, schema, describe(schema)));
  }

  private namedDecl(
    name: string,
    schema: Json,
    doc: string | undefined,
  ): Decl {
    if (Array.isArray(schema["oneOf"])) {
      return this.taggedUnion(name, schema["oneOf"], doc);
    }
    if (isEnum(schema)) {
      return { kind: "enum", name, values: enumValues(schema, name), doc };
    }
    if (isObject(schema["properties"]) || isEmptyObject(schema)) {
      return { kind: "struct", name, fields: this.fields(name, schema), doc };
    }
    const members = scalarMembers(schema);
    if (members && members.filter((m) => m !== "null").length > 1) {
      return { kind: "scalarUnion", name, members, doc };
    }
    return { kind: "alias", name, target: this.type(schema, name), doc };
  }

  private fields(owner: string, schema: Json): Field[] {
    const properties = isObject(schema["properties"])
      ? schema["properties"]
      : {};
    const required = new Set(
      Array.isArray(schema["required"]) ? schema["required"] as string[] : [],
    );
    return Object.entries(properties).map(([name, value]) => {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
        throw new SchemaError(`${owner}.${name} is not a valid identifier`);
      }
      if (!isObject(value)) throw new SchemaError(`${owner}.${name}`);
      return {
        name,
        type: this.type(value, owner + pascal(name)),
        required: required.has(name),
        doc: describe(value),
      };
    });
  }

  private taggedUnion(
    name: string,
    variants: unknown[],
    doc: string | undefined,
  ): Decl {
    const objects = variants.map((v) => {
      if (!isObject(v) || !isObject(v["properties"])) {
        throw new SchemaError(`${name}: oneOf members must be objects`);
      }
      return v;
    });
    const props = (o: Json): Json => o["properties"] as Json;
    const tag = Object.keys(props(objects[0]!)).find((key) =>
      objects.every((o) => {
        const prop = props(o)[key];
        return isObject(prop) &&
          (typeof prop["const"] === "string" || isEnum(prop));
      })
    );
    if (!tag) throw new SchemaError(`${name}: no discriminator property`);

    const seen = new Set<string>();
    const result = objects.map((o): Variant => {
      const prop = props(o)[tag] as Json;
      const tagValues = typeof prop["const"] === "string"
        ? [prop["const"]]
        : enumValues(prop, `${name}.${tag}`);
      for (const value of tagValues) {
        if (seen.has(value)) {
          throw new SchemaError(`${name}: ${value} is used by two variants`);
        }
        seen.add(value);
      }
      const variantName = camel(tagValues.join(" "));
      const struct = name + pascal(variantName);
      // A single value is implied by the case, so the struct drops the
      // property. Several values (a provider enum) stay as a field.
      let schema = o;
      if (tagValues.length === 1) {
        const { [tag]: _dropped, ...rest } = props(o);
        const required = Array.isArray(o["required"])
          ? (o["required"] as string[]).filter((r) => r !== tag)
          : [];
        schema = { ...o, properties: rest, required };
      }
      this.add({
        kind: "struct",
        name: struct,
        fields: this.fields(struct, schema),
        doc: undefined,
      });
      return { name: variantName, tagValues, struct };
    });
    return { kind: "taggedUnion", name, tag, variants: result, doc };
  }

  /** The type of a value. Inline objects and enums become named decls. */
  type(schema: Json, hint: string): Type {
    const ref = schema["$ref"];
    if (typeof ref === "string") {
      if (!ref.startsWith(DEFS)) throw new SchemaError(`bad $ref ${ref}`);
      return { kind: "ref", name: ref.slice(DEFS.length) };
    }

    const anyOf = schema["anyOf"];
    if (Array.isArray(anyOf)) {
      const rest = anyOf.filter((s) => !(isObject(s) && s["type"] === "null"));
      if (rest.length === 1 && rest.length < anyOf.length) {
        return { kind: "nullable", inner: this.type(rest[0] as Json, hint) };
      }
      throw new SchemaError(`${hint}: unsupported anyOf`);
    }

    if (Array.isArray(schema["oneOf"]) || isEnum(schema)) {
      this.named(hint, schema);
      return { kind: "ref", name: hint };
    }
    if (typeof schema["const"] === "string") {
      this.add({
        kind: "enum",
        name: hint,
        values: [schema["const"]],
        doc: undefined,
      });
      return { kind: "ref", name: hint };
    }

    const members = scalarMembers(schema);
    if (members) {
      const nonNull = members.filter((m) => m !== "null");
      if (nonNull.length > 1) {
        this.named(hint, schema);
        return { kind: "ref", name: hint };
      }
      const inner = primitive(
        nonNull[0] === "number" &&
          (schema["type"] as string[]).includes("integer")
          ? "integer"
          : nonNull[0],
      );
      if (!inner) throw new SchemaError(`${hint}: unsupported type list`);
      return members.includes("null") ? { kind: "nullable", inner } : inner;
    }

    const plain = primitive(schema["type"]);
    if (plain) return plain;

    if (schema["type"] === "array") {
      if (!isObject(schema["items"])) {
        throw new SchemaError(`${hint}: array without items`);
      }
      return { kind: "array", item: this.type(schema["items"], hint + "Item") };
    }
    if (schema["type"] === "object") {
      if (isObject(schema["properties"]) || isEmptyObject(schema)) {
        this.named(hint, schema);
        return { kind: "ref", name: hint };
      }
      const extra = schema["additionalProperties"];
      if (isObject(extra)) {
        // `{}` means any value.
        return Object.keys(extra).length === 0
          ? { kind: "map", value: { kind: "json" } }
          : { kind: "map", value: this.type(extra, hint + "Value") };
      }
    }
    if (Object.keys(schema).every((k) => k === "description")) {
      return { kind: "json" };
    }
    throw new SchemaError(
      `${hint}: unsupported schema ${JSON.stringify(schema)}`,
    );
  }
}

export function buildModel(schema: Json): BridgeModel {
  const defs = schema["$defs"];
  if (!isObject(defs)) throw new SchemaError("missing $defs");
  const version = schema["x-bridgeVersion"] as
    | { major: number; minor: number }
    | undefined;
  if (!version) throw new SchemaError("missing x-bridgeVersion");

  const builder = new Builder();
  for (const [name, value] of Object.entries(defs)) {
    if (!isObject(value)) throw new SchemaError(name);
    builder.named(name, value);
  }

  const methods = Object.entries(schema["x-methods"] as Record<string, Json>)
    .map(([name, m]): MethodInfo => ({
      name,
      capability: m["capability"] as string | null,
      fireAndForget: m["fireAndForget"] === true,
    }));
  const events = Object.entries(schema["x-events"] as Record<string, Json>)
    .map(([name, e]): EventInfo => ({
      name,
      capability: e["capability"] as string,
    }));
  const capabilities = [
    ...new Set([
      ...methods.map((m) => m.capability),
      ...events.map((e) => e.capability),
    ].filter((c): c is string => c !== null)),
  ].sort();

  const model: BridgeModel = {
    version,
    decls: [...builder.decls.values()],
    methods,
    events,
    capabilities,
  };
  checkRefs(model);
  return model;
}

function checkRefs(model: BridgeModel): void {
  const names = new Set(model.decls.map((d) => d.name));
  const visit = (type: Type, where: string): void => {
    switch (type.kind) {
      case "ref":
        if (!names.has(type.name)) {
          throw new SchemaError(`${where}: unknown type ${type.name}`);
        }
        return;
      case "array":
        return visit(type.item, where);
      case "map":
        return visit(type.value, where);
      case "nullable":
        return visit(type.inner, where);
    }
  };
  for (const decl of model.decls) {
    if (decl.kind === "alias") visit(decl.target, decl.name);
    if (decl.kind === "struct") {
      for (const f of decl.fields) visit(f.type, `${decl.name}.${f.name}`);
    }
  }
}
