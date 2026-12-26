import type { PrimerKind, PrimerState } from "@jetlag/ui";
import { expect, test, vi } from "vitest";
import { type PermissionBackend, Primers } from "./primers.ts";
import { type BrowserEnv, webBackend } from "./web-permissions.ts";

function backend(
  status: PrimerState,
  requested: PrimerState,
  openSettings?: PermissionBackend["openSettings"],
): PermissionBackend {
  return {
    status: () => Promise.resolve(status),
    request: () => Promise.resolve(requested),
    ...(openSettings === undefined ? {} : { openSettings }),
  };
}

test("a permission that is already granted shows no sheet", async () => {
  const primers = new Primers(backend("granted", "granted"), "web");
  expect(await primers.ask("notifications")).toBe("granted");
  expect(primers.open).toBeUndefined();
});

test("the sheet shows first, and the system prompt comes on Continue", async () => {
  const request = vi.fn(() => Promise.resolve<PrimerState>("granted"));
  const primers = new Primers(
    { status: () => Promise.resolve("notAsked"), request },
    "web",
  );
  const changes = vi.fn();
  primers.onChange(changes);

  const answer = primers.ask("locationWhileUsing");
  await Promise.resolve();
  await Promise.resolve();
  expect(primers.open).toEqual({
    kind: "locationWhileUsing",
    state: "notAsked",
    asking: false,
  });
  expect(request).not.toHaveBeenCalled();

  await primers.continue();
  expect(request).toHaveBeenCalledWith("locationWhileUsing");
  expect(await answer).toBe("granted");
  expect(primers.open).toBeUndefined();
  expect(changes).toHaveBeenCalled();
});

test("Not now is always there and answers skipped", async () => {
  const primers = new Primers(backend("notAsked", "granted"), "web");
  const answer = primers.ask("notifications");
  await Promise.resolve();
  await Promise.resolve();
  primers.skip();
  expect(await answer).toBe("skipped");
  expect(primers.open).toBeUndefined();
});

test("a refusal keeps the sheet open to explain, and closing answers denied", async () => {
  const primers = new Primers(backend("notAsked", "denied"), "web");
  const answer = primers.ask("camera");
  await Promise.resolve();
  await Promise.resolve();
  await primers.continue();
  expect(primers.open).toEqual({
    kind: "camera",
    state: "denied",
    asking: false,
  });
  primers.skip();
  expect(await answer).toBe("denied");
});

test("a denied permission is explained without asking again", async () => {
  const request = vi.fn();
  const primers = new Primers(
    { status: () => Promise.resolve("denied"), request },
    "web",
  );
  const answer = primers.ask("notifications");
  await Promise.resolve();
  await Promise.resolve();
  expect(primers.open?.state).toBe("denied");
  expect(primers.canOpenSettings).toBe(false);
  primers.skip();
  expect(await answer).toBe("denied");
  expect(request).not.toHaveBeenCalled();
});

test("settings are offered where the platform has them", async () => {
  const open = vi.fn(() => Promise.resolve());
  const primers = new Primers(backend("denied", "denied", open), "ios");
  const answer = primers.ask("locationWhileUsing");
  await Promise.resolve();
  await Promise.resolve();
  expect(primers.canOpenSettings).toBe(true);
  await primers.openSettings();
  expect(open).toHaveBeenCalledWith("locationWhileUsing");
  primers.skip();
  await answer;
});

test("the run explainer has no prompt: Got it ends it", async () => {
  const request = vi.fn();
  const status = vi.fn();
  const primers = new Primers({ status, request }, "ios");
  const answer = primers.ask("locationRun");
  await Promise.resolve();
  await Promise.resolve();
  expect(primers.open?.state).toBe("notAsked");
  await primers.continue();
  expect(await answer).toBe("acknowledged");
  expect(request).not.toHaveBeenCalled();
  expect(status).not.toHaveBeenCalled();
});

test("a second ask while one is open waits for the same answer", async () => {
  const primers = new Primers(backend("notAsked", "granted"), "web");
  const first = primers.ask("notifications");
  const second = primers.ask("camera");
  await Promise.resolve();
  await Promise.resolve();
  expect(primers.open?.kind).toBe("notifications");
  primers.skip();
  expect(await first).toBe("skipped");
  expect(await second).toBe("skipped");
});

test("a request that throws counts as denied", async () => {
  const primers = new Primers({
    status: () => Promise.resolve("notAsked"),
    request: () => Promise.reject(new Error("blocked")),
  }, "web");
  const answer = primers.ask("camera");
  await Promise.resolve();
  await Promise.resolve();
  await primers.continue();
  expect(primers.open?.state).toBe("denied");
  primers.skip();
  expect(await answer).toBe("denied");
});

function env(over: Partial<BrowserEnv>): BrowserEnv {
  return over;
}

test("the web backend reads notifications from the Notification API", async () => {
  const requestPermission = vi.fn(() => Promise.resolve("granted" as const));
  const web = webBackend(env({
    notification: { permission: "default", requestPermission },
  }));
  expect(await web.status("notifications")).toBe("notAsked");
  expect(await web.request("notifications")).toBe("granted");
  expect(
    await webBackend(env({
      notification: { permission: "denied", requestPermission },
    })).status("notifications"),
  ).toBe("denied");
  expect(await webBackend(env({})).status("notifications")).toBe("denied");
});

test("the web backend asks the browser for a position and reads the answer", async () => {
  let state = "prompt";
  const web = webBackend(env({
    query: () => Promise.resolve({ state }),
    locate: () => {
      state = "granted";
      return Promise.resolve();
    },
  }));
  expect(await web.status("locationWhileUsing")).toBe("notAsked");
  expect(await web.request("locationWhileUsing")).toBe("granted");
});

test("a browser that cannot say counts as not asked, and a refusal as denied", async () => {
  const unknown = webBackend(env({
    query: () => Promise.reject(new TypeError("no camera name")),
  }));
  expect(await unknown.status("camera")).toBe("notAsked");
  const refused = webBackend(env({
    query: () => Promise.resolve({ state: "denied" }),
    openCamera: () => Promise.reject(new Error("NotAllowedError")),
  }));
  expect(await refused.request("camera")).toBe("denied");
});

test("installing needs the browser's prompt", async () => {
  const kind: PrimerKind = "pwaInstall";
  expect(await webBackend(env({})).request(kind)).toBe("denied");
  const web = webBackend(env({
    installPrompt: () => ({
      prompt: () => Promise.resolve(),
      userChoice: Promise.resolve({ outcome: "accepted" as const }),
    }),
    standalone: () => false,
  }));
  expect(await web.status(kind)).toBe("notAsked");
  expect(await web.request(kind)).toBe("granted");
  expect(
    await webBackend(env({ standalone: () => true })).status(kind),
  ).toBe("granted");
});
