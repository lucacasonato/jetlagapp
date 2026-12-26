import { expect, test, vi } from "vitest";
import {
  type AppleJs,
  authorizeUrl,
  parseCallbackFragment,
  PENDING_TTL,
  savePending,
  sha256Hex,
  takePending,
  webSocial,
} from "./social.ts";

const NOW = Temporal.Instant.from("2026-12-25T10:00:00Z");

function memoryStore() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
  };
}

test("the provider signs the SHA-256 of the nonce, as hex", async () => {
  expect(await sha256Hex("abc")).toBe(
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
  );
});

test("the fragment of the callback is read, and a bare one is not", () => {
  expect(parseCallbackFragment("#id_token=a.b.c&state=s&code=xyz")).toEqual({
    idToken: "a.b.c",
    state: "s",
    authorizationCode: "xyz",
  });
  expect(parseCallbackFragment("#id_token=t&state=s")).toEqual({
    idToken: "t",
    state: "s",
  });
  expect(parseCallbackFragment("")).toBeUndefined();
  expect(parseCallbackFragment("#state=s")).toBeUndefined();
  expect(parseCallbackFragment("#id_token=t")).toBeUndefined();
});

test("the record of a trip is used once and goes stale", () => {
  const store = memoryStore();
  const pending = {
    provider: "apple" as const,
    nonce: "n",
    state: "s",
    startedAt: NOW.toString(),
  };
  savePending(pending, store);
  expect(takePending(NOW.add({ minutes: 1 }), store)).toEqual(pending);
  expect(takePending(NOW, store)).toBeUndefined();

  savePending(pending, store);
  expect(takePending(NOW.add(PENDING_TTL).add({ seconds: 1 }), store))
    .toBeUndefined();
  store.setItem("jl.social", "{not json");
  expect(takePending(NOW, store)).toBeUndefined();
});

test("the dev issuer's chooser gets the nonce hash, the state and the way back", () => {
  const url = new URL(
    authorizeUrl("apple", { devIssuerUrl: "http://localhost:8444" }, {
      nonceHash: "hash",
      state: "st",
      redirectUri: "https://localhost:4173/auth/social/callback",
    })!,
  );
  expect(url.origin + url.pathname).toBe(
    "http://localhost:8444/apple/authorize",
  );
  expect(url.searchParams.get("nonce")).toBe("hash");
  expect(url.searchParams.get("state")).toBe("st");
  expect(url.searchParams.get("redirect_uri")).toBe(
    "https://localhost:4173/auth/social/callback",
  );
});

test("Google's own endpoint is used with a client id, Apple's needs its script", () => {
  const options = { nonceHash: "h", state: "s", redirectUri: "https://a/cb" };
  const google = new URL(
    authorizeUrl("google", { googleClientId: "id.apps" }, options)!,
  );
  expect(google.origin).toBe("https://accounts.google.com");
  expect(google.searchParams.get("response_type")).toBe("id_token");
  expect(google.searchParams.get("client_id")).toBe("id.apps");
  expect(authorizeUrl("apple", { appleClientId: "x" }, options))
    .toBeUndefined();
  expect(authorizeUrl("google", {}, options)).toBeUndefined();
});

function deps(
  config: Parameters<typeof webSocial>[0]["config"],
  apple?: AppleJs,
) {
  const navigate = vi.fn();
  const storage = memoryStore();
  return {
    navigate,
    storage,
    driver: webSocial({
      config,
      redirectUri: "https://app/auth/social/callback",
      storage,
      navigate,
      now: () => NOW,
      randomState: () => "state-1",
      ...(apple === undefined ? {} : { apple }),
    }),
  };
}

test("only the providers that are set up are offered", () => {
  expect(deps({}).driver.providers()).toEqual([]);
  expect(deps({ appleClientId: "a" }).driver.providers()).toEqual(["apple"]);
  expect(deps({ googleClientId: "g" }).driver.providers()).toEqual(["google"]);
  expect(deps({ devIssuerUrl: "http://localhost:8444" }).driver.providers())
    .toEqual(["apple", "google"]);
});

test("through the dev issuer the page leaves and the trip is saved", async () => {
  const { driver, navigate, storage } = deps({
    devIssuerUrl: "http://localhost:8444",
  });
  expect(await driver.start("google", "nonce", "hash")).toBe("redirected");
  expect(navigate).toHaveBeenCalledTimes(1);
  expect(String(navigate.mock.calls[0]![0])).toContain(
    "http://localhost:8444/google/authorize",
  );
  expect(takePending(NOW, storage)).toEqual({
    provider: "google",
    nonce: "nonce",
    state: "state-1",
    startedAt: NOW.toString(),
  });
});

test("Apple's script gives the token, the code and the name in the page", async () => {
  const signIn = vi.fn(() =>
    Promise.resolve({ idToken: "tok", code: "c1", displayName: "Grace Hopper" })
  );
  const { driver, navigate } = deps({ appleClientId: "app.id" }, { signIn });
  expect(await driver.start("apple", "n", "h")).toEqual({
    idToken: "tok",
    authorizationCode: "c1",
    displayName: "Grace Hopper",
  });
  expect(signIn).toHaveBeenCalledWith({
    clientId: "app.id",
    redirectUri: "https://app/auth/social/callback",
    state: "state-1",
    nonceHash: "h",
  });
  expect(navigate).not.toHaveBeenCalled();
});
