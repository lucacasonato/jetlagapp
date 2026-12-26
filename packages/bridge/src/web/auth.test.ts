import { expect, test, vi } from "vitest";
import { isBridgeError } from "../errors.ts";
import { createWebBridge } from "./index.ts";
import { fakeEnv } from "./test-env.ts";

const creationOptions = { rp: { id: "jetlag.example" }, challenge: "AAAA" };
const requestOptions = { rpId: "jetlag.example", challenge: "BBBB" };

function passkeyEnv(
  credentials: {
    create?: (o: { publicKey: unknown }) => Promise<unknown>;
    get?: (o: { publicKey: unknown; mediation?: string }) => Promise<unknown>;
  },
) {
  return fakeEnv({
    PublicKeyCredential: {
      parseCreationOptionsFromJSON: (o) => ({ parsedCreate: o }),
      parseRequestOptionsFromJSON: (o) => ({ parsedGet: o }),
    },
  }, {
    credentials: {
      create: credentials.create ?? (() => Promise.resolve(null)),
      get: credentials.get ?? (() => Promise.resolve(null)),
    } as never,
  });
}

test("passkeys need the browser's WebAuthn JSON helpers", () => {
  expect(
    createWebBridge({ env: fakeEnv() }).capabilities.has("auth.passkey.v1"),
  )
    .toBe(false);
  const old = fakeEnv({ PublicKeyCredential: {} }, {
    credentials: {} as never,
  });
  expect(createWebBridge({ env: old }).capabilities.has("auth.passkey.v1"))
    .toBe(false);
  expect(
    createWebBridge({ env: passkeyEnv({}) }).capabilities.has(
      "auth.passkey.v1",
    ),
  ).toBe(true);
});

test("apple and google sign-in stay unsupported on the web", async () => {
  const bridge = createWebBridge({ env: passkeyEnv({}) });
  expect(bridge.capabilities.has("auth.apple.v1")).toBe(false);
  expect(bridge.capabilities.has("auth.google.v1")).toBe(false);
  await expect(bridge.auth.signInWithApple("hash")).rejects.toMatchObject({
    code: "unsupported",
    capability: "auth.apple.v1",
  });
});

test("passkeyCreate parses the options and returns the credential's JSON", async () => {
  const create = vi.fn((_: { publicKey: unknown }) =>
    Promise.resolve({ toJSON: () => ({ id: "cred", type: "public-key" }) })
  );
  const bridge = createWebBridge({ env: passkeyEnv({ create }) });
  expect(await bridge.auth.passkeyCreate(creationOptions)).toEqual({
    id: "cred",
    type: "public-key",
  });
  expect(create).toHaveBeenCalledWith({
    publicKey: { parsedCreate: creationOptions },
  });
});

test("passkeyGet asks for conditional mediation in autofill mode only", async () => {
  const get = vi.fn((_: { publicKey: unknown; mediation?: string }) =>
    Promise.resolve({ toJSON: () => ({ id: "cred" }) })
  );
  const bridge = createWebBridge({ env: passkeyEnv({ get }) });
  await bridge.auth.passkeyGet(requestOptions, "modal");
  await bridge.auth.passkeyGet(requestOptions, "autofill");
  expect(get.mock.calls[0]![0]).toEqual({
    publicKey: { parsedGet: requestOptions },
  });
  expect(get.mock.calls[1]![0]).toEqual({
    publicKey: { parsedGet: requestOptions },
    mediation: "conditional",
  });
});

test("a dismissed prompt is `cancelled`, other errors are `failed`", async () => {
  const named = (name: string) => Object.assign(new Error(name), { name });
  const dismissed = createWebBridge({
    env: passkeyEnv({
      create: () => Promise.reject(named("NotAllowedError")),
      get: () => Promise.resolve(null),
    }),
  });
  expect(
    isBridgeError(
      await dismissed.auth.passkeyCreate(creationOptions).catch((e) => e),
      "cancelled",
    ),
  ).toBe(true);
  expect(
    isBridgeError(
      await dismissed.auth.passkeyGet(requestOptions, "modal").catch((e) => e),
      "cancelled",
    ),
  ).toBe(true);

  const broken = createWebBridge({
    env: passkeyEnv({ create: () => Promise.reject(named("SecurityError")) }),
  });
  expect(
    isBridgeError(
      await broken.auth.passkeyCreate(creationOptions).catch((e) => e),
      "failed",
    ),
  ).toBe(true);
});
