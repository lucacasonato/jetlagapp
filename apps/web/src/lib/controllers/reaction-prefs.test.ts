import type { PrefsStorage } from "@jetlag/ui";
import { expect, test } from "vitest";
import {
  linkReactionPrefs,
  prefsStorage,
  REACTION_PREFS_KEY,
} from "./reaction-prefs.ts";

/** A `Storage` in memory. */
function memory(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key) => map.get(key) ?? null,
    key: (index) => [...map.keys()][index] ?? null,
    removeItem: (key) => void map.delete(key),
    setItem: (key, value) => void map.set(key, value),
  };
}

test("each user has their own key on the device", () => {
  const storage = memory();
  prefsStorage(storage, "ada").write('{"tone":2}');
  expect(storage.getItem(`${REACTION_PREFS_KEY}.ada`)).toBe('{"tone":2}');
  expect(prefsStorage(storage, "ada").read()).toBe('{"tone":2}');
  expect(prefsStorage(storage, "ben").read()).toBeNull();
  expect(prefsStorage(undefined, "ada").read()).toBeUndefined();
});

test("the store gets the user's storage once the profile is known", async () => {
  const storage = memory();
  storage.setItem(`${REACTION_PREFS_KEY}.ada`, "saved");
  const used: PrefsStorage[] = [];
  await linkReactionPrefs(
    { profile: () => Promise.resolve({ userId: "ada" }) },
    storage,
    (s) => used.push(s),
  );
  expect(used.map((s) => s.read())).toEqual(["saved"]);

  await linkReactionPrefs(
    { profile: () => Promise.reject(new Error("offline")) },
    storage,
    (s) => used.push(s),
  );
  expect(used).toHaveLength(1);
});
