// What each piece of per-account state does when the account changes
// (`UserScope`, `app.ts`): nothing it read for the last account is used, kept
// or answered to the next one.
import type { Api } from "@jetlag/client";
import { expect, test, vi } from "vitest";
import { Account } from "./account.ts";
import { type MediaApi, MediaService } from "./media-service.ts";
import { forgetReturn, peekReturn, saveReturn } from "./return-to.ts";
import { SignInFlow } from "./sign-in.ts";
import { accessedMaps } from "./stations.ts";
import { StepUp } from "./step-up.ts";
import { forgetInvites, INVITE_KEY } from "./user-storage.ts";
import { UserScope } from "./user-scope.ts";

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const profile = (userId: string, displayName: string) => ({
  userId,
  displayName,
  avatarMediaId: null,
  locale: "en",
  defaultUnits: "metric",
  emailVerified: true,
  email: `${displayName}@example.test`,
  createdAt: "2026-12-25T10:00:00Z",
});

// -- the profile --------------------------------------------------------------

test("a profile read for the last account is not the next one's, and its failure does not cancel theirs", async () => {
  const reads = [deferred<unknown>(), deferred<unknown>()];
  let n = 0;
  const account = new Account(
    { me: { get: () => reads[n++]!.promise } } as unknown as Pick<Api, "me">,
  );
  const first = account.profile();
  account.clear();
  const second = account.profile();
  expect(n).toBe(2);

  reads[0]!.reject(new Error("401"));
  await expect(first).rejects.toThrow("401");
  // The failed read of the last account left the next one's in place.
  expect(account.profile()).toBe(second);
  reads[1]!.resolve(profile("usr_b", "Bea"));
  expect((await second).userId).toBe("usr_b");
});

test("saving a name for the last account does not put its profile in the next one's place", async () => {
  const saved = deferred<unknown>();
  let reads = 0;
  const account = new Account({
    me: {
      get: () => Promise.resolve(profile("usr_b", `Bea${reads++}`)),
      update: () => saved.promise,
    },
  } as unknown as Pick<Api, "me">);
  const saving = account.saveName("Ada");
  account.clear();
  saved.resolve(profile("usr_a", "Ada"));
  await saving;
  expect((await account.profile()).userId).toBe("usr_b");
  expect(reads).toBe(1);
});

// -- the files of messages ------------------------------------------------------

function mediaOf(api: Partial<MediaApi>) {
  const discarded: string[] = [];
  const service = new MediaService({
    api: api as MediaApi,
    bridge: {
      upload: () => Promise.resolve(),
      uploadStatus: () => Promise.reject(new Error("unused")),
      discard: (id: string) => {
        discarded.push(id);
        return Promise.resolve();
      },
    },
    now: () => Temporal.Instant.from("2026-12-23T10:00:00Z"),
  });
  return { service, discarded };
}

const view = (id: string, url: string) => ({
  id,
  status: "ready",
  thumb: { url: `${url}/thumb`, expiresAt: "2026-12-23T10:10:00Z" },
  download: { url, expiresAt: "2026-12-23T10:10:00Z" },
});

test("the addresses of the last account's files are dropped, and one asked for it is not kept", async () => {
  let gets = 0;
  const answers = [
    deferred<unknown>(),
    deferred<unknown>(),
    deferred<unknown>(),
  ];
  const { service } = mediaOf({
    get: (() => answers[gets++]!.promise) as unknown as MediaApi["get"],
  });

  // A file of A's game: asked for, answered, and shown.
  expect(service.download("med_a")).toBeUndefined();
  answers[0]!.resolve(view("med_a", "https://b/a"));
  await settle();
  expect(service.download("med_a")).toBe("https://b/a");

  service.reset();
  // Nothing is shown from before: the address is asked for again.
  expect(service.download("med_a")).toBeUndefined();
  expect(gets).toBe(2);

  // An answer that was on its way when the account changed comes to nothing.
  service.reset();
  answers[1]!.resolve(view("med_a", "https://b/late"));
  await settle();
  expect(service.download("med_a")).toBeUndefined();
});

test("a picture held for sending is let go of with its object URL, and the shell's copy is discarded", () => {
  const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  const create = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:a");
  try {
    const { service, discarded } = mediaOf({});
    const file = {
      id: "page-1",
      kind: "image",
      mime: "image/jpeg",
      bytes: 3,
      sha256: "a".repeat(64),
    } as never;
    service.rememberHeld(file, new Blob(["a"]), new Blob(["b"]));
    service.remember({ ...(file as object), id: "shell-1" } as never);
    // The first look makes the address; the next one has it.
    service.thumb("page-1");
    expect(service.thumb("page-1")).toBe("blob:a");

    service.reset();
    expect(revoke).toHaveBeenCalledWith("blob:a");
    expect(discarded).toEqual(["shell-1"]);
    expect(service.has("page-1")).toBe(false);
    expect(service.has("shell-1")).toBe(false);
  } finally {
    revoke.mockRestore();
    create.mockRestore();
  }
});

// -- the map links ----------------------------------------------------------------

test("a map link granted to the last account is not used for the next one", async () => {
  const access = vi.fn((input: { versionId: string }) =>
    Promise.resolve({
      versionId: input.versionId,
      expiresAt: "2026-12-23T11:00:00Z",
      manifest: { url: "https://m/manifest.json", sha256: "0".repeat(64) },
      files: [{ path: "base.pmtiles", url: "https://m/base", role: "basemap" }],
    })
  );
  const maps = accessedMaps({
    access: access as never,
    apiBase: "https://api",
    now: () => Temporal.Instant.from("2026-12-23T10:00:00Z"),
    fetch: (() =>
      Promise.resolve(
        new Response(
          JSON.stringify({ files: [{ role: "basemap", maxZoom: 12 }] }),
        ),
      )) as unknown as typeof fetch,
  });
  await maps.basemap("ver_1", "room_a");
  await maps.basemap("ver_1", "room_a");
  expect(access).toHaveBeenCalledTimes(1);

  maps.reset();
  await maps.basemap("ver_1", "room_b");
  expect(access).toHaveBeenCalledTimes(2);
  expect(access).toHaveBeenLastCalledWith({
    versionId: "ver_1",
    roomId: "room_b",
  });
});

// -- sign-in and the tab's storage --------------------------------------------------

function memoryStore() {
  const map = new Map<string, string>();
  return {
    map,
    get length() {
      return map.size;
    },
    key: (index: number) => [...map.keys()][index] ?? null,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
  };
}

test("a code asked for and a profile step not finished belong to the person who left; the device's id stays", () => {
  const store = memoryStore();
  store.setItem("jl.signIn.pending", "{}");
  store.setItem("jl.onboarding", "profile");
  store.setItem("jl.deviceId", "dev_1");
  const flow = new SignInFlow({ store } as never);
  expect(flow.profileStepPending()).toBe(true);
  flow.reset();
  expect(flow.profileStepPending()).toBe(false);
  expect([...store.map.keys()]).toEqual(["jl.deviceId"]);
});

test("a saved way back and the invites a tab kept are dropped, and nothing else", () => {
  const store = memoryStore();
  const now = Temporal.Instant.from("2026-12-23T10:00:00Z");
  saveReturn("/games/game_a", now, store);
  expect(peekReturn(now, store)).toBe("/games/game_a");
  forgetReturn(store);
  expect(peekReturn(now, store)).toBeUndefined();

  store.setItem(`${INVITE_KEY}room_a`, "{}");
  store.setItem(`${INVITE_KEY}room_b`, "{}");
  store.setItem("jl.social", "{}");
  forgetInvites(store);
  expect([...store.map.keys()]).toEqual(["jl.social"]);
  // No storage, or storage that throws, is nothing to drop.
  forgetInvites(undefined);
  forgetReturn(undefined);
});

test("a passkey ceremony of the last account is stopped", () => {
  const cancel = vi.fn();
  const stepUp = new StepUp({
    passkeys: { cancel },
  } as never);
  stepUp.reset();
  expect(cancel).toHaveBeenCalledTimes(1);
});

// -- all of it together -----------------------------------------------------------

test("a switch from one account to another lets go of every piece before the next is known", async () => {
  const scope = new UserScope({ identity: "usr_a" });
  const get = vi.fn(() => Promise.resolve(profile("usr_a", "Ada")));
  const account = new Account(
    { me: { get } } as unknown as Pick<Api, "me">,
  );
  await account.profile();
  const heard: string[] = [];
  scope.register("account", () => account.clear());
  scope.register("rest", () => void heard.push("rest"));

  scope.observe("usr_b");
  expect(heard).toEqual(["rest"]);
  // The profile was dropped by the same call: the next read goes to the api.
  await account.profile();
  expect(get).toHaveBeenCalledTimes(2);
});
