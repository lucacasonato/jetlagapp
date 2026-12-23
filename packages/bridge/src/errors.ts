export type BridgeErrorCode =
  /** The platform can't do this. Check `capabilities` before calling. */
  | "unsupported"
  | "permissionDenied"
  | "cancelled"
  | "notFound"
  | "busy"
  | "failed";

export class BridgeError extends Error {
  readonly code: BridgeErrorCode;
  /** The capability that was missing, for `unsupported`. */
  readonly capability: string | undefined;

  constructor(
    code: BridgeErrorCode,
    message: string,
    options?: { capability?: string; cause?: unknown },
  ) {
    super(
      message,
      options?.cause === undefined ? undefined : { cause: options.cause },
    );
    this.name = "BridgeError";
    this.code = code;
    this.capability = options?.capability;
  }
}

export function isBridgeError(
  e: unknown,
  code?: BridgeErrorCode,
): e is BridgeError {
  return e instanceof BridgeError && (code === undefined || e.code === code);
}
