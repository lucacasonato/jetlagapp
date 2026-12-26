// The passkey ceremonies on this device (05 §5.2, §5.3). The server gives
// WebAuthn options as JSON and takes the authenticator's answer as JSON, so
// the page and the native shells differ only in who runs the ceremony.
//
// TODO(NAT-06): in the shells `bridge.auth.passkeyCreate` and `passkeyGet`
// run the platform sheets. `bridgePasskeys` below is the seam: it is used when
// the shell reports the `auth.passkey.v1` capability, which no shell does yet.
import type { JetlagBridge } from "@jetlag/bridge";
import {
  browserSupportsWebAuthn,
  browserSupportsWebAuthnAutofill,
  startAuthentication,
  startRegistration,
  WebAuthnAbortService,
  WebAuthnError,
} from "@simplewebauthn/browser";

export type PasskeyOptions = Record<string, unknown>;

/** How a ceremony ended when it did not produce a credential. */
export class PasskeyFailure extends Error {
  readonly kind: "cancelled" | "unsupported" | "error";

  constructor(kind: "cancelled" | "unsupported" | "error", cause?: unknown) {
    super(kind, { cause });
    this.name = "PasskeyFailure";
    this.kind = kind;
  }
}

export interface Passkeys {
  /** Whether this device can create or use a passkey at all. */
  supported(): boolean;
  /** Whether the email field can offer passkeys from the browser's autofill. */
  autofillSupported(): Promise<boolean>;
  create(options: PasskeyOptions): Promise<Record<string, unknown>>;
  /** `autofill` waits behind the email field until a passkey is picked. */
  get(
    options: PasskeyOptions,
    mode: "modal" | "autofill",
  ): Promise<Record<string, unknown>>;
  /** Stops a ceremony that is still waiting (leaving the page). */
  cancel(): void;
}

/** A thrown value of a ceremony as one of our failure kinds. */
export function classifyCeremonyError(error: unknown): PasskeyFailure {
  if (error instanceof PasskeyFailure) return error;
  if (error instanceof WebAuthnError) {
    if (error.code === "ERROR_CEREMONY_ABORTED") {
      return new PasskeyFailure("cancelled", error);
    }
    const cause = error.cause;
    if (cause instanceof Error && cause.name === "NotAllowedError") {
      return new PasskeyFailure("cancelled", error);
    }
    return new PasskeyFailure("error", error);
  }
  if (error instanceof Error && error.name === "NotAllowedError") {
    return new PasskeyFailure("cancelled", error);
  }
  if (error instanceof Error && error.name === "AbortError") {
    return new PasskeyFailure("cancelled", error);
  }
  return new PasskeyFailure("error", error);
}

export const webPasskeys: Passkeys = {
  supported: () => browserSupportsWebAuthn(),
  autofillSupported: () => browserSupportsWebAuthnAutofill(),
  async create(options) {
    if (!browserSupportsWebAuthn()) throw new PasskeyFailure("unsupported");
    try {
      return await startRegistration({
        optionsJSON: options as unknown as Parameters<
          typeof startRegistration
        >[0]["optionsJSON"],
      }) as unknown as Record<string, unknown>;
    } catch (error) {
      throw classifyCeremonyError(error);
    }
  },
  async get(options, mode) {
    if (!browserSupportsWebAuthn()) throw new PasskeyFailure("unsupported");
    try {
      return await startAuthentication({
        optionsJSON: options as unknown as Parameters<
          typeof startAuthentication
        >[0]["optionsJSON"],
        useBrowserAutofill: mode === "autofill",
      }) as unknown as Record<string, unknown>;
    } catch (error) {
      throw classifyCeremonyError(error);
    }
  },
  cancel: () => WebAuthnAbortService.cancelCeremony(),
};

/** The shell's passkey sheets, once NAT-06 provides them. */
export function bridgePasskeys(bridge: JetlagBridge): Passkeys {
  const run = async <T>(call: () => Promise<T>): Promise<T> => {
    try {
      return await call();
    } catch (error) {
      throw classifyCeremonyError(error);
    }
  };
  return {
    supported: () => true,
    autofillSupported: () => Promise.resolve(false),
    create: (options) => run(() => bridge.auth.passkeyCreate(options)),
    get: (options, mode) => run(() => bridge.auth.passkeyGet(options, mode)),
    cancel: () => {},
  };
}

/** The shell's sheets when it has them, the browser's otherwise. */
export function passkeysFor(bridge: JetlagBridge): Passkeys {
  return bridge.capabilities.has("auth.passkey.v1")
    ? bridgePasskeys(bridge)
    : webPasskeys;
}
