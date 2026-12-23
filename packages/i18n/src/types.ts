// Types shared by the runtime, the `:jl:*` functions and compiled catalogs.

import type {
  Length,
  PairedLength,
  PairedSpeed,
  UnitSystem,
} from "@jetlag/rules";
import type { TimeZoneId } from "@jetlag/time";

export type Dir = "ltr" | "rtl" | "auto";

declare const msgBrand: unique symbol;

/**
 * A resolved message in plain-text form (markup stripped). Produced only by
 * compiled message functions, so UI props typed `Msg` never take a raw string
 * (04 §4.7).
 */
export type Msg = string & { readonly [msgBrand]: true };

/** One piece of a resolved message that has markup (05 §15.2). */
export type MsgPart =
  | { readonly type: "text"; readonly value: string }
  | {
    readonly type: "markup";
    readonly kind: "open" | "close" | "standalone";
    readonly name: string;
    readonly options?: Readonly<Record<string, unknown>>;
  };

/** A resolved message as parts, for the Svelte `<Msg>` renderer. */
export type MsgParts = readonly MsgPart[];

/** A parameter for a placeholder with no function (`{$name}`). */
export type MsgParam = string | number | bigint;

/** A message key with its parameters, for components that re-render text. */
export type MsgRef<
  K extends string = string,
  P = Readonly<Record<string, unknown>>,
> = {
  readonly key: K;
  readonly params?: P;
};

/** A distance computed at runtime (not a rules value), in metres. */
export type ComputedLength = { readonly metres: number };

/** What `:jl:distance` accepts. */
export type DistanceOperand = PairedLength | Length | ComputedLength;

/** What `:jl:speed` accepts: a speed printed in both unit systems. */
export type SpeedOperand = PairedSpeed;

/** What `:jl:datetime` accepts. */
export type DateTimeOperand =
  | Temporal.Instant
  | Temporal.ZonedDateTime
  | Temporal.PlainTime;

/**
 * Everything a message needs besides its arguments. In a game, `units` and
 * `timeZone` come from `GameContext` (V2-2, V2-4). Outside a game they are
 * absent: the locale picks the units and the device zone is used.
 */
export interface FormatContext {
  /** BCP 47 locale of the message catalog. */
  readonly locale: string;
  readonly units?: UnitSystem;
  /** The room's IANA zone. */
  readonly timeZone?: TimeZoneId;
  /** The device's IANA zone. Defaults to the runtime's zone. */
  readonly deviceTimeZone?: TimeZoneId;
  /** `none` turns off bidi isolation of placeholders. Default `default`. */
  readonly bidiIsolation?: "default" | "none";
  /** Called for every resolution or formatting error. */
  readonly onError?: (error: unknown) => void;
}

/**
 * A resolved MF2 value (the same shape as the reference implementation's
 * `MessageValue`, so one set of function implementations serves both).
 */
export interface Val {
  readonly type: string;
  readonly dir: Dir;
  readonly options?: Readonly<Record<string, unknown>>;
  select?(keys: ReadonlySet<string>): string | null;
  toString(): string;
  valueOf(): unknown;
}

/** Options of an expression, already resolved. */
export type Options = Readonly<Record<string, unknown>>;

/** An MF2 function implementation. */
export type MsgFunction = (
  c: FormatContext,
  operand: unknown,
  options: Options,
) => Val;

/** Thrown by function implementations; `code` follows MF2 error types. */
export class MsgError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "MsgError";
    this.code = code;
  }
}
