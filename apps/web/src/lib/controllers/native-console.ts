// What the shells' consoles show for an error. Capacitor forwards each console
// argument to the native log as `JSON.stringify(arg)`, and an `Error` has no
// enumerable properties, so the device console printed `⚡️ [error] - {}`.
// Its console methods are locked (non-writable), so the error says how it is
// written instead: its name, message, stack and cause.

interface Described {
  name: string;
  message: string;
  stack?: string;
  cause?: unknown;
}

/** An error as plain data, for `JSON.stringify`. */
export function describeError(error: Error): Described {
  return {
    name: error.name,
    message: error.message,
    ...(error.stack === undefined ? {} : { stack: error.stack }),
    ...(error.cause === undefined ? {} : {
      cause: error.cause instanceof Error
        ? describeError(error.cause)
        : error.cause,
    }),
  };
}

/** Makes errors readable in the native log. Only in the shells. */
export function describeErrorsForNativeLog(
  proto: object = Error.prototype,
): void {
  if (Object.prototype.hasOwnProperty.call(proto, "toJSON")) return;
  Object.defineProperty(proto, "toJSON", {
    value(this: Error) {
      return describeError(this);
    },
    configurable: true,
    writable: true,
  });
}
