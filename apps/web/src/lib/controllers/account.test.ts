import { BridgeError } from "@jetlag/bridge";
import type { Api } from "@jetlag/client";
import { WebAuthnError } from "@simplewebauthn/browser";
import { afterEach, expect, test, vi } from "vitest";
import { Account, checkName, NAME_MAX } from "./account.ts";
import {
  canRunCeremony,
  classifyCeremonyError,
  PasskeyFailure,
} from "./passkeys.ts";

function fakeApi(
  get: () => Promise<unknown>,
  update: (input: unknown) => Promise<unknown> = () => Promise.resolve({}),
): Pick<Api, "me"> {
  return { me: { get, update } } as unknown as Pick<Api, "me">;
}

const profile = (displayName: string | null) => ({
  userId: "u1",
  displayName,
  avatarMediaId: null,
  locale: "en",
  defaultUnits: "metric",
  emailVerified: true,
  email: "ada@example.test",
  createdAt: "2026-12-25T10:00:00Z",
});

test("a name is trimmed and checked as the api does", () => {
  expect(checkName("Ada")).toBe("ok");
  expect(checkName("  Ada  ")).toBe("ok");
  expect(checkName("")).toBe("empty");
  expect(checkName("   ")).toBe("empty");
  expect(checkName("a\u0007b")).toBe("empty");
  expect(checkName("a".repeat(NAME_MAX))).toBe("ok");
  expect(checkName("a".repeat(NAME_MAX + 1))).toBe("tooLong");
  // Characters count, not UTF-16 units.
  expect(checkName("\u{1F9ED}".repeat(NAME_MAX))).toBe("ok");
});

test("the units preference is read with the profile, saved, and forgotten on sign-out", async () => {
  const update = vi.fn((input: unknown) =>
    Promise.resolve({
      ...profile("Ada"),
      defaultUnits: (input as { defaultUnits: string }).defaultUnits,
    })
  );
  const account = new Account(
    fakeApi(() => Promise.resolve(profile("Ada")), update),
  );
  const heard: unknown[] = [];
  account.onUnits((units) => heard.push(units));
  // Not read yet: the device's measurement system applies.
  expect(account.units).toBeUndefined();
  await account.profile();
  expect(account.units).toBe("metric");
  await account.saveUnits("imperial");
  expect(update).toHaveBeenCalledWith({ defaultUnits: "imperial" });
  expect(account.units).toBe("imperial");
  account.clear();
  expect(account.units).toBeUndefined();
  expect(heard).toEqual(["metric", "imperial", undefined]);
});

test("the admin state is read once, kept until sign-out, and not kept when it fails", async () => {
  const admin = vi.fn()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue({ admin: true });
  const account = new Account(
    { me: { admin } } as unknown as Pick<Api, "me">,
  );
  await expect(account.isAdmin()).rejects.toThrow("offline");
  expect(await account.isAdmin()).toBe(true);
  expect(await account.isAdmin()).toBe(true);
  expect(admin).toHaveBeenCalledTimes(2);
  account.clear();
  await account.isAdmin();
  expect(admin).toHaveBeenCalledTimes(3);
});

test("the profile is read once and kept", async () => {
  const get = vi.fn(() => Promise.resolve(profile(null)));
  const account = new Account(fakeApi(get));
  await account.profile();
  await account.profile();
  expect(get).toHaveBeenCalledTimes(1);
  account.clear();
  await account.profile();
  expect(get).toHaveBeenCalledTimes(2);
});

test("a failed read is not kept", async () => {
  const get = vi.fn()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce(profile("Ada"));
  const account = new Account(fakeApi(get));
  await expect(account.profile()).rejects.toThrow("offline");
  expect((await account.profile()).displayName).toBe("Ada");
});

test("saving the name sends it trimmed and replaces the copy", async () => {
  const update = vi.fn(() => Promise.resolve(profile("Ada")));
  const get = vi.fn(() => Promise.resolve(profile(null)));
  const account = new Account(fakeApi(get, update));
  await account.profile();
  await account.saveName("  Ada ");
  expect(update).toHaveBeenCalledWith({ displayName: "Ada" });
  expect((await account.profile()).displayName).toBe("Ada");
  expect(get).toHaveBeenCalledTimes(1);
});

test("a closed or timed out ceremony is a cancel, anything else an error", () => {
  const notAllowed = new DOMException("no", "NotAllowedError");
  expect(classifyCeremonyError(notAllowed).kind).toBe("cancelled");
  expect(classifyCeremonyError(new DOMException("x", "AbortError")).kind)
    .toBe("cancelled");
  const aborted = new WebAuthnError({
    message: "aborted",
    code: "ERROR_CEREMONY_ABORTED",
    cause: new Error("x"),
  });
  expect(classifyCeremonyError(aborted).kind).toBe("cancelled");
  const wrapped = new WebAuthnError({
    message: "x",
    code: "ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY",
    cause: notAllowed,
  });
  expect(classifyCeremonyError(wrapped).kind).toBe("cancelled");
  const other = new WebAuthnError({
    message: "x",
    code: "ERROR_INVALID_RP_ID",
    cause: new Error("x"),
  });
  expect(classifyCeremonyError(other).kind).toBe("error");
  expect(classifyCeremonyError(new Error("boom")).kind).toBe("error");
  const failure = new PasskeyFailure("unsupported");
  expect(classifyCeremonyError(failure)).toBe(failure);
});

test("a bridge error maps like the browser's", () => {
  expect(
    classifyCeremonyError(new BridgeError("cancelled", "passkey cancelled"))
      .kind,
  ).toBe("cancelled");
  expect(
    classifyCeremonyError(new BridgeError("unsupported", "no")).kind,
  ).toBe("unsupported");
  expect(
    classifyCeremonyError(new BridgeError("failed", "x")).kind,
  ).toBe("error");
});

afterEach(() => vi.unstubAllGlobals());

test("a browser with PublicKeyCredential but no credentials container cannot run a ceremony", () => {
  // WebKit on Linux: the class exists, `navigator.credentials` does not.
  vi.stubGlobal("PublicKeyCredential", function PublicKeyCredential() {});
  vi.stubGlobal("navigator", {});
  expect(canRunCeremony()).toBe(false);
  vi.stubGlobal("navigator", { credentials: { create() {} } });
  expect(canRunCeremony()).toBe(true);
});
