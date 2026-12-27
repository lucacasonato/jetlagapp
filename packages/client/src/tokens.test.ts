import { describe, expect, it } from "vitest";
import {
  type SecureStrings,
  secureTokenStore,
  SESSION_KEY,
  type StoredSession,
} from "./tokens.ts";

/** A secure store backed by a map, as the shells' Keychain or Keystore. */
function strings(): SecureStrings & { values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    get: (key) => Promise.resolve(values.get(key) ?? null),
    set: (key, value) => {
      values.set(key, value);
      return Promise.resolve();
    },
    delete: (key) => {
      values.delete(key);
      return Promise.resolve();
    },
  };
}

const session: StoredSession = {
  userId: "019b0000-0000-7000-8000-000000000001",
  deviceId: "019b0000-0000-7000-8000-000000000002",
  accessToken: "access",
  accessExpiresAt: "2026-12-27T10:15:00.000Z",
  refreshToken: "refresh",
  refreshExpiresAt: "2027-01-26T10:00:00.000Z",
};

describe("secureTokenStore", () => {
  it("starts signed out", async () => {
    expect(await secureTokenStore(strings()).load()).toBeNull();
  });

  it("keeps the session under one key, across stores (a relaunch)", async () => {
    const secure = strings();
    await secureTokenStore(secure).save(session);
    expect([...secure.values.keys()]).toEqual([SESSION_KEY]);
    expect(await secureTokenStore(secure).load()).toEqual(session);
  });

  it("keeps the refresh attempt key, so a relaunch retries with it", async () => {
    const secure = strings();
    const pending = { ...session, refreshAttemptKey: "019b-key" };
    await secureTokenStore(secure).save(pending);
    expect(await secureTokenStore(secure).load()).toEqual(pending);
  });

  it("keeps a cookie session's null refresh token", async () => {
    const secure = strings();
    await secureTokenStore(secure).save({ ...session, refreshToken: null });
    expect((await secureTokenStore(secure).load())?.refreshToken).toBeNull();
  });

  it("clear removes the session", async () => {
    const secure = strings();
    const store = secureTokenStore(secure);
    await store.save(session);
    await store.clear();
    expect(secure.values.size).toBe(0);
    expect(await store.load()).toBeNull();
  });

  it("reads a damaged entry as signed out and removes it", async () => {
    for (
      const raw of [
        "not json",
        "null",
        "[]",
        JSON.stringify({ ...session, accessToken: 1 }),
        JSON.stringify({ ...session, refreshToken: undefined }),
        JSON.stringify({ ...session, refreshAttemptKey: 3 }),
      ]
    ) {
      const secure = strings();
      secure.values.set(SESSION_KEY, raw);
      expect(await secureTokenStore(secure).load()).toBeNull();
      expect(secure.values.has(SESSION_KEY)).toBe(false);
    }
  });

  it("drops fields that are not part of a session", async () => {
    const secure = strings();
    secure.values.set(
      SESSION_KEY,
      JSON.stringify({ ...session, extra: "x" }),
    );
    expect(await secureTokenStore(secure).load()).toEqual(session);
  });

  it("waits for the shell before a save resolves", async () => {
    let release!: () => void;
    const secure = strings();
    const slow: SecureStrings = {
      ...secure,
      set: (key, value) =>
        new Promise((resolve) => {
          release = () => {
            secure.values.set(key, value);
            resolve();
          };
        }),
    };
    let done = false;
    const saving = secureTokenStore(slow).save(session).then(() => {
      done = true;
    });
    await Promise.resolve();
    expect(done).toBe(false);
    release();
    await saving;
    expect(secure.values.has(SESSION_KEY)).toBe(true);
  });
});
