import { expect, test, vi } from "vitest";
import { AppearanceSetting, followAppearance } from "./appearance.ts";
import { deviceRows, hereOf, nameProblem } from "./profile.ts";
import { signingOut, signOutAndLeave } from "./sign-out.ts";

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

test("the native chrome gets the setting at boot and on every change", () => {
  const set = vi.fn();
  const setting = new AppearanceSetting(undefined);
  setting.set("dark");
  const stop = followAppearance(
    { capabilities: new Set(["appearance.v1"]), appearance: { set } },
    setting,
  );
  expect(set).toHaveBeenLastCalledWith("dark");
  setting.set("system");
  expect(set).toHaveBeenLastCalledWith("system");
  stop();
  setting.set("light");
  expect(set).toHaveBeenCalledTimes(2);
  // A shell without it, and the web, are left alone.
  const none = vi.fn();
  followAppearance(
    { capabilities: new Set(), appearance: { set: none } },
    setting,
  );
  expect(none).not.toHaveBeenCalled();
});

test("signing out ends the session, drops the profile and goes to Welcome", async () => {
  const calls: string[] = [];
  await signOutAndLeave({
    http: {
      // The session ends here: nothing else may set off for Welcome.
      signOut: () =>
        Promise.resolve(void calls.push(`signOut ${signingOut()}`)),
    },
    account: { clear: () => void calls.push("clear") },
  } as never, (path) => void calls.push(`go ${path}`));
  expect(calls).toEqual(["signOut true", "clear", "go /welcome"]);
});

test("this device is named by its browser and system, the others by their kind", () => {
  const safari =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
  const here = hereOf(safari);
  expect(here).toEqual({ browser: "Safari", os: "macOS" });
  const rows = deviceRows(
    [
      device("a", { current: true }),
      device("b"),
      device("c", { platform: "ios" }),
    ],
    NOW,
    here,
  );
  expect(rows.find((row) => row.id === "a")?.title).toEqual({
    key: "profile.platform.browserOn",
    params: { browser: "Safari", os: "macOS" },
  });
  expect(rows.find((row) => row.id === "b")?.title).toEqual({
    key: "profile.platform.web",
  });
  expect(rows.find((row) => row.id === "c")?.title).toEqual({
    key: "profile.platform.ios",
  });
  // Without a user agent that is known, this device is a web browser too.
  expect(deviceRows([device("a", { current: true })], NOW)[0]?.title).toEqual({
    key: "profile.platform.web",
  });
});

test("browsers and systems are told apart", () => {
  const cases: [string, { browser: string; os: string }][] = [
    [
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
      { browser: "Chrome", os: "Windows" },
    ],
    [
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0",
      { browser: "Edge", os: "Windows" },
    ],
    [
      "Mozilla/5.0 (X11; Linux x86_64; rv:130.0) Gecko/20100101 Firefox/130.0",
      { browser: "Firefox", os: "Linux" },
    ],
    [
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
      { browser: "Safari", os: "iOS" },
    ],
    [
      "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36",
      { browser: "Chrome", os: "Android" },
    ],
  ];
  for (const [agent, expected] of cases) {
    expect(hereOf(agent)).toEqual(expected);
  }
  expect(hereOf("curl/8.0")).toBeUndefined();
});
