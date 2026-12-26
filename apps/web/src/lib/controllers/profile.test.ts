import { expect, test, vi } from "vitest";
import { AppearanceSetting } from "./appearance.ts";
import { deviceRows, nameProblem } from "./profile.ts";
import { signOutAndLeave } from "./sign-out.ts";

function device(
  id: string,
  over: Record<string, unknown> = {},
): Parameters<typeof deviceRows>[0][number] {
  return {
    deviceId: id,
    platform: "web",
    nativeBuild: null,
    signedInAt: "2026-12-01T10:00:00Z",
    lastSeenAt: null,
    pushRegistered: false,
    current: false,
    ...over,
  } as never;
}

const NOW = Temporal.Instant.from("2026-12-21T10:00:00Z");

test("this device comes first, then the most recently seen", () => {
  const rows = deviceRows([
    device("old", { lastSeenAt: "2026-12-02T10:00:00Z", platform: "ios" }),
    device("new", { lastSeenAt: "2026-12-20T10:00:00Z", platform: "android" }),
    device("here", { current: true, lastSeenAt: "2026-12-10T10:00:00Z" }),
  ], NOW);
  expect(rows.map((row) => row.id)).toEqual(["here", "new", "old"]);
  expect(rows[0]?.current).toBe(true);
  expect(rows[1]?.title).toEqual({ key: "profile.platform.android" });
});

test("a device says when it was last active", () => {
  const [here, minutes, hours, never] = deviceRows([
    device("a", { current: true }),
    device("b", { lastSeenAt: "2026-12-21T09:58:00Z" }),
    device("c", { lastSeenAt: "2026-12-21T07:30:00Z" }),
    device("d"),
  ], NOW).sort((x, y) => x.id.localeCompare(y.id));
  expect(here?.activity).toEqual({ key: "profile.account.deviceNow" });
  expect(minutes?.activity).toEqual({ key: "profile.account.deviceNow" });
  expect(hours?.activity).toMatchObject({
    key: "profile.account.deviceAgo",
  });
  const ago =
    (hours?.activity as unknown as { params: { ago: Temporal.Duration } })
      .params.ago;
  expect(ago.hours).toBe(2);
  expect(ago.minutes).toBe(30);
  expect(never?.activity).toEqual({ key: "profile.account.deviceNever" });
});

test("the words for a name that failed the check", () => {
  expect(nameProblem("empty", 50)).toEqual({ key: "onboarding.profile.empty" });
  expect(nameProblem("tooLong", 50)).toEqual({
    key: "onboarding.profile.tooLong",
    params: { max: 50 },
  });
});

test("the appearance is read from storage, saved and announced", () => {
  const data = new Map<string, string>([["jl.appearance", "dark"]]);
  const store = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
  const setting = new AppearanceSetting(store);
  expect(setting.value).toBe("dark");

  const heard = vi.fn();
  const stop = setting.onChange(heard);
  setting.set("light");
  setting.set("light");
  expect(heard).toHaveBeenCalledTimes(1);
  expect(heard).toHaveBeenCalledWith("light");
  expect(data.get("jl.appearance")).toBe("light");
  stop();
  setting.set("system");
  expect(heard).toHaveBeenCalledTimes(1);
});

test("a stored value that is not an appearance, or no storage, means the system's", () => {
  expect(
    new AppearanceSetting({ getItem: () => "sunlight", setItem: () => {} })
      .value,
  ).toBe("system");
  expect(new AppearanceSetting(undefined).value).toBe("system");
  const blocked = {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("blocked");
    },
  };
  const setting = new AppearanceSetting(blocked);
  expect(setting.value).toBe("system");
  setting.set("dark");
  expect(setting.value).toBe("dark");
});

test("signing out ends the session, drops the profile and goes to Welcome", async () => {
  const calls: string[] = [];
  await signOutAndLeave({
    http: { signOut: () => Promise.resolve(void calls.push("signOut")) },
    account: { clear: () => void calls.push("clear") },
  } as never, (path) => void calls.push(`go ${path}`));
  expect(calls).toEqual(["signOut", "clear", "go /welcome"]);
});
