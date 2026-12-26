// Passkeys on the web (05 §5.3). The browser's WebAuthn API, driven with the
// same JSON the native shells take and return, so a screen calls
// `bridge.auth.passkeyCreate` and `passkeyGet` on every platform. Apple and
// Google sign-in are not here: on the web they are the providers' own
// scripts, which the sign-in screen loads (`auth.apple.v1` and `auth.google.v1`
// stay unsupported).
import { BridgeError } from "../errors.ts";
import type { WebEnv } from "./env.ts";
import { emptyModule } from "./module.ts";
import type { WebModule } from "./module.ts";

export function createAuthModule(env: WebEnv): WebModule {
  const credentials = env.navigator.credentials;
  const api = env.PublicKeyCredential;
  if (
    !credentials || !api?.parseCreationOptionsFromJSON ||
    !api.parseRequestOptionsFromJSON
  ) return emptyModule();

  /** Maps what the browser throws to a bridge error. */
  const fail = (error: unknown): never => {
    if (error instanceof BridgeError) throw error;
    const name = (error as { name?: string } | null)?.name;
    // The user dismissed the prompt, or it timed out.
    if (name === "NotAllowedError" || name === "AbortError") {
      throw new BridgeError("cancelled", "passkey cancelled", {
        cause: error,
      });
    }
    throw new BridgeError("failed", "passkey failed", { cause: error });
  };

  const respond = (
    credential: { toJSON(): Record<string, unknown> } | null,
  ): Record<string, unknown> => {
    if (!credential) throw new BridgeError("cancelled", "passkey cancelled");
    return credential.toJSON();
  };

  return {
    capabilities: ["auth.passkey.v1"],
    groups: {
      auth: {
        passkeyCreate: async (options) => {
          try {
            const publicKey = api.parseCreationOptionsFromJSON!(options);
            return respond(await credentials.create({ publicKey }));
          } catch (error) {
            return fail(error);
          }
        },
        passkeyGet: async (options, mode) => {
          try {
            const publicKey = api.parseRequestOptionsFromJSON!(options);
            return respond(
              await credentials.get({
                publicKey,
                ...(mode === "autofill"
                  ? { mediation: "conditional" as const }
                  : {}),
              }),
            );
          } catch (error) {
            return fail(error);
          }
        },
      },
    },
    events: {},
  };
}
