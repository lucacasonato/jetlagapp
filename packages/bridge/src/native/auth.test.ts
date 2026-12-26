import { expect, test, vi } from "vitest";
import { isBridgeError } from "../errors.ts";
import type { BridgeHello } from "../schemas.ts";
import { BRIDGE_VERSION } from "../version.ts";
import { createNativeBridge } from "./index.ts";
import type { NativeBridgePlugin } from "./index.ts";

const hello = (capabilities: string[]): BridgeHello => ({
  bridgeVersion: BRIDGE_VERSION,
  nativeBuild: "1",
  platform: "ios",
  osVersion: "26",
  locale: "en",
  capabilities,
});

const plugin = (
  capabilities: string[],
  over: Partial<NativeBridgePlugin> = {},
): NativeBridgePlugin => ({
  hello: () => Promise.resolve(hello(capabilities)),
  ...over,
});

const ALL = ["auth.passkey.v1", "auth.apple.v1", "auth.google.v1"];

test("passkeys pass the options through and return the shell's JSON", async () => {
  const authPasskeyCreate = vi.fn(() =>
    Promise.resolve({ id: "c", type: "public-key" })
  );
  const authPasskeyGet = vi.fn(() => Promise.resolve({ id: "g" }));
  const bridge = await createNativeBridge({
    plugin: plugin(ALL, { authPasskeyCreate, authPasskeyGet }),
  });
  expect(bridge.capabilities.has("auth.passkey.v1")).toBe(true);
  const options = { rp: { id: "jetlag.example" }, challenge: "AAAA" };
  expect(await bridge.auth.passkeyCreate(options)).toEqual({
    id: "c",
    type: "public-key",
  });
  expect(authPasskeyCreate).toHaveBeenCalledWith({ options });
  expect(await bridge.auth.passkeyGet(options, "modal")).toEqual({ id: "g" });
  expect(authPasskeyGet).toHaveBeenCalledWith({ options, mode: "modal" });
});

test("sign in with Apple returns the ID token and the authorization code", async () => {
  const authSignInWithApple = vi.fn(() =>
    Promise.resolve({
      idToken: "token",
      authorizationCode: "code",
      fullName: { givenName: "Ada" },
      email: "ada@example.test",
    })
  );
  const bridge = await createNativeBridge({
    plugin: plugin(ALL, { authSignInWithApple }),
  });
  expect(await bridge.auth.signInWithApple("hash")).toEqual({
    idToken: "token",
    authorizationCode: "code",
    fullName: { givenName: "Ada" },
    email: "ada@example.test",
  });
  expect(authSignInWithApple).toHaveBeenCalledWith({ nonceHash: "hash" });
});

test("Apple's answer without an authorization code is refused", async () => {
  const bridge = await createNativeBridge({
    plugin: plugin(ALL, {
      authSignInWithApple: () => Promise.resolve({ idToken: "token" }),
    }),
  });
  await expect(bridge.auth.signInWithApple("hash")).rejects.toThrow();
});

test("sign in with Google returns the ID token", async () => {
  const authSignInWithGoogle = vi.fn(() => Promise.resolve({ idToken: "t" }));
  const bridge = await createNativeBridge({
    plugin: plugin(ALL, { authSignInWithGoogle }),
  });
  expect(await bridge.auth.signInWithGoogle("n")).toEqual({ idToken: "t" });
  expect(authSignInWithGoogle).toHaveBeenCalledWith({ nonce: "n" });
});

test("the shell's error codes become bridge errors", async () => {
  const bridge = await createNativeBridge({
    plugin: plugin(ALL, {
      authSignInWithGoogle: () =>
        Promise.reject({ code: "cancelled", message: "user closed it" }),
    }),
  });
  const error = await bridge.auth.signInWithGoogle("n").catch((e) => e);
  expect(isBridgeError(error, "cancelled")).toBe(true);
});

test("only what the shell advertises and implements is reported", async () => {
  const bridge = await createNativeBridge({
    plugin: plugin(["auth.google.v1"], {
      authSignInWithGoogle: () => Promise.resolve({ idToken: "t" }),
      authSignInWithApple: () =>
        Promise.resolve({ idToken: "t", authorizationCode: "c" }),
    }),
  });
  expect(bridge.capabilities.has("auth.google.v1")).toBe(true);
  expect(bridge.capabilities.has("auth.apple.v1")).toBe(false);
  await expect(bridge.auth.signInWithApple("h")).rejects.toMatchObject({
    code: "unsupported",
    capability: "auth.apple.v1",
  });
  await expect(bridge.auth.passkeyCreate({})).rejects.toMatchObject({
    code: "unsupported",
  });
});
