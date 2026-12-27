import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { expect, test } from "vitest";
import { historyIndex } from "./history-index.ts";

test("the index is read from SvelteKit's entry state", () => {
  expect(historyIndex({ "sveltekit:metadata": { historyIndex: 7 } })).toBe(7);
});

test("anything else has no index", () => {
  expect(historyIndex(null)).toBeUndefined();
  expect(historyIndex("x")).toBeUndefined();
  expect(historyIndex({})).toBeUndefined();
  expect(historyIndex({ "sveltekit:metadata": null })).toBeUndefined();
  expect(historyIndex({ "sveltekit:metadata": { historyIndex: "7" } }))
    .toBeUndefined();
});

// The index is not public API. If a SvelteKit upgrade renames the key or stops
// writing the index, ghosts would silently vanish: this fails first.
test("the installed SvelteKit still writes the index this reads", () => {
  const require = createRequire(import.meta.url);
  const root = dirname(require.resolve("@sveltejs/kit/package.json"));
  const client = join(root, "src/runtime/client");
  const constants = readFileSync(join(client, "constants.js"), "utf8");
  expect(constants).toContain("HISTORY_METADATA_KEY = 'sveltekit:metadata'");
  const runtime = readFileSync(join(client, "client.js"), "utf8");
  // A pushed or replaced entry gets `historyIndex` in its state.
  expect(runtime).toMatch(
    /\[HISTORY_METADATA_KEY\]:[\s\S]{0,120}historyIndex:/,
  );
  expect(runtime).toContain("history.pushState");
});
