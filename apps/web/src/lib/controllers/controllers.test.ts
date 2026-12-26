import { expect, test } from "vitest";
import { ConnectionExpectation, socketExpected } from "./expectation.ts";
import { bannerShown } from "./banner.ts";
import { isLocalApi, reportProbe } from "./probe.ts";
import {
  isReturnable,
  RETURN_TTL,
  saveReturn,
  takeReturn,
} from "./return-to.ts";
import { type BackResult, RouterBack } from "./router-back.ts";
import {
  clientHeader,
  installId,
  lookOfBrowser,
  socketClient,
  socketUrl,
} from "./identity.ts";

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
  };
}

const now = Temporal.Instant.from("2026-12-25T10:00:00Z");

test("a saved route is used once, while it is fresh", () => {
  const store = memoryStorage();
  saveReturn("/join/abc?x=1", now, store);
  expect(takeReturn(now.add({ minutes: 5 }), store)).toBe("/join/abc?x=1");
  expect(takeReturn(now.add({ minutes: 5 }), store)).toBeUndefined();
});

test("a saved route expires", () => {
  const store = memoryStorage();
  saveReturn("/rooms/r1", now, store);
  const late = now.add(RETURN_TTL).add({ seconds: 1 });
  expect(takeReturn(late, store)).toBeUndefined();
  // It is gone either way.
  expect(takeReturn(now, store)).toBeUndefined();
});

test("only paths on this origin are returnable", () => {
  expect(isReturnable("/rooms/r1")).toBe(true);
  expect(isReturnable("//evil.example/x")).toBe(false);
  expect(isReturnable("https://evil.example/")).toBe(false);
  expect(isReturnable("/\\evil")).toBe(false);
  expect(isReturnable("/welcome")).toBe(false);
  expect(isReturnable("/auth/link/abc")).toBe(false);
  const store = memoryStorage();
  saveReturn("//evil.example", now, store);
  expect(takeReturn(now, store)).toBeUndefined();
});

test("storage that throws leaves the user on the home screen", () => {
  const broken = {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("blocked");
    },
    removeItem: () => {
      throw new Error("blocked");
    },
  };
  saveReturn("/rooms/r1", now, broken);
  expect(takeReturn(now, broken)).toBeUndefined();
});

function router(chain: () => BackResult) {
  const calls: string[] = [];
  const back = new RouterBack({
    back: () => calls.push("history.back"),
    replace: (path) => calls.push(`replace ${path}`),
    handleBack: chain,
  });
  return { back, calls };
}

test("browser back that a dialog or a veto took is cancelled", () => {
  const { back } = router(() => "handled");
  let cancelled = false;
  back.beforeNavigate({ type: "popstate", cancel: () => (cancelled = true) });
  expect(cancelled).toBe(true);
});

test("browser back that nobody took goes back", () => {
  const { back } = router(() => "default");
  let cancelled = false;
  back.beforeNavigate({ type: "popstate", cancel: () => (cancelled = true) });
  expect(cancelled).toBe(false);
});

test("browser back that the top screen took is not cancelled and not repeated", () => {
  const calls: string[] = [];
  const router2: RouterBack = new RouterBack({
    back: () => calls.push("history.back"),
    replace: (path) => calls.push(`replace ${path}`),
    // What `StackScreen` does: pop through `onBack`.
    handleBack: () => {
      router2.pop("/parent");
      return "handled";
    },
  });
  let cancelled = false;
  router2.beforeNavigate({
    type: "popstate",
    cancel: () => (cancelled = true),
  });
  expect(cancelled).toBe(false);
  expect(calls).toEqual([]);
});

test("a back button goes back in history, and its popstate skips the chain", () => {
  let chainRuns = 0;
  const { back, calls } = router(() => {
    chainRuns++;
    return "default";
  });
  back.afterNavigate({ type: "link" });
  expect(back.canGoBack).toBe(true);
  back.pop("/parent");
  expect(calls).toEqual(["history.back"]);
  back.beforeNavigate({ type: "popstate", cancel: () => {} });
  expect(chainRuns).toBe(0);
  back.afterNavigate({ type: "popstate", delta: -1 });
  expect(back.canGoBack).toBe(false);
});

test("a screen opened by a deep link goes to its parent", () => {
  const { back, calls } = router(() => "default");
  back.afterNavigate({ type: "enter" });
  back.pop("/parent");
  back.pop(undefined);
  expect(calls).toEqual(["replace /parent"]);
});

test("other navigations are not back", () => {
  const { back } = router(() => "handled");
  let cancelled = false;
  back.beforeNavigate({ type: "link", cancel: () => (cancelled = true) });
  expect(cancelled).toBe(false);
});

test("the client header is one the server reads", () => {
  const header = clientHeader({
    platform: "web",
    bundleId: "2026.12.25-1",
    os: "web",
    locale: "en",
  });
  expect(header).toBe(
    "web/2026.12.25-1 (bundle 2026.12.25-1; bridge 1.0; os web; locale en)",
  );
  // The server's pattern for the header.
  expect(header).toMatch(
    /^([a-z]+)\/([^\s()]{1,40})(?:\s*\((.{0,200})\))?\s*$/,
  );
  const odd = clientHeader({
    platform: "ios",
    bundleId: "a b(c)",
    os: "27.3;x",
    locale: "de-CH",
  });
  expect(odd).toMatch(/^([a-z]+)\/([^\s()]{1,40})(?:\s*\((.{0,200})\))?\s*$/);
  expect(socketClient({ platform: "ios", bundleId: "x", os: "", locale: "en" }))
    .toBe("ios/x");
  expect(socketUrl("https://api.example.com")).toBe(
    "wss://api.example.com/v1/ws",
  );
  expect(socketUrl("http://localhost:8080")).toBe("ws://localhost:8080/v1/ws");
});

test("the install id is made once and kept", () => {
  const store = memoryStorage();
  let n = 0;
  const first = installId(store, () => `install-${++n}-aaaa`);
  expect(installId(store, () => `install-${++n}-aaaa`)).toBe(first);
  expect(n).toBe(1);
  // A stored value that is not a valid id is replaced.
  store.setItem("jl.installId", "bad id!");
  expect(installId(store, () => "install-fresh-1")).toBe("install-fresh-1");
  expect(installId(undefined, () => "install-nostore")).toBe("install-nostore");
});

test("the look of a browser follows its platform", () => {
  expect(lookOfBrowser("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)", 5)).toBe(
    "ios",
  );
  expect(lookOfBrowser("Mozilla/5.0 (Macintosh; Intel Mac OS X)", 5)).toBe(
    "ios",
  );
  expect(lookOfBrowser("Mozilla/5.0 (Macintosh; Intel Mac OS X)", 0)).toBe(
    "web",
  );
  expect(lookOfBrowser("Mozilla/5.0 (Linux; Android 15)", 5)).toBe("android");
  expect(lookOfBrowser("Mozilla/5.0 (X11; Linux x86_64)", 0)).toBe("web");
});

test("the probe runs against a local api only", async () => {
  expect(isLocalApi("https://localhost:8443")).toBe(true);
  expect(isLocalApi("https://api.example.com")).toBe(false);
  expect(isLocalApi("not a url")).toBe(false);

  const calls: { url: string; body?: unknown }[] = [];
  const fetcher = ((url: string, init?: RequestInit) => {
    calls.push({ url, body: init?.body });
    return Promise.resolve(new Response(null));
  }) as unknown as typeof fetch;
  await reportProbe("https://api.example.com", "web", fetcher);
  expect(calls).toEqual([]);
  await reportProbe("https://localhost:8443", "web", fetcher);
  expect(calls.map((c) => c.url)).toEqual([
    "https://localhost:8443/readyz",
    "https://localhost:8443/internal/dev/probe",
  ]);
  expect(JSON.parse(calls[1]!.body as string)).toEqual({
    platform: "web",
    state: "api reachable",
  });
});

test("a socket is expected once a game starts it, until it stops or ends", () => {
  const retryAt = Temporal.Instant.from("2026-12-25T10:00:05Z");
  expect(socketExpected({ kind: "idle" })).toBe(false);
  expect(socketExpected({ kind: "ended", reason: "signed_out" })).toBe(false);
  expect(socketExpected({ kind: "connecting", attempt: 1 })).toBe(true);
  expect(socketExpected({ kind: "live" })).toBe(true);
  expect(socketExpected({ kind: "waiting", retryAt, attempt: 2 })).toBe(true);
});

test("the banner shows for an expected connection or waiting changes only", () => {
  expect(bannerShown(false, 0)).toBe(false);
  expect(bannerShown(true, 0)).toBe(true);
  expect(bannerShown(false, 2)).toBe(true);
});

test("opening the store outside a game shows no banner", () => {
  const expectation = new ConnectionExpectation();
  const seen: boolean[] = [];
  expectation.onChange((expected) => seen.push(expected));
  // The store starts the account's socket and it connects.
  expectation.socket({ kind: "connecting", attempt: 1 });
  expectation.socket({ kind: "live" });
  expect(expectation.expected()).toBe(false);
  expect(bannerShown(expectation.expected(), 0)).toBe(false);
  expect(seen).toEqual([]);
  // A game screen opens: the connection is now expected.
  const release = expectation.follow();
  expect(expectation.expected()).toBe(true);
  expect(seen).toEqual([true]);
  // It closes: the socket stays up, the banner goes.
  release();
  release();
  expect(expectation.expected()).toBe(false);
  expect(seen).toEqual([true, false]);
  // A game that opens before the socket is up waits for it.
  const again = new ConnectionExpectation();
  again.follow();
  expect(again.expected()).toBe(false);
  again.socket({ kind: "connecting", attempt: 1 });
  expect(again.expected()).toBe(true);
});
