// The function registry (05 §15.2). The compiler reads it to check functions
// and options and to type arguments; the catalog linter reads it too.

/** The TypeScript type of the operand, by name. */
export type OperandKind =
  | "number"
  | "string"
  | "duration"
  | "distance"
  | "speed"
  | "datetime";

export type OptionSpec =
  | { readonly kind: "uint" }
  | { readonly kind: "enum"; readonly values: readonly string[] };

export interface FunctionSpec {
  /** Name of the runtime export that implements it. */
  readonly impl: string;
  readonly operand: OperandKind;
  /** True when `.match` can select on it. */
  readonly selector: boolean;
  readonly options: Readonly<Record<string, OptionSpec>>;
}

const uint: OptionSpec = { kind: "uint" };
const oneOf = (...values: string[]): OptionSpec => ({ kind: "enum", values });

const roundingMode = oneOf(
  "ceil",
  "floor",
  "expand",
  "trunc",
  "halfCeil",
  "halfFloor",
  "halfExpand",
  "halfTrunc",
  "halfEven",
);
const roundingPriority = oneOf("auto", "morePrecision", "lessPrecision");
const signDisplay = oneOf("auto", "always", "exceptZero", "negative", "never");
const trailingZeroDisplay = oneOf("auto", "stripIfInteger");
const useGrouping = oneOf("auto", "always", "min2", "never", "true", "false");
const select = oneOf("ordinal", "exact");
const dateTimeStyle = oneOf("full", "long", "medium", "short");

/** Keyed by the MF2 function name without the leading colon. */
export const FUNCTIONS: Readonly<Record<string, FunctionSpec>> = {
  string: { impl: "string", operand: "string", selector: true, options: {} },
  number: {
    impl: "number",
    operand: "number",
    selector: true,
    options: {
      minimumIntegerDigits: uint,
      minimumFractionDigits: uint,
      maximumFractionDigits: uint,
      minimumSignificantDigits: uint,
      maximumSignificantDigits: uint,
      roundingIncrement: uint,
      roundingMode,
      roundingPriority,
      select,
      signDisplay,
      trailingZeroDisplay,
      useGrouping,
    },
  },
  integer: {
    impl: "integer",
    operand: "number",
    selector: true,
    options: {
      minimumIntegerDigits: uint,
      maximumSignificantDigits: uint,
      select,
      signDisplay,
      useGrouping,
    },
  },
  percent: {
    impl: "percent",
    operand: "number",
    selector: true,
    options: {
      minimumFractionDigits: uint,
      maximumFractionDigits: uint,
      minimumSignificantDigits: uint,
      maximumSignificantDigits: uint,
      roundingMode,
      roundingPriority,
      signDisplay,
      trailingZeroDisplay,
      useGrouping,
    },
  },
  offset: {
    impl: "offset",
    operand: "number",
    selector: true,
    options: { add: uint, subtract: uint },
  },
  "jl:duration": {
    impl: "jlDuration",
    operand: "duration",
    selector: false,
    options: {
      style: oneOf("long", "short", "narrow", "digital"),
      largestUnit: oneOf("hour", "minute", "second", "millisecond"),
      smallestUnit: oneOf("hour", "minute", "second", "millisecond"),
    },
  },
  "jl:distance": {
    impl: "jlDistance",
    operand: "distance",
    selector: false,
    options: { display: oneOf("fraction", "value", "long") },
  },
  "jl:speed": {
    impl: "jlSpeed",
    operand: "speed",
    selector: false,
    options: { display: oneOf("short", "long") },
  },
  "jl:datetime": {
    impl: "jlDatetime",
    operand: "datetime",
    selector: false,
    options: {
      dateStyle: dateTimeStyle,
      timeStyle: dateTimeStyle,
      zone: oneOf("room", "device"),
    },
  },
};
