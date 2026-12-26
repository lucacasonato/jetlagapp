// `bridge.auth` for the native bridge (05 §5.3): passkeys through the platform
// credential APIs, Sign in with Apple and Google sign-in. The shell returns
// the same JSON shapes the browser's WebAuthn API does, so the server's
// SimpleWebAuthn verification is the same on every platform.
import type { BridgeModule } from "../assemble.ts";
import type { Capability } from "../protocol.ts";
import {
  AppleSignInResult,
  GoogleSignInResult,
  PasskeyAuthenticationResponseJSON,
  PasskeyRegistrationResponseJSON,
} from "../schemas.ts";
import type {
  PasskeyCreationOptionsJSON,
  PasskeyMode,
  PasskeyRequestOptionsJSON,
} from "../schemas.ts";
import { call } from "./plugin.ts";
import type { z } from "zod";

type CreationOptions = z.infer<typeof PasskeyCreationOptionsJSON>;
type RequestOptions = z.infer<typeof PasskeyRequestOptionsJSON>;

/** What the shell's plugin offers for sign-in. Absent methods are not compiled in. */
export interface NativeAuthPlugin {
  authPasskeyCreate?(options: { options: CreationOptions }): Promise<unknown>;
  authPasskeyGet?(
    options: { options: RequestOptions; mode: PasskeyMode },
  ): Promise<unknown>;
  authSignInWithApple?(options: { nonceHash: string }): Promise<unknown>;
  authSignInWithGoogle?(options: { nonce: string }): Promise<unknown>;
}

export function createNativeAuthModule(
  plugin: NativeAuthPlugin,
  advertised: ReadonlySet<string>,
): BridgeModule {
  const auth: NonNullable<BridgeModule["groups"]["auth"]> = {};
  const capabilities: Capability[] = [];
  if (
    advertised.has("auth.passkey.v1") &&
    typeof plugin.authPasskeyCreate === "function" &&
    typeof plugin.authPasskeyGet === "function"
  ) {
    auth.passkeyCreate = (options) =>
      call(
        () => plugin.authPasskeyCreate!({ options }),
        PasskeyRegistrationResponseJSON,
      );
    auth.passkeyGet = (options, mode) =>
      call(
        () => plugin.authPasskeyGet!({ options, mode }),
        PasskeyAuthenticationResponseJSON,
      );
    capabilities.push("auth.passkey.v1");
  }
  if (
    advertised.has("auth.apple.v1") &&
    typeof plugin.authSignInWithApple === "function"
  ) {
    auth.signInWithApple = (nonceHash) =>
      call(() => plugin.authSignInWithApple!({ nonceHash }), AppleSignInResult);
    capabilities.push("auth.apple.v1");
  }
  if (
    advertised.has("auth.google.v1") &&
    typeof plugin.authSignInWithGoogle === "function"
  ) {
    auth.signInWithGoogle = (nonce) =>
      call(() => plugin.authSignInWithGoogle!({ nonce }), GoogleSignInResult);
    capabilities.push("auth.google.v1");
  }
  return { capabilities, groups: { auth }, events: {} };
}
