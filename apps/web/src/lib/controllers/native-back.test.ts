import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

// Android's back button reaches the page only if the app connects the shell's
// back events to the back chain. Nothing else imports `connectNativeBack`, so a
// root that forgets the call leaves the shell with no listener: the system
// handles every back request and leaves the app from every screen.
test("the app root connects the shell's back events", () => {
  const root = readFileSync(
    new URL("../AppRoot.svelte", import.meta.url),
    "utf8",
  );
  expect(root).toMatch(/connectNativeBack\(app\.bridge\)/);
});

test("the tab bars go to their first tab only where the shell sends back", () => {
  for (
    const file of [
      "../GameShell.svelte",
      "../../routes/(app)/+layout.svelte",
    ]
  ) {
    const source = readFileSync(new URL(file, import.meta.url), "utf8");
    expect(source, file).toMatch(/<BackHandler fallback enabled=\{androidBack/);
    expect(source, file).toMatch(/has\("nav\.back\.v1"\)/);
  }
});
