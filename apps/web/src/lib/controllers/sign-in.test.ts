import { ApiProblemError, NetworkError } from "@jetlag/client";
import type { Api, WireSession } from "@jetlag/client";
import { expect, test, vi } from "vitest";
import { failureMessage, failureOf } from "./failure.ts";
import { PasskeyFailure, type Passkeys } from "./passkeys.ts";
import {
  looksLikeEmail,
  nameOfIdToken,
  pathAfterPasskey,
  pathAfterSignIn,
  RESEND_AFTER,
  type SignInDeps,
  SignInFlow,
} from "./sign-in.ts";
import {
  savePending,
  type SocialCredential,
  type SocialDriver,
} from "./social.ts";

const NOW = Temporal.Instant.from("2026-12-25T10:00:00Z");
const DEVICE = "dev_AAAAAAAAAAAAAAAAAAAAAA";

function memoryStore() {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
  };
}

function problem(code: string, params: Record<string, unknown> = {}) {
  return new ApiProblemError({
    type: "about:blank",
    status: 400,
    code,
    params,
    requestId: "r",
  } as never);
}

function session(
  extra: {
    isNewUser?: boolean;
    hasPasskey?: boolean;
    emailVerified?: boolean;
  } = {},
) {
  return {
    userId: "u1",
    deviceId: DEVICE,
    accessToken: "a",
    accessExpiresAt: "2026-12-25T10:15:00Z",
    refreshToken: null,
    refreshExpiresAt: "2027-02-23T10:00:00Z",
    isNewUser: false,
    hasPasskey: false,
    emailVerified: true,
    ...extra,
  };
}

const passkeys = (over: Partial<Passkeys> = {}): Passkeys => ({
  supported: () => true,
  autofillSupported: () => Promise.resolve(true),
  create: () => Promise.resolve({ id: "created" }),
  get: () => Promise.resolve({ id: "asserted" }),
  cancel: () => {},
  ...over,
});

const noSocial: SocialDriver = {
  providers: () => [],
  start: () => Promise.resolve("redirected"),
};

function setup(
  api: Record<string, unknown>,
  over: Partial<SignInDeps> = {},
) {
  const store = memoryStore();
  const adopted: WireSession[] = [];
  const signOut = vi.fn(() => Promise.resolve());
  // The send asks for a challenge first (SEC-02).
  const email = api["email"] as Record<string, unknown> | undefined;
  const withChallenge = email === undefined ? api : {
    ...api,
    email: {
      challenge: () =>
        Promise.resolve({
          challenge: "c",
          difficulty: 0,
          expiresAt: "2026-12-25T10:02:00Z",
        }),
      ...email,
    },
  };
  const deps: SignInDeps = {
    api: { auth: withChallenge } as unknown as Pick<Api, "auth">,
    prove: () => Promise.resolve({ kind: "pow", challenge: "c", answer: "0" }),
    adopt: (wire) => {
      adopted.push(wire);
      return Promise.resolve();
    },
    signOut,
    passkeys: passkeys(),
    social: noSocial,
    store,
    now: () => NOW,
    locale: "en",
    ...over,
  };
  return { flow: new SignInFlow(deps), store, adopted, signOut };
}

test("addresses are checked for shape before anything is sent", () => {
  expect(looksLikeEmail(" ada@example.test ")).toBe(true);
  expect(looksLikeEmail("ada")).toBe(false);
  expect(looksLikeEmail("a b@example.test")).toBe(false);
});

test("a code is asked for with the trimmed address and the locale", async () => {
  const start = vi.fn(() =>
    Promise.resolve({
      challengeId: "vch_1",
      expiresAt: "2026-12-25T10:10:00Z",
    })
  );
  const { flow, store } = setup({ email: { start } });
  store.setItem("jl.deviceId", DEVICE);
  const outcome = await flow.sendCode("  ada@example.test ");
  expect(start).toHaveBeenCalledWith({
    email: "ada@example.test",
    purpose: "signin",
    locale: "en",
    deviceId: DEVICE,
    proof: { kind: "pow", challenge: "c", answer: "0" },
  }, { context: { retryRateLimit: false } });
  expect(outcome.kind).toBe("sent");
  // The cooldown starts now, by the server's clock.
  expect(flow.pending()).toMatchObject({
    email: "ada@example.test",
    challengeId: "vch_1",
    resendAvailableAt: NOW.add(RESEND_AFTER).toString(),
  });
});

test("an address that is not one never reaches the api", async () => {
  const start = vi.fn();
  const { flow } = setup({ email: { start } });
  expect((await flow.sendCode("nope")).kind).toBe("invalid");
  expect(start).not.toHaveBeenCalled();
  expect(flow.pending()).toBeUndefined();
});

test("a send that fails leaves no pending code and says why", async () => {
  const { flow } = setup({
    email: { start: () => Promise.reject(new NetworkError(new Error("x"))) },
  });
  const outcome = await flow.sendCode("ada@example.test");
  expect(outcome).toMatchObject({
    kind: "failed",
    failure: { kind: "network" },
  });
  expect(flow.pending()).toBeUndefined();
});

test("a rate limit comes back at once, with when to try again", async () => {
  const start = vi.fn(() =>
    Promise.reject(problem("rate_limit.exceeded", { retryAfter: 42 }))
  );
  const { flow } = setup({ email: { start } });
  const outcome = await flow.sendCode("ada@example.test");
  expect(outcome.kind).toBe("rateLimited");
  if (outcome.kind !== "rateLimited") return;
  expect(String(outcome.retryAt)).toBe(NOW.add({ seconds: 42 }).toString());
  expect(String(outcome.wait)).toBe("PT42S");
  // The client is told not to wait the limit out.
  expect(start.mock.calls[0]).toContainEqual({
    context: { retryRateLimit: false },
  });
  expect(flow.pending()).toBeUndefined();
});

test("a rate-limited resend keeps the code and moves its cooldown", async () => {
  let limited = false;
  const start = vi.fn(() =>
    limited
      ? Promise.reject(problem("rate_limit.exceeded", { retryAfter: 90 }))
      : Promise.resolve({
        challengeId: "vch_1",
        expiresAt: "2026-12-25T10:10:00Z",
      })
  );
  const { flow } = setup({ email: { start } });
  await flow.sendCode("ada@example.test");
  limited = true;
  expect((await flow.resend()).kind).toBe("rateLimited");
  expect(flow.pending()).toMatchObject({
    challengeId: "vch_1",
    resendAvailableAt: NOW.add({ seconds: 90 }).toString(),
  });
});

async function withPending(
  verify: (input: unknown) => Promise<unknown>,
  over: Partial<SignInDeps> = {},
) {
  const made = setup({
    email: {
      start: () =>
        Promise.resolve({
          challengeId: "vch_1",
          expiresAt: "2026-12-25T10:10:00Z",
        }),
      verify,
    },
  }, over);
  await made.flow.sendCode("ada@example.test");
  return made;
}

test("a sign-in that lands plays a success, a wrong code an error", async () => {
  const notify = vi.fn();
  const right = await withPending(
    () => Promise.resolve(session({ isNewUser: false, hasPasskey: true })),
    { haptics: { notify } },
  );
  await right.flow.verifyCode("123456");
  expect(notify).toHaveBeenLastCalledWith("success");
  const wrong = await withPending(
    () => Promise.reject(problem("auth.code_invalid", { attemptsLeft: 3 })),
    { haptics: { notify } },
  );
  await wrong.flow.verifyCode("000000");
  expect(notify).toHaveBeenLastCalledWith("error");
  expect(notify).toHaveBeenCalledTimes(2);
});

test("a right code signs in, remembers the device and ends the wait", async () => {
  const verify = vi.fn(() =>
    Promise.resolve(session({ isNewUser: true, hasPasskey: false }))
  );
  const { flow, adopted, store } = await withPending(verify);
  const outcome = await flow.verifyCode("123456");
  expect(verify).toHaveBeenCalledWith({
    challengeId: "vch_1",
    code: "123456",
  }, { context: { retryRateLimit: false } });
  expect(outcome).toEqual({
    kind: "signedIn",
    arrival: { method: "email", isNewUser: true, hasPasskey: false },
  });
  expect(adopted).toHaveLength(1);
  expect(store.getItem("jl.deviceId")).toBe(DEVICE);
  expect(flow.pending()).toBeUndefined();
  // A new account still has its name to give.
  expect(flow.profileStepPending()).toBe(true);
  flow.profileStepDone();
  expect(flow.profileStepPending()).toBe(false);
});

test("a sign-in is told to the other tabs once the session is kept", async () => {
  const told: unknown[] = [];
  const made = setup({
    email: {
      start: () =>
        Promise.resolve({
          challengeId: "vch_1",
          expiresAt: "2026-12-25T10:10:00Z",
        }),
      verify: () => Promise.resolve(session({ isNewUser: true })),
    },
  }, {
    signedIn: (arrival) => told.push({ arrival, adopted: made.adopted.length }),
  });
  await made.flow.sendCode("ada@example.test");
  expect(told).toEqual([]);
  await made.flow.verifyCode("123456");
  expect(told).toEqual([{
    arrival: { method: "email", isNewUser: true, hasPasskey: false },
    adopted: 1,
  }]);
});

test("a wrong code says how many tries are left", async () => {
  const { flow, adopted } = await withPending(() =>
    Promise.reject(problem("auth.code_invalid", { attemptsLeft: 3 }))
  );
  expect(await flow.verifyCode("000000")).toEqual({
    kind: "wrong",
    attemptsLeft: 3,
  });
  expect(adopted).toHaveLength(0);
  // The code stays pending: the person tries again.
  expect(flow.pending()).toBeDefined();
});

test("an expired code and a limit are their own states", async () => {
  const expired = await withPending(() =>
    Promise.reject(problem("auth.code_expired"))
  );
  expect((await expired.flow.verifyCode("111111")).kind).toBe("expired");
  const limited = await withPending(() =>
    Promise.reject(problem("rate_limit.exceeded"))
  );
  expect((await limited.flow.verifyCode("111111")).kind).toBe("rateLimited");
});

test("no connection is a failure, not a wrong code", async () => {
  const { flow } = await withPending(() =>
    Promise.reject(new NetworkError(new Error("offline")))
  );
  expect(await flow.verifyCode("123456")).toEqual({
    kind: "failed",
    failure: { kind: "network" },
  });
});

test("without a pending code there is nothing to check", async () => {
  const { flow } = setup({});
  expect((await flow.verifyCode("123456")).kind).toBe("expired");
});

test("a new code goes to the same address", async () => {
  const start = vi.fn(() =>
    Promise.resolve({
      challengeId: "vch_2",
      expiresAt: "2026-12-25T10:10:00Z",
    })
  );
  const { flow } = setup({ email: { start } });
  await flow.sendCode("ada@example.test");
  await flow.resend();
  expect(start).toHaveBeenCalledTimes(2);
  expect(flow.pending()?.challengeId).toBe("vch_2");
  flow.forgetPending();
  expect((await flow.resend()).kind).toBe("invalid");
});

test("a link opened where the code was asked for signs in without asking", async () => {
  const { flow } = setup({
    email: {
      start: () =>
        Promise.resolve({
          challengeId: "vch_1",
          expiresAt: "2026-12-25T10:10:00Z",
        }),
      link: ({ token }: { token: string }) =>
        Promise.resolve({ challengeId: token === "same" ? "vch_1" : "vch_9" }),
    },
  });
  await flow.sendCode("ada@example.test");
  expect(await flow.lookUpLink("same")).toEqual({
    kind: "found",
    challengeId: "vch_1",
    sameDevice: true,
  });
  expect(await flow.lookUpLink("other")).toEqual({
    kind: "found",
    challengeId: "vch_9",
    sameDevice: false,
  });
});

test("a link that is used or old is reported", async () => {
  const { flow } = setup({
    email: { link: () => Promise.reject(problem("auth.link_invalid")) },
  });
  const outcome = await flow.lookUpLink("old");
  expect(outcome).toMatchObject({ kind: "failed" });
});

test("the link's token is sent with its challenge", async () => {
  const verify = vi.fn(() => Promise.resolve(session()));
  const { flow, adopted } = setup({ email: { verify } });
  const outcome = await flow.verifyLink("vch_1", "tok");
  expect(verify).toHaveBeenCalledWith({
    challengeId: "vch_1",
    linkToken: "tok",
  });
  expect(outcome.kind).toBe("signedIn");
  expect(adopted).toHaveLength(1);
});

test("a passkey signs in with the options and answer of the ceremony", async () => {
  const authenticate = vi.fn(() => Promise.resolve(session()));
  const get = vi.fn(() => Promise.resolve({ id: "asserted" }));
  const { flow } = setup({
    passkey: {
      authenticateOptions: () =>
        Promise.resolve({ challengeId: "pch_1", options: { challenge: "c" } }),
      authenticate,
    },
  }, { passkeys: passkeys({ get }) });
  const outcome = await flow.signInWithPasskey("modal");
  expect(get).toHaveBeenCalledWith({ challenge: "c" }, "modal");
  expect(authenticate).toHaveBeenCalledWith({
    challengeId: "pch_1",
    response: { id: "asserted" },
  });
  expect(outcome).toMatchObject({
    kind: "signedIn",
    arrival: { method: "passkey" },
  });
});

test("a ceremony that the person closes is not an error", async () => {
  const { flow } = setup({
    passkey: {
      authenticateOptions: () =>
        Promise.resolve({ challengeId: "pch_1", options: {} }),
    },
  }, {
    passkeys: passkeys({
      get: () => Promise.reject(new PasskeyFailure("cancelled")),
    }),
  });
  expect(await flow.signInWithPasskey("modal")).toEqual({ kind: "cancelled" });
});

test("a device without passkeys does not call the api", async () => {
  const authenticateOptions = vi.fn();
  const { flow } = setup({ passkey: { authenticateOptions } }, {
    passkeys: passkeys({ supported: () => false }),
  });
  expect(await flow.signInWithPasskey("modal")).toEqual({
    kind: "unsupported",
  });
  expect(await flow.createPasskey()).toBe("unsupported");
  expect(authenticateOptions).not.toHaveBeenCalled();
});

test("making a passkey registers what the authenticator made", async () => {
  const register = vi.fn(() => Promise.resolve({}));
  const create = vi.fn(() => Promise.resolve({ id: "created" }));
  const { flow } = setup({
    passkey: {
      registerOptions: () =>
        Promise.resolve({ challengeId: "pch_2", options: { rp: {} } }),
      register,
    },
  }, { passkeys: passkeys({ create }) });
  expect(await flow.createPasskey()).toBe("success");
  expect(create).toHaveBeenCalledWith({ rp: {} });
  expect(register).toHaveBeenCalledWith({
    challengeId: "pch_2",
    response: { id: "created" },
  });
});

test("cancelling and failing the creation are told apart", async () => {
  const options = {
    registerOptions: () =>
      Promise.resolve({ challengeId: "pch_2", options: {} }),
  };
  const cancelled = setup({ passkey: options }, {
    passkeys: passkeys({
      create: () => Promise.reject(new PasskeyFailure("cancelled")),
    }),
  });
  expect(await cancelled.flow.createPasskey()).toBe("cancelled");
  const failed = setup({
    passkey: {
      ...options,
      register: () => Promise.reject(problem("auth.passkey_invalid")),
    },
  });
  expect(await failed.flow.createPasskey()).toBe("error");
});

function social(
  start: (
    provider: "apple" | "google",
    nonce: string,
    hash: string,
  ) => Promise<SocialCredential | "redirected">,
): SocialDriver {
  return { providers: () => ["apple", "google"], start };
}

test("Apple gets the hash of the server's nonce and sends its code back", async () => {
  const apple = vi.fn(() => Promise.resolve(session({ isNewUser: true })));
  const start = vi.fn(() =>
    Promise.resolve({ idToken: "tok", authorizationCode: "code" })
  );
  const { flow } = setup({
    socialNonce: () =>
      Promise.resolve({ nonce: "abc", expiresAt: "2026-12-25T10:05:00Z" }),
    apple,
  }, { social: social(start) });
  const outcome = await flow.signInWithSocial("apple");
  // SHA-256 of "abc" as hex.
  const hash =
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
  expect(start).toHaveBeenCalledWith("apple", "abc", hash);
  expect(apple).toHaveBeenCalledWith({
    idToken: "tok",
    nonce: "abc",
    authorizationCode: "code",
    locale: "en",
  });
  expect(outcome).toMatchObject({
    kind: "signedIn",
    arrival: { method: "apple", isNewUser: true },
  });
});

test("Google is sent without an authorization code", async () => {
  const google = vi.fn(() => Promise.resolve(session()));
  const { flow } = setup({
    socialNonce: () =>
      Promise.resolve({ nonce: "n", expiresAt: "2026-12-25T10:05:00Z" }),
    google,
  }, {
    social: social(() =>
      Promise.resolve({ idToken: "tok", authorizationCode: "ignored" })
    ),
  });
  await flow.signInWithSocial("google");
  expect(google).toHaveBeenCalledWith({
    idToken: "tok",
    nonce: "n",
    locale: "en",
  });
});

test("an account without a verified email is not kept", async () => {
  const { flow, signOut } = setup({
    socialNonce: () =>
      Promise.resolve({ nonce: "n", expiresAt: "2026-12-25T10:05:00Z" }),
    google: () => Promise.resolve(session({ emailVerified: false })),
  }, { social: social(() => Promise.resolve({ idToken: "tok" })) });
  expect(await flow.signInWithSocial("google")).toEqual({ kind: "noEmail" });
  expect(signOut).toHaveBeenCalled();
});

test("a trip to the provider leaves the page", async () => {
  const { flow } = setup({
    socialNonce: () =>
      Promise.resolve({ nonce: "n", expiresAt: "2026-12-25T10:05:00Z" }),
  }, { social: social(() => Promise.resolve("redirected")) });
  expect(await flow.signInWithSocial("apple")).toEqual({
    kind: "redirected",
  });
});

test("the way back checks the state it saved before the trip", async () => {
  const google = vi.fn(() => Promise.resolve(session()));
  const { flow } = setup({ google });
  const store = memoryStore();
  const pending = {
    provider: "google" as const,
    nonce: "n",
    state: "s1",
    startedAt: NOW.toString(),
  };

  savePending(pending, store);
  expect(
    (await flow.completeRedirect("#id_token=t&state=other", NOW, store)).kind,
  ).toBe("failed");
  expect(google).not.toHaveBeenCalled();

  savePending(pending, store);
  const outcome = await flow.completeRedirect(
    "#id_token=t&state=s1&code=c",
    NOW,
    store,
  );
  expect(outcome.kind).toBe("signedIn");
  expect(google).toHaveBeenCalledWith({
    idToken: "t",
    nonce: "n",
    locale: "en",
  });
  // The record is used once.
  expect(
    (await flow.completeRedirect("#id_token=t&state=s1", NOW, store)).kind,
  ).toBe("failed");
});

test("a callback with no record or no token fails", async () => {
  const { flow } = setup({});
  const store = memoryStore();
  expect((await flow.completeRedirect("", NOW, store)).kind).toBe("failed");
});

test("the next screen follows the arrival", () => {
  const back = () => "/rooms/r1";
  expect(
    pathAfterSignIn(
      { method: "email", isNewUser: true, hasPasskey: false },
      back,
    ),
  ).toBe("/sign-in/passkey");
  expect(
    pathAfterSignIn(
      { method: "google", isNewUser: true, hasPasskey: false },
      back,
    ),
  ).toBe("/sign-in/profile");
  expect(
    pathAfterSignIn(
      { method: "passkey", isNewUser: false, hasPasskey: true },
      back,
    ),
  ).toBe("/rooms/r1");
  expect(
    pathAfterSignIn(
      { method: "email", isNewUser: false, hasPasskey: false },
      () => undefined,
    ),
  ).toBe("/");
  expect(pathAfterPasskey(true, back)).toBe("/sign-in/profile");
  expect(pathAfterPasskey(false, back)).toBe("/rooms/r1");
});

test("the return route is only taken when onboarding is over", () => {
  const taken = vi.fn(() => "/x");
  pathAfterSignIn(
    { method: "email", isNewUser: true, hasPasskey: false },
    taken,
  );
  expect(taken).not.toHaveBeenCalled();
});

test("the name of an ID token prefills the profile step", () => {
  const body = btoa(JSON.stringify({ name: "Ada Lovelace" })).replaceAll(
    "=",
    "",
  );
  expect(nameOfIdToken(`h.${body}.s`)).toBe("Ada Lovelace");
  expect(nameOfIdToken("garbage")).toBeUndefined();
});

test("failures become catalog keys, with a fallback for codes without text", () => {
  const has = (key: string) =>
    key === "error.auth.code_invalid" ||
    key === "error.offline.needs_connection";
  expect(
    failureMessage(failureOf(problem("auth.code_invalid")), has),
  ).toEqual({ key: "error.auth.code_invalid" });
  expect(
    failureMessage(failureOf(problem("auth.nothing_here")), has),
  ).toEqual({ key: "error.web.unknown.body" });
  expect(
    failureMessage(failureOf(new NetworkError(new Error("x"))), has),
  ).toEqual({ key: "error.offline.needs_connection" });
  expect(failureMessage(failureOf(new Error("x")), has)).toEqual({
    key: "error.web.unknown.body",
  });
});

test("the code is only sent with a proof that answers the challenge", async () => {
  const challenge = vi.fn(() =>
    Promise.resolve({
      challenge: "chal-1",
      difficulty: 7,
      expiresAt: "2026-12-25T10:02:00Z",
    })
  );
  const start = vi.fn((_input: unknown) =>
    Promise.resolve({
      challengeId: "vch_1",
      expiresAt: "2026-12-25T10:10:00Z",
    })
  );
  const prove = vi.fn(({ challenge }: { challenge: string }) =>
    Promise.resolve({ kind: "pow" as const, challenge, answer: "42" })
  );
  const { flow } = setup({ email: { challenge, start } }, { prove });
  expect((await flow.sendCode("ada@example.test")).kind).toBe("sent");
  expect(prove).toHaveBeenCalledWith({ challenge: "chal-1", difficulty: 7 });
  expect(start.mock.calls[0]![0]).toMatchObject({
    proof: { kind: "pow", challenge: "chal-1", answer: "42" },
  });
});
