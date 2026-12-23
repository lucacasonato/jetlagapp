// The MF2 functions we use: `:string :number :integer :percent :offset`
// (behaviour follows the `messageformat` 4.1 reference implementation, which
// the equivalence tests compare against) and the value helpers shared with
// the `:jl:*` functions.

import { cached, localeDir } from "./intl.ts";
import {
  type FormatContext,
  MsgError,
  type Options,
  type Val,
} from "./types.ts";

// --- Operand and option readers -------------------------------------------

/** A resolved value (from a declaration), as opposed to a raw argument. */
export function isVal(v: unknown): v is Val {
  return typeof v === "object" && v !== null &&
    typeof (v as { type?: unknown }).type === "string" &&
    typeof (v as { toString?: unknown }).toString === "function" &&
    "dir" in v;
}

/** Unwraps a resolved value into its raw value and options. */
export function unwrap(
  operand: unknown,
): { value: unknown; options: Options | undefined } {
  if (isVal(operand)) {
    return { value: operand.valueOf(), options: operand.options };
  }
  return { value: operand, options: undefined };
}

function plainValue(value: unknown): unknown {
  if (typeof value === "object" && value !== null && !isTemporal(value)) {
    const valueOf = (value as { valueOf?: unknown }).valueOf;
    if (typeof valueOf === "function") return valueOf.call(value);
  }
  return value;
}

function isTemporal(v: object): boolean {
  return v instanceof Temporal.Instant || v instanceof Temporal.Duration ||
    v instanceof Temporal.ZonedDateTime || v instanceof Temporal.PlainTime;
}

export function asString(value: unknown): string {
  const v = plainValue(value);
  if (typeof v === "string") return v;
  if (typeof v === "object" && v !== null) return String(v);
  throw new RangeError("Not a string");
}

export function asPositiveInteger(value: unknown): number {
  let v = plainValue(value);
  if (typeof v === "object" && v !== null) v = String(v);
  if (typeof v === "string" && /^(0|[1-9][0-9]*)$/.test(v)) v = Number(v);
  if (typeof v === "number" && v >= 0 && Number.isInteger(v)) return v;
  throw new RangeError("Not a positive integer");
}

function readNumeric(
  operand: unknown,
): { value: number | bigint; options: Options | undefined } {
  let options: Options | undefined;
  let value = operand;
  if (typeof value === "object" && value !== null) {
    const valueOf = (value as { valueOf?: unknown }).valueOf;
    if (typeof valueOf === "function") {
      options = (value as { options?: Options }).options;
      value = valueOf.call(value);
    }
  }
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      // Not numeric; rejected below.
    }
  }
  if (typeof value !== "bigint" && typeof value !== "number") {
    throw new MsgError("bad-operand", "Input is not numeric");
  }
  return { value, options };
}

// --- Values ------------------------------------------------------------------

/** A value with a lazily formatted string. */
export function val(
  type: string,
  dir: Dir,
  value: unknown,
  format: () => string,
  options?: Options,
): Val {
  let str: string | undefined;
  const v: Val = {
    type,
    dir,
    toString: () => (str ??= format()),
    valueOf: () => value,
  };
  return options === undefined ? v : { ...v, options };
}

type Dir = Val["dir"];

/** Value for `{|literal|}` and `{$x :string}`. */
export function string(
  _c: FormatContext,
  operand?: unknown,
  _options?: Options,
): Val {
  const str = operand === undefined ? "" : String(operand);
  const selStr = str.normalize();
  const v = val("string", "auto", str, () => str);
  return { ...v, select: (keys) => (keys.has(selStr) ? selStr : null) };
}

const NUMBER_UINT = [
  "minimumIntegerDigits",
  "minimumFractionDigits",
  "maximumFractionDigits",
  "minimumSignificantDigits",
  "maximumSignificantDigits",
  "roundingIncrement",
];

function numberValue(
  c: FormatContext,
  value: number | bigint,
  options: Record<string, unknown>,
): Val {
  if (options["useGrouping"] === "never") options["useGrouping"] = false;
  const select = options["select"];
  let dir: Dir | undefined;
  let plural: string | undefined;
  const nf = () =>
    cached(
      "nf",
      c.locale,
      options,
      () => new Intl.NumberFormat(c.locale, options),
    );
  const v = val("number", "auto", value, () => nf().format(value), options);
  return {
    ...v,
    get dir(): Dir {
      return dir ??= localeDir(
        Intl.NumberFormat.supportedLocalesOf([c.locale], options)[0],
      );
    },
    select(keys) {
      let n = value;
      if (options["style"] === "percent") {
        n = typeof n === "bigint" ? n * 100n : n * 100;
      }
      const str = String(n);
      if (keys.has(str)) return str;
      if (select === "exact") return null;
      const pluralOptions = select
        ? { ...options, select: undefined, type: select }
        : options;
      plural ??= cached(
        "pr",
        c.locale,
        pluralOptions,
        () => new Intl.PluralRules(c.locale, pluralOptions),
      ).select(Number(n));
      return keys.has(plural) ? plural : null;
    },
  };
}

function setOptions(
  options: Record<string, unknown>,
  given: Options,
  uint: readonly string[],
  strings: readonly string[],
  fn: string,
  c: FormatContext,
): void {
  for (const [name, optval] of Object.entries(given)) {
    if (optval === undefined) continue;
    try {
      if (uint.includes(name)) options[name] = asPositiveInteger(optval);
      else if (strings.includes(name)) options[name] = asString(optval);
    } catch {
      c.onError?.(
        new MsgError(
          "bad-option",
          `Value ${String(optval)} is not valid for ${fn} option ${name}`,
        ),
      );
    }
  }
}

export function number(c: FormatContext, operand: unknown, o: Options): Val {
  const input = readNumeric(operand);
  const options: Record<string, unknown> = {
    ...input.options,
    localeMatcher: "best fit",
    style: "decimal",
  };
  setOptions(
    options,
    o,
    NUMBER_UINT,
    [
      "roundingMode",
      "roundingPriority",
      "select",
      "signDisplay",
      "trailingZeroDisplay",
      "useGrouping",
    ],
    ":number",
    c,
  );
  return numberValue(c, input.value, options);
}

export function integer(c: FormatContext, operand: unknown, o: Options): Val {
  const input = readNumeric(operand);
  const value = typeof input.value === "number" && Number.isFinite(input.value)
    ? Math.round(input.value)
    : input.value;
  const options: Record<string, unknown> = {
    ...input.options,
    maximumFractionDigits: 0,
    minimumFractionDigits: undefined,
    minimumSignificantDigits: undefined,
    style: "decimal",
  };
  setOptions(
    options,
    o,
    ["minimumIntegerDigits", "maximumSignificantDigits"],
    [
      "select",
      "signDisplay",
      "useGrouping",
    ],
    ":integer",
    c,
  );
  return numberValue(c, value, options);
}

export function percent(c: FormatContext, operand: unknown, o: Options): Val {
  const input = readNumeric(operand);
  const options: Record<string, unknown> = {
    ...input.options,
    localeMatcher: "best fit",
    style: "percent",
  };
  setOptions(
    options,
    o,
    [
      "minimumFractionDigits",
      "maximumFractionDigits",
      "minimumSignificantDigits",
      "maximumSignificantDigits",
    ],
    [
      "roundingMode",
      "roundingPriority",
      "signDisplay",
      "trailingZeroDisplay",
      "useGrouping",
    ],
    ":percent",
    c,
  );
  return numberValue(c, input.value, options);
}

export function offset(c: FormatContext, operand: unknown, o: Options): Val {
  const input = readNumeric(operand);
  const read = (name: string): number => {
    if (!(name in o)) return -1;
    try {
      return asPositiveInteger(o[name]);
    } catch {
      throw new MsgError(
        "bad-option",
        `Value ${String(o[name])} is not valid for :offset option ${name}`,
      );
    }
  };
  const add = read("add");
  const subtract = read("subtract");
  if (add < 0 === subtract < 0) {
    throw new MsgError(
      "bad-option",
      'Exactly one of "add" or "subtract" is required as an :offset option',
    );
  }
  const delta = add < 0 ? -subtract : add;
  const value = typeof input.value === "number"
    ? input.value + delta
    : input.value + BigInt(delta);
  return number(
    c,
    val("number", "auto", value, () => String(value), input.options),
    {},
  );
}

// --- Placeholders without a function ------------------------------------------

/**
 * `{$x}` for a raw argument: numbers format as `:number`, strings as
 * `:string`, anything else as its string form.
 */
export function implicit(c: FormatContext, v: unknown): Val {
  if (v === undefined) {
    throw new MsgError("unresolved-variable", "Variable not available");
  }
  if (isVal(v)) return v;
  if (typeof v === "number" || typeof v === "bigint") return number(c, v, {});
  if (typeof v === "string") return string(c, v);
  if (v instanceof Number) return number(c, v, {});
  if (v instanceof String) return string(c, v);
  return val("unknown", "auto", v, () => String(v));
}

/** Value standing in for an expression that failed. */
export function fallback(source: string): Val {
  return val("fallback", "auto", undefined, () => `{${source}}`);
}
