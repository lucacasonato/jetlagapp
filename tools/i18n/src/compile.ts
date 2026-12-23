// MF2 catalog compiler (05 §15.3). Parses and validates each message with
// `messageformat` 4.x, then emits a TypeScript module with one typed function
// per message. The functions call the small runtime in `@jetlag/i18n`.
//
// Supported: text, placeholders, `.input`/`.local`, `.match` with any number
// of selectors, markup, the functions in the registry and literal or variable
// options. Not supported (compile errors): unknown functions and options,
// `u:` options, dotted variable names and functions without an operand.

import {
  MessageSyntaxError,
  type Model,
  parseMessage,
  validate,
} from "messageformat";
import { FUNCTIONS, type FunctionSpec, type OperandKind } from "@jetlag/i18n";

export interface Problem {
  readonly key: string;
  readonly message: string;
}

/** Thrown when any message fails to compile. */
export class CatalogError extends Error {
  readonly problems: readonly Problem[];
  constructor(problems: readonly Problem[]) {
    super(problems.map((p) => `${p.key}: ${p.message}`).join("\n"));
    this.name = "CatalogError";
    this.problems = problems;
  }
}

export interface CompileOptions {
  /** Where the generated module imports the runtime from. */
  readonly runtimeModule: string;
  /** Name of the source file, for the header comment. */
  readonly sourceName: string;
}

class MessageProblem extends Error {}

type UseKind = OperandKind | "param";

const RESERVED = new Set(
  ("break case catch class const continue debugger default delete do else enum " +
    "export extends false finally for function if import in instanceof new " +
    "null return super switch this throw true try typeof var void while with " +
    "yield let static implements interface package private protected public " +
    "await async arguments eval undefined NaN Infinity " +
    // Names the generated module imports or declares itself.
    "Out plain ev pick string number integer percent offset implicit " +
    "jlDuration jlDistance jlSpeed jlDatetime Temporal MessageArgs MessageKey " +
    "FormatContext Msg MsgParts MsgParam DistanceOperand SpeedOperand " +
    "DateTimeOperand")
    .split(" "),
);

const IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const UINT = /^(0|[1-9][0-9]*)$/;

const json = JSON.stringify;
const prop = (name: string) => IDENT.test(name) ? name : json(name);
const access = (name: string) =>
  IDENT.test(name) ? `.${name}` : `[${json(name)}]`;

/** MF2 source form of a literal, used as the fallback text. */
function literalSource(value: string): string {
  return "|" + value.replaceAll("\\", "\\\\").replaceAll("|", "\\|") + "|";
}

interface Compiled {
  readonly args: ReadonlyMap<string, string>;
  readonly lines: readonly string[];
  readonly hasMarkup: boolean;
  readonly imports: ReadonlySet<string>;
  readonly typeImports: ReadonlySet<string>;
}

class MessageCompiler {
  readonly lines: string[] = [];
  readonly imports = new Set<string>(["Out", "plain"]);
  readonly typeImports = new Set<string>(["FormatContext", "Msg"]);
  hasMarkup = false;
  #uses = new Map<string, Set<UseKind>>();
  #enumKeys = new Map<string, Set<string>>();
  /** Declared name to its generated variable. */
  #declared = new Map<string, string>();
  /** Generated variable to the external argument it annotates, if any. */
  #inputOf = new Map<string, { arg: string; fn: string }>();
  #nextId = 0;

  compile(message: Model.Message): Compiled {
    for (const declaration of message.declarations) {
      this.#declaration(declaration);
    }
    if (message.type === "message") {
      this.#pattern(message.pattern, "  ");
    } else {
      this.#match(message);
    }
    return {
      args: this.#argTypes(),
      lines: this.lines,
      hasMarkup: this.hasMarkup,
      imports: this.imports,
      typeImports: this.typeImports,
    };
  }

  #use(name: string, kind: UseKind): void {
    let kinds = this.#uses.get(name);
    if (!kinds) this.#uses.set(name, kinds = new Set());
    kinds.add(kind);
  }

  #argTypes(): Map<string, string> {
    const types = new Map<string, string>();
    for (const [name, kinds] of this.#uses) {
      const specific = [...kinds].filter((k) => k !== "param");
      if (specific.length > 1) {
        throw new MessageProblem(
          `$${name} is used as both ${specific.join(" and ")}`,
        );
      }
      const kind = specific[0];
      types.set(name, this.#typeOf(name, kind));
    }
    return types;
  }

  #typeOf(name: string, kind: OperandKind | undefined): string {
    switch (kind) {
      case undefined:
        this.typeImports.add("MsgParam");
        return "MsgParam";
      case "number":
        return "number | bigint";
      case "string": {
        const keys = this.#enumKeys.get(name);
        return keys && keys.size > 0
          ? [...keys].map((k) => json(k)).join(" | ")
          : "string";
      }
      case "duration":
        return "Temporal.Duration";
      case "distance":
        this.typeImports.add("DistanceOperand");
        return "DistanceOperand";
      case "speed":
        this.typeImports.add("SpeedOperand");
        return "SpeedOperand";
      case "datetime":
        this.typeImports.add("DateTimeOperand");
        return "DateTimeOperand";
    }
  }

  /** JS for a variable reference: a declared value or an argument. */
  #variable(name: string, use: UseKind): string {
    if (name.includes(".")) {
      throw new MessageProblem(
        `$${name}: dotted variable names are not supported`,
      );
    }
    const declared = this.#declared.get(name);
    if (declared !== undefined) return declared;
    this.#use(name, use);
    return `a${access(name)}`;
  }

  #optionValue(
    option: string,
    value: Model.Literal | Model.VariableRef,
    spec: FunctionSpec["options"][string],
  ): string {
    if (value.type === "variable") {
      if (option === "select") {
        throw new MessageProblem("option select must be a literal");
      }
      return this.#variable(value.name, "param");
    }
    if (spec.kind === "uint" && !UINT.test(value.value)) {
      throw new MessageProblem(
        `option ${option} must be a non-negative integer, not "${value.value}"`,
      );
    }
    if (spec.kind === "enum" && !spec.values.includes(value.value)) {
      throw new MessageProblem(
        `option ${option} must be one of ${
          spec.values.join(", ")
        }, not "${value.value}"`,
      );
    }
    return json(value.value);
  }

  /** JS for a resolved value (`Val`) and the MF2 source for its fallback. */
  #expression(
    expression: Model.Expression,
    scope: "input" | "scope",
  ): { code: string; source: string } {
    const arg = expression.arg;
    const ref = expression.functionRef;
    if (!ref) {
      if (arg?.type === "literal") {
        this.imports.add("string");
        return {
          code: `string(c, ${json(arg.value)})`,
          source: literalSource(arg.value),
        };
      }
      if (arg?.type === "variable") {
        if (arg.name.includes(".")) {
          throw new MessageProblem(
            `$${arg.name}: dotted variable names are not supported`,
          );
        }
        const declared = scope === "scope"
          ? this.#declared.get(arg.name)
          : undefined;
        const source = "$" + arg.name;
        if (declared !== undefined) return { code: declared, source };
        this.imports.add("ev");
        this.imports.add("implicit");
        this.#use(arg.name, "param");
        return {
          code: `ev(c, ${json(source)}, () => implicit(c, a${
            access(arg.name)
          }))`,
          source,
        };
      }
      throw new MessageProblem("unsupported expression");
    }
    const spec = FUNCTIONS[ref.name];
    if (!spec) throw new MessageProblem(`unknown function :${ref.name}`);
    if (!arg) {
      throw new MessageProblem(`function :${ref.name} needs an operand`);
    }
    const options: string[] = [];
    for (const [name, value] of Object.entries(ref.options ?? {})) {
      if (name.includes(":")) {
        throw new MessageProblem(`option ${name} is not supported`);
      }
      const optionSpec = spec.options[name];
      if (!optionSpec) {
        throw new MessageProblem(`unknown option ${name} for :${ref.name}`);
      }
      options.push(
        `${prop(name)}: ${this.#optionValue(name, value, optionSpec)}`,
      );
    }
    let operand: string;
    let source: string;
    if (arg.type === "literal") {
      operand = json(arg.value);
      source = literalSource(arg.value);
    } else {
      source = "$" + arg.name;
      const declared = scope === "scope"
        ? this.#declared.get(arg.name)
        : undefined;
      operand = declared ?? this.#variable(arg.name, spec.operand);
    }
    this.imports.add("ev");
    this.imports.add(spec.impl);
    return {
      code: `ev(c, ${json(source)}, () => ${spec.impl}(c, ${operand}, ${
        options.length ? `{ ${options.join(", ")} }` : "{}"
      }))`,
      source,
    };
  }

  #declaration(declaration: Model.Declaration): void {
    // `.input` reads the external argument, `.local` the declarations so far.
    const { code } = this.#expression(
      declaration.value,
      declaration.type === "input" ? "input" : "scope",
    );
    const id = `v${this.#nextId++}`;
    this.lines.push(`  const ${id} = ${code};`);
    this.#declared.set(declaration.name, id);
    const arg = declaration.value.arg;
    const fn = declaration.value.functionRef?.name;
    if (
      declaration.type === "input" && arg?.type === "variable" &&
      fn !== undefined
    ) {
      this.#inputOf.set(id, { arg: arg.name, fn });
    }
  }

  #pattern(pattern: Model.Pattern, indent: string): void {
    for (const part of pattern) {
      if (typeof part === "string") {
        this.lines.push(`${indent}o.t(${json(part)});`);
      } else if (part.type === "markup") {
        this.hasMarkup = true;
        const options: string[] = [];
        for (const [name, value] of Object.entries(part.options ?? {})) {
          if (name.includes(":")) {
            throw new MessageProblem(`option ${name} is not supported`);
          }
          options.push(
            `${prop(name)}: ${
              value.type === "literal"
                ? json(value.value)
                : this.#variable(value.name, "param")
            }`,
          );
        }
        this.lines.push(
          `${indent}o.m(${json(part.kind)}, ${json(part.name)}${
            options.length ? `, { ${options.join(", ")} }` : ""
          });`,
        );
      } else {
        const { code, source } = this.#expression(part, "scope");
        this.lines.push(`${indent}o.x(${code}, ${json(source)});`);
      }
    }
  }

  #match(message: Model.SelectMessage): void {
    const selectors: string[] = [];
    message.selectors.forEach((selector, index) => {
      const id = this.#declared.get(selector.name);
      if (id === undefined) {
        throw new MessageProblem(`selector $${selector.name} is not declared`);
      }
      const input = this.#inputOf.get(id);
      const fn = input?.fn ??
        message.declarations.find((d) => d.name === selector.name)?.value
          .functionRef?.name;
      if (fn !== undefined && !FUNCTIONS[fn]?.selector) {
        throw new MessageProblem(`:${fn} can't be used as a selector`);
      }
      if (input && fn === "string") {
        let keys = this.#enumKeys.get(input.arg);
        if (!keys) this.#enumKeys.set(input.arg, keys = new Set());
        for (const variant of message.variants) {
          const key = variant.keys[index];
          if (key?.type === "literal") keys.add(key.value);
        }
      }
      selectors.push(id);
    });
    this.imports.add("pick");
    const keys = message.variants.map((variant) =>
      `[${
        variant.keys.map((k) => k.type === "*" ? "null" : json(k.value)).join(
          ", ",
        )
      }]`
    );
    this.lines.push(`  switch (pick([${selectors.join(", ")}], [`);
    for (const k of keys) this.lines.push(`    ${k},`);
    this.lines.push("  ], c)) {");
    message.variants.forEach((variant, index) => {
      this.lines.push(`    case ${index}: {`);
      this.#pattern(variant.value, "      ");
      this.lines.push("      break;", "    }");
    });
    this.lines.push("  }");
  }
}

/** Name of the generated function for a message key. */
export function exportName(key: string): string {
  const base = key.replace(/[^A-Za-z0-9_$]/g, "_");
  return /^[0-9]/.test(base) ? `_${base}` : base;
}

/** Compiles a catalog (`key` to MF2 source) to a TypeScript module. */
export function compileCatalog(
  catalog: Readonly<Record<string, unknown>>,
  options: CompileOptions,
): string {
  const problems: Problem[] = [];
  const names = new Map<string, string>();
  const messages: { key: string; name: string; compiled: Compiled }[] = [];

  for (const [key, source] of Object.entries(catalog)) {
    if (key === "$schema") continue;
    const fail = (message: string) => problems.push({ key, message });
    if (typeof source !== "string") {
      fail("message must be a string");
      continue;
    }
    const name = exportName(key);
    if (RESERVED.has(name) || name.endsWith("$parts")) {
      fail(`key maps to the reserved name ${name}`);
      continue;
    }
    const clash = names.get(name);
    if (clash !== undefined) {
      fail(`key and ${json(clash)} both map to ${name}`);
      continue;
    }
    names.set(name, key);
    try {
      const message = parseMessage(source);
      validate(message);
      messages.push({
        key,
        name,
        compiled: new MessageCompiler().compile(message),
      });
    } catch (error) {
      if (
        error instanceof MessageProblem || error instanceof MessageSyntaxError
      ) {
        fail(error.message);
      } else throw error;
    }
  }
  if (problems.length > 0) throw new CatalogError(problems);

  const imports = new Set<string>();
  const typeImports = new Set<string>(["FormatContext", "Msg"]);
  for (const { compiled } of messages) {
    compiled.imports.forEach((i) => imports.add(i));
    compiled.typeImports.forEach((i) => typeImports.add(i));
    if (compiled.hasMarkup) typeImports.add("MsgParts");
  }
  const importList = [
    ...[...imports].sort(),
    ...[...typeImports].sort().map((t) => `type ${t}`),
  ];

  const out: string[] = [
    `// Generated by tools/i18n from ${options.sourceName}. Do not edit.`,
    `import { ${importList.join(", ")} } from ${json(options.runtimeModule)};`,
    "",
    "export interface MessageArgs {",
  ];
  for (const { key, compiled } of messages) {
    const fields = [...compiled.args].map(([name, type]) =>
      `readonly ${prop(name)}: ${type}`
    );
    out.push(
      `  readonly ${json(key)}: ${
        fields.length ? `{ ${fields.join("; ")} }` : "Record<never, never>"
      };`,
    );
  }
  out.push("}", "", "export type MessageKey = keyof MessageArgs;", "");
  for (const { key, name, compiled } of messages) {
    const argType = `MessageArgs[${json(key)}]`;
    const a = compiled.args.size > 0 ? "a" : "_a";
    const params = `${a}: ${argType}, c: FormatContext`;
    if (compiled.hasMarkup) {
      out.push(`export const ${name}$parts = (${params}): MsgParts => {`);
      out.push("  const o = new Out(c);", ...compiled.lines);
      out.push("  return o.parts;", "};");
      out.push(
        `export const ${name} = (${params}): Msg => plain(${name}$parts(${
          compiled.args.size > 0 ? "a" : "_a"
        }, c));`,
      );
    } else {
      out.push(`export const ${name} = (${params}): Msg => {`);
      out.push("  const o = new Out(c);", ...compiled.lines);
      out.push("  return plain(o.parts);", "};");
    }
    out.push("");
  }
  return out.join("\n");
}
