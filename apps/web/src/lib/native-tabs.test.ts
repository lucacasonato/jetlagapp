import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { NativeTabsPort, NavItem } from "@jetlag/ui";
import { expect, test } from "vitest";
// From source: the package entry also loads components, which need built tokens.
import { connectNativeTabs } from "../../../../packages/ui/src/nav/native-chrome.ts";
import { toNativeTabs } from "../../../../packages/ui/src/nav/native-tabs.ts";
import { createNativeTabsHub } from "./controllers/native-tabs.ts";
import { APP_TABS, gameTabs, type ThirdTab } from "./screens.ts";

/** A bridge that records what the page sends the shell's tab bar. */
function fakeShell(capabilities: string[]) {
  const sent: string[][] = [];
  const listeners = new Map<string, (payload: { id: string }) => void>();
  const selected: string[] = [];
  const port: NativeTabsPort = {
    capabilities: new Set(capabilities),
    nav: {
      setTabs: (tabs) => void sent.push(tabs.map((tab) => tab.id)),
      select: (id) => void selected.push(id),
      setTabBarHidden: () => {},
      addListener(event, callback) {
        listeners.set(event, callback);
        return { remove: () => void listeners.delete(event) };
      },
    },
  };
  return { port, sent, selected, listeners };
}

const items = (ids: string[]): NavItem[] =>
  ids.map((id) => ({
    id,
    icon: "nav.map",
    label: { key: `native.tab.${id}` },
  }));

const nativeJson = JSON.parse(
  readFileSync(
    fileURLToPath(
      new URL("../../../../messages/en/native.json", import.meta.url),
    ),
    "utf8",
  ),
) as Record<string, string>;

test("every app and game tab has a native label the shell can resolve", () => {
  const thirds: ThirdTab[] = ["hand", "questions", "nextRun"];
  const tabs = [
    ...APP_TABS,
    ...thirds.flatMap((third) => gameTabs(third)),
  ];
  for (const tab of tabs) {
    expect(nativeJson[tab.native.key], tab.native.key).toBeTypeOf("string");
  }
  // The model the shell gets: it throws on a label that is not a reference.
  expect(
    toNativeTabs(
      APP_TABS.map((t) => ({ id: t.id, icon: t.icon, label: t.native })),
    )
      .map((tab) => tab.messageKey),
  ).toEqual([
    "native.tab.games",
    "native.tab.maps",
    "native.tab.rules",
    "native.tab.profile",
  ]);
});

test("a shell with a native bar gets the tabs of the layout on screen", () => {
  const { port, sent, selected, listeners } = fakeShell(["nav.v1"]);
  const hub = createNativeTabsHub(port, connectNativeTabs);
  expect(hub).not.toBeNull();
  const picked: string[] = [];
  const claim = hub!.claim({
    onSelect: (id) => picked.push(id),
    onReselect: () => {},
  });
  claim.setItems(items(["games", "maps"]));
  claim.select("maps");
  expect(sent).toEqual([["games", "maps"]]);
  expect(selected).toEqual(["maps"]);
  listeners.get("tabSelect")?.({ id: "games" });
  expect(picked).toEqual(["games"]);
});

test("a layout that replaces another is not cleared by the old one leaving", () => {
  const { port, sent } = fakeShell(["nav.v1"]);
  const hub = createNativeTabsHub(port, connectNativeTabs)!;
  const handlers = { onSelect: () => {}, onReselect: () => {} };
  const app = hub.claim(handlers);
  app.setItems(items(["games"]));
  // The game shell mounts before the app layout is torn down.
  const game = hub.claim(handlers);
  game.setItems(items(["map", "feed"]));
  app.release();
  app.setItems(items(["games"]));
  expect(sent).toEqual([["games"], ["map", "feed"]]);
  // A plain screen hides the bar.
  game.release();
  expect(sent.at(-1)).toEqual([]);
});

test("without a native bar the app draws its own and sends nothing", () => {
  const { port, sent } = fakeShell([]);
  expect(createNativeTabsHub(port, connectNativeTabs)).toBeNull();
  expect(sent).toEqual([]);
});

/** Every `+layout.svelte` and shell component that draws `AppShell`. */
function shellFiles(dir: string): string[] {
  const found: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) found.push(...shellFiles(path));
    else if (name.endsWith(".svelte")) found.push(path);
  }
  return found;
}

test("a layout that draws the app shell also drives the native bar", () => {
  // With chrome="native" the web tab bar draws nothing, so a shell without
  // `NativeTabs` has no navigation on iOS (CLI-01d).
  const src = fileURLToPath(new URL("..", import.meta.url));
  const shells = shellFiles(src).filter((path) =>
    /<AppShell\b/.test(readFileSync(path, "utf8"))
  );
  expect(shells.length).toBeGreaterThanOrEqual(2);
  for (const path of shells) {
    expect(readFileSync(path, "utf8"), path).toMatch(/<NativeTabs\b/);
  }
});
