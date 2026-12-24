// Calls into the shell's Capacitor plugin: errors become `BridgeError`s and
// results are validated against the bridge schemas.
import type { z } from "zod";
import type { Handle } from "../bridge.ts";
import { BridgeError } from "../errors.ts";
import type { BridgeErrorCode } from "../errors.ts";

/** The part of Capacitor's plugin object that carries events. */
export interface NativeListenable {
  addListener?(
    event: string,
    callback: (payload: unknown) => void,
  ): Promise<{ remove(): Promise<void> }>;
}

const CODES: ReadonlySet<string> = new Set<BridgeErrorCode>([
  "unsupported",
  "permissionDenied",
  "cancelled",
  "notFound",
  "busy",
  "failed",
]);

/** The shell rejects with one of the bridge error codes in `code`. */
export function toBridgeError(error: unknown): BridgeError {
  if (error instanceof BridgeError) return error;
  const { code, message } = (error ?? {}) as {
    code?: unknown;
    message?: unknown;
  };
  return new BridgeError(
    typeof code === "string" && CODES.has(code)
      ? (code as BridgeErrorCode)
      : "failed",
    typeof message === "string" ? message : "native call failed",
    { cause: error },
  );
}

export async function call<T>(
  run: () => Promise<unknown>,
  schema: z.ZodType<T>,
): Promise<T> {
  let raw: unknown;
  try {
    raw = await run();
  } catch (error) {
    throw toBridgeError(error);
  }
  return schema.parse(raw);
}

export async function callVoid(run: () => Promise<unknown>): Promise<void> {
  try {
    await run();
  } catch (error) {
    throw toBridgeError(error);
  }
}

/** Subscribes to a plugin event. The handle works before the plugin answers. */
export function listen<T>(
  plugin: NativeListenable,
  event: string,
  schema: z.ZodType<T>,
  callback: (payload: T) => void,
): Handle {
  let removed = false;
  const pending = plugin.addListener!(event, (raw) => {
    const parsed = schema.safeParse(raw);
    if (!removed && parsed.success) callback(parsed.data);
  });
  return {
    remove() {
      removed = true;
      void pending.then((h) => h.remove(), () => {});
    },
  };
}
