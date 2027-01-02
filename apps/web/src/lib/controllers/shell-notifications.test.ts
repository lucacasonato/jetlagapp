import type { NotifPermission, PushRegistration } from "@jetlag/bridge";
import type { PrimerState } from "@jetlag/ui";
import { expect, test, vi } from "vitest";
import { LobbyNotifications, PRIMED_KEY } from "./lobby-notifications.ts";
import { type PermissionBackend, Primers } from "./primers.ts";
import {
  notificationStateOf,
  onForeground,
  PushSync,
  withShellNotifications,
} from "./shell-notifications.ts";

const token: PushRegistration = {
  provider: "fcm",
  token: "t1",
  environment: "sandbox",
};

/** A shell whose permission the test changes, as the system settings would. */
function shell(first: NotifPermission["authorization"]) {
  let authorization = first;
  const register = vi.fn(() => {
    if (authorization === "denied") {
      return Promise.reject(new Error("permissionDenied"));
    }
    if (authorization === "notDetermined") authorization = "granted";
    return Promise.resolve(token);
  });
  return {
    set(next: NotifPermission["authorization"]) {
      authorization = next;
    },
    push: {
      permissionStatus: () =>
        Promise.resolve({ authorization, timeSensitive: false }),
      register,
    },
    register,
  };
}

const web: PermissionBackend = {
  // The web view's own answer in a shell: always "blocked".
  status: () => Promise.resolve("denied"),
  request: () => Promise.resolve("denied"),
};

test("the shell's states map to the primer's: not determined is not denied", () => {
  expect(notificationStateOf("notDetermined")).toBe("notAsked");
  expect(notificationStateOf("denied")).toBe("denied");
  expect(notificationStateOf("granted")).toBe("granted");
});

test("notifications are read from the shell, not from the web view", async () => {
  const s = shell("notDetermined");
  const backend = withShellNotifications(web, { push: s.push });
  expect(await backend.status("notifications")).toBe("notAsked");
  // Other permissions still come from the web backend.
  expect(await backend.status("camera")).toBe("denied");
});

test("the system prompt is the shell's register, and its answer is read back", async () => {
  const s = shell("notDetermined");
  const registered: PushRegistration[] = [];
  const backend = withShellNotifications(web, {
    push: s.push,
    onRegistration: (r) => registered.push(r),
  });
  expect(await backend.request("notifications")).toBe("granted");
  expect(s.register).toHaveBeenCalledTimes(1);
  expect(registered).toEqual([token]);
});

test("a refusal comes back as denied, not as an error", async () => {
  const s = shell("denied");
  const backend = withShellNotifications(web, { push: s.push });
  expect(await backend.request("notifications")).toBe("denied");
});

test("settings open the app's notification settings", async () => {
  const open = vi.fn();
  const s = shell("denied");
  const backend = withShellNotifications(web, {
    push: s.push,
    openSettings: open,
  });
  await backend.openSettings?.("notifications");
  await backend.openSettings?.("locationWhileUsing");
  expect(open.mock.calls).toEqual([["notifications"], ["location"]]);
  expect(withShellNotifications(web, { push: s.push }).openSettings)
    .toBeUndefined();
});

test("the server gets the token once, and again after a reset", async () => {
  const s = shell("granted");
  const send = vi.fn(() => Promise.resolve());
  const sync = new PushSync({ push: s.push, send });
  await sync.sync();
  await sync.sync();
  expect(send).toHaveBeenCalledTimes(1);
  sync.reset();
  await sync.sync();
  expect(send).toHaveBeenCalledTimes(2);
});

test("nothing registers while the permission is missing", async () => {
  const s = shell("notDetermined");
  const send = vi.fn(() => Promise.resolve());
  await new PushSync({ push: s.push, send }).sync();
  expect(s.register).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});

test("a failed send is tried again on the next sync", async () => {
  const s = shell("granted");
  const send = vi.fn()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue(undefined);
  const sync = new PushSync({ push: s.push, send });
  await sync.sync();
  await sync.sync();
  expect(send).toHaveBeenCalledTimes(2);
});

/** Listeners of a fake window and document. */
function fakeEnv() {
  const listeners = new Map<string, Set<() => void>>();
  const target = {
    addEventListener: (type: string, fn: () => void) => {
      (listeners.get(type) ?? listeners.set(type, new Set()).get(type)!).add(
        fn,
      );
    },
    removeEventListener: (type: string, fn: () => void) => {
      listeners.get(type)?.delete(fn);
    },
  };
  const document = { ...target, visibilityState: "hidden" };
  return {
    env: { window: target, document },
    fire(type: string) {
      for (const fn of [...(listeners.get(type) ?? [])]) fn();
    },
    document,
    listeners,
  };
}

test("denied, then allowed in the settings, then the app resumes: enabled, and the token is sent", async () => {
  const s = shell("notDetermined");
  const send = vi.fn(() => Promise.resolve());
  const sync = new PushSync({ push: s.push, send });
  const primers = new Primers(
    withShellNotifications(web, {
      push: s.push,
      openSettings: () => {},
      onRegistration: (r) => void sync.submit(r),
    }),
    "android",
  );
  const lobby = new LobbyNotifications({
    primers,
    sync: () => sync.sync(),
  });
  const seen: string[] = [];
  lobby.onChange((state) => seen.push(state));

  // The lobby opens: the system has not been asked, and the row offers it.
  await lobby.refresh();
  expect(lobby.state).toBe("notAsked");

  // The person refused the system prompt.
  s.set("denied");
  await lobby.refresh();
  expect(lobby.state).toBe("denied");
  expect(send).not.toHaveBeenCalled();

  // In the system settings they turn notifications on, and come back.
  const fake = fakeEnv();
  onForeground(fake.env, () => void lobby.refresh());
  s.set("granted");
  fake.document.visibilityState = "visible";
  fake.fire("visibilitychange");
  await vi.waitFor(() => expect(lobby.state).toBe("granted"));
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
  expect(seen).toEqual(["notAsked", "denied", "granted"]);
});

test("coming back to the front only counts when the page is visible", () => {
  const fake = fakeEnv();
  const run = vi.fn();
  const stop = onForeground(fake.env, run);
  fake.fire("visibilitychange");
  expect(run).not.toHaveBeenCalled();
  fake.document.visibilityState = "visible";
  fake.fire("focus");
  fake.fire("pageshow");
  expect(run).toHaveBeenCalledTimes(2);
  stop();
  fake.fire("focus");
  expect(run).toHaveBeenCalledTimes(2);
});

function backendOf(state: PrimerState, request: PrimerState = "granted") {
  let current = state;
  return {
    backend: {
      status: () => Promise.resolve(current),
      request: () => Promise.resolve(current = request),
      openSettings: vi.fn(() => Promise.resolve()),
    } satisfies PermissionBackend,
    set(next: PrimerState) {
      current = next;
    },
  };
}

function memory() {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
}

async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) await Promise.resolve();
}

test("the first lobby shows the primer, then the system prompt on Continue", async () => {
  const { backend } = backendOf("notAsked");
  const primers = new Primers(backend, "android");
  const store = memory();
  const lobby = new LobbyNotifications({ primers, store });
  const arrived = lobby.arrive();
  await settle();
  expect(primers.open?.kind).toBe("notifications");
  await primers.continue();
  await arrived;
  expect(lobby.state).toBe("granted");
  expect(store.getItem(PRIMED_KEY)).toBe("1");
});

test("in a browser the first lobby leaves the primer to the row", async () => {
  const primers = new Primers(backendOf("notAsked").backend, "web");
  const lobby = new LobbyNotifications({
    primers,
    store: memory(),
    autoPrompt: false,
  });
  await lobby.arrive();
  expect(primers.open).toBeUndefined();
  expect(lobby.state).toBe("notAsked");
  const pressed = lobby.press();
  await settle();
  expect(primers.open?.kind).toBe("notifications");
  primers.skip();
  await pressed;
});

test("a later lobby does not show the primer again, and leaves a row", async () => {
  const { backend } = backendOf("notAsked");
  const primers = new Primers(backend, "android");
  const store = memory();
  store.setItem(PRIMED_KEY, "1");
  const lobby = new LobbyNotifications({ primers, store });
  await lobby.arrive();
  expect(primers.open).toBeUndefined();
  expect(lobby.state).toBe("notAsked");
});

test("Not now on the primer leaves the row", async () => {
  const { backend } = backendOf("notAsked");
  const primers = new Primers(backend, "android");
  const lobby = new LobbyNotifications({ primers, store: memory() });
  const arrived = lobby.arrive();
  await settle();
  primers.skip();
  await arrived;
  expect(lobby.state).toBe("notAsked");
});

test("no primer when the permission is granted or denied", async () => {
  for (const state of ["granted", "denied"] as const) {
    const primers = new Primers(backendOf(state).backend, "android");
    const lobby = new LobbyNotifications({ primers, store: memory() });
    await lobby.arrive();
    expect(primers.open).toBeUndefined();
  }
});

test("the denied row opens the notification settings where there are some", async () => {
  const { backend } = backendOf("denied");
  const primers = new Primers(backend, "android");
  const lobby = new LobbyNotifications({ primers });
  await lobby.refresh();
  await lobby.press();
  expect(backend.openSettings).toHaveBeenCalledWith("notifications");
  expect(primers.open).toBeUndefined();
});

test("the denied row explains in the sheet where there are no settings to open", async () => {
  const primers = new Primers(
    {
      status: () => Promise.resolve("denied"),
      request: () => Promise.resolve("denied"),
    },
    "web",
  );
  const lobby = new LobbyNotifications({ primers });
  await lobby.refresh();
  const pressed = lobby.press();
  await settle();
  expect(primers.open?.state).toBe("denied");
  primers.skip();
  await pressed;
});
