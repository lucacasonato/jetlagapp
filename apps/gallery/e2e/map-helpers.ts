import { expect, type Locator, type Page } from "@playwright/test";
import type { GalleryGlobals } from "../src/globals.ts";
import { axeViolations, injectAxe } from "./axe.ts";
import { openStory } from "./stories.ts";

// Helpers of the map interaction specs (`map.interaction.spec.ts`,
// `map-overlays.interaction.spec.ts`).

export const DESKTOP = [1280, 900] as const;
export const PHONE = [390, 844] as const;
/** What a map may take to start and to load its tiles, each. */
export const MAP_WAIT = 30_000;

export const NO_WEBGL2 = "headless Firefox in CI has no WebGL2";

export async function open(
  page: Page,
  id: string,
  globals: Partial<GalleryGlobals> = {},
  viewport: readonly [number, number] = DESKTOP,
): Promise<void> {
  await openStory(
    page,
    { id, title: id, name: id },
    { name: id, globals: { look: "web", ...globals }, viewport },
  );
}

// Messages isolate their parameters for bidirectional text, so a name has
// invisible marks around it. This reads text without them.
export const plain = (locator: Locator) => async (): Promise<string> =>
  (await locator.innerText()).replace(/[⁦-⁩]/g, "");

/** Waits until every map on the page has its style, its data and its tiles. */
export async function ready(page: Page): Promise<void> {
  await page.waitForSelector('[data-map-state="ready"]', {
    timeout: MAP_WAIT,
  });
  await page.waitForFunction(
    () =>
      [...document.querySelectorAll("[data-map-state]")].every((e) =>
        e.getAttribute("data-tiles") === "idle"
      ),
    undefined,
    { timeout: MAP_WAIT },
  );
}

/** Opens the summary under the map, unless it is open already. */
export async function openSummary(page: Page): Promise<Locator> {
  const toggle = page.getByRole("button", { name: "Map summary" });
  if ((await toggle.getAttribute("aria-expanded")) !== "true") {
    await toggle.click();
  }
  return page.getByRole("region", { name: "Map summary" });
}

/** Axe over the page, with the map up: its canvas is in the DOM now. */
export async function expectAccessible(page: Page): Promise<void> {
  await injectAxe(page);
  expect(await axeViolations(page)).toEqual([]);
}
