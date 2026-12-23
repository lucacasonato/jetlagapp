// The reference runtime for tests and tooling: `messageformat` 4.x with our
// `:jl:*` functions plugged in. Compiled messages must give the same output
// (05 §11.6). Not part of the client bundle.

import { MessageFormat, type MessageFormatOptions } from "messageformat";
import { jlDatetime, jlDistance, jlDuration, jlSpeed } from "./jl.ts";
import type { FormatContext, Val } from "./types.ts";

type ReferenceFunctions = NonNullable<
  MessageFormatOptions<string>["functions"]
>;

/**
 * `:jl:*` functions for `new MessageFormat(locale, source, { functions })`.
 * They are the same implementations the compiled messages call; `c` carries
 * the locale and the game's units and time zone.
 */
export function referenceFunctions(c: FormatContext): ReferenceFunctions {
  const adapt = (
    fn: (c: FormatContext, operand: unknown, o: Record<string, unknown>) => Val,
  ): ReferenceFunctions[string] =>
  (_ctx, options, operand) => {
    const v = fn(c, operand, options);
    return {
      type: v.type,
      dir: v.dir,
      ...(v.options === undefined ? {} : { options: v.options }),
      toString: () => v.toString(),
      valueOf: () => v.valueOf(),
      toParts: () => [{ type: v.type, value: v.toString() }],
    };
  };
  return {
    "jl:duration": adapt(jlDuration),
    "jl:distance": adapt(jlDistance),
    "jl:datetime": adapt(jlDatetime),
    "jl:speed": adapt(jlSpeed),
  };
}

/** Formats `source` with the reference runtime; errors go to `onError`. */
export function formatReference(
  source: string,
  args: Record<string, unknown>,
  c: FormatContext,
  onError: (error: unknown) => void = () => {},
): string {
  const mf = new MessageFormat(c.locale, source, {
    functions: referenceFunctions(c),
    ...(c.bidiIsolation === "none" ? { bidiIsolation: "none" as const } : {}),
  });
  return mf.format(args, onError);
}
