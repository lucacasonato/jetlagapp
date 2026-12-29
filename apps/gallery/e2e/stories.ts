import { readFileSync } from "node:fs";
import { join } from "node:path";
import type {
  Browser,
  BrowserContext,
  BrowserContextOptions,
  Page,
  TestInfo,
} from "@playwright/test";
import type { GalleryGlobals } from "../src/globals.ts";

export interface StoryEntry {
  readonly id: string;
  readonly title: string;
  readonly name: string;
}

interface StorybookIndex {
  entries: Record<string, StoryEntry & { type: string }>;
}

/** Every story in the static build (`pnpm build` writes `index.json`). */
export function readStories(): StoryEntry[] {
  const path = join(
    import.meta.dirname,
    "..",
    "storybook-static",
    "index.json",
  );
  const index = JSON.parse(readFileSync(path, "utf8")) as StorybookIndex;
  return Object.values(index.entries)
    .filter((entry) => entry.type === "story")
    .map(({ id, title, name }) => ({ id, title, name }));
}

export interface Variant {
  readonly name: string;
  readonly globals: Partial<GalleryGlobals>;
  /** Viewport in CSS pixels, as [columns, rows]. */
  readonly viewport: readonly [number, number];
  /**
   * Part of the small set that WebKit and Firefox also screenshot. Chromium
   * screenshots every variant.
   */
  readonly core?: boolean;
  /**
   * Skipped by the axe suite. These only change text or formatting, which the
   * other variants already cover for contrast, target size and reflow.
   */
  readonly skipAxe?: boolean;
}

const WIDE = [1800, 1000] as const;
const PHONE = [390, 844] as const;

/** The toggles the visual-regression and a11y suites cover (04 §6.4). */
export const VARIANTS: readonly Variant[] = [
  { name: "light", globals: {}, viewport: WIDE, core: true },
  { name: "dark", globals: { theme: "dark" }, viewport: WIDE, core: true },
  { name: "sunlight", globals: { theme: "sunlight" }, viewport: WIDE },
  {
    name: "hider-glove",
    globals: { role: "hider", density: "glove" },
    viewport: WIDE,
  },
  { name: "rtl-ar", globals: { locale: "ar" }, viewport: WIDE, skipAxe: true },
  {
    name: "pseudo-xa",
    globals: { locale: "en-XA" },
    viewport: WIDE,
    skipAxe: true,
  },
  {
    name: "pseudo-xb",
    globals: { locale: "ar-XB" },
    viewport: WIDE,
    core: true,
  },
  {
    name: "font-200",
    globals: { fontScale: "200" },
    viewport: WIDE,
    core: true,
  },
  {
    name: "game-imperial-tokyo",
    globals: { units: "imperial", timeZone: "tokyo", locale: "de" },
    viewport: WIDE,
    skipAxe: true,
  },
  {
    name: "no-game",
    globals: { units: "none" },
    viewport: WIDE,
    skipAxe: true,
  },
  { name: "phone-ios", globals: { look: "ios" }, viewport: PHONE },
  {
    name: "phone-android-dark",
    globals: { look: "android", theme: "dark" },
    viewport: PHONE,
  },
];

/** Opens a story in the preview iframe with the given toolbar globals. */
export async function openStory(
  page: Page,
  story: StoryEntry,
  variant: Variant,
): Promise<void> {
  const globals = Object.entries(variant.globals)
    .map(([key, value]) => `${key}:${value}`)
    .join(";");
  const params = new URLSearchParams({ id: story.id, viewMode: "story" });
  if (globals !== "") params.set("globals", globals);
  const [columns, rows] = variant.viewport;
  await page.setViewportSize({ width: columns, height: rows });
  await stubHostedTiles(page);
  await page.goto(`/iframe.html?${params}`);
  await page.waitForSelector("body.sb-show-main, body.sb-show-errordisplay", {
    state: "attached",
  });
  // A story that throws (for example a missing status) shows the error page.
  if (await page.locator("body.sb-show-errordisplay").count() > 0) {
    const message = await page.locator("#error-message").innerText();
    throw new Error(`Story ${story.id} failed to render: ${message}`);
  }
  await page.evaluate(() => document.fonts.ready);
}

/**
 * A browser context with the options the config gives the `page` fixture, for
 * a suite that keeps one page across tests.
 */
export function newGalleryContext(
  browser: Browser,
  project: TestInfo["project"],
  extra: BrowserContextOptions = {},
): Promise<BrowserContext> {
  const { baseURL, colorScheme, reducedMotion, locale, timezoneId } =
    project.use;
  const options = Object.fromEntries(
    Object.entries({ baseURL, colorScheme, reducedMotion, locale, timezoneId })
      .filter(([, value]) => value !== undefined),
  ) as BrowserContextOptions;
  return browser.newContext({ ...options, deviceScaleFactor: 1, ...extra });
}

/** Where the new-map stories' hosted basemap lives (OpenFreeMap). */
export const HOSTED_TILES = "https://tiles.openfreemap.org";

/**
 * Answers the hosted basemap's requests here, so no test reaches
 * OpenFreeMap: its TileJSON names tiles on the same origin, and every tile
 * is empty. The map draws its land colour and the editor's layers.
 */
export async function stubHostedTiles(page: Page): Promise<void> {
  await page.route(`${HOSTED_TILES}/**`, (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/planet") {
      return route.fulfill({
        contentType: "application/json",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify({
          tilejson: "3.0.0",
          tiles: [`${HOSTED_TILES}/stub/{z}/{x}/{y}.pbf`],
          minzoom: 0,
          maxzoom: 14,
          // The OpenMapTiles layers the style draws.
          vector_layers: [
            "water",
            "waterway",
            "landcover",
            "landuse",
            "park",
            "building",
            "transportation",
            "transportation_name",
            "boundary",
            "place",
            "water_name",
          ].map((id) => ({ id, fields: {} })),
        }),
      });
    }
    return route.fulfill({
      status: 200,
      contentType: "application/x-protobuf",
      headers: { "access-control-allow-origin": "*" },
      body: "",
    });
  });
}

/**
 * Keeps MapLibre from loading on this page, so a map stays in its loading
 * state and costs nothing. Software GL spends seconds of CPU per map, and the
 * tests that look at the controls, the legend or the summary around a map do
 * not need the canvas. The request is never answered.
 */
export async function holdMapLibre(page: Page): Promise<void> {
  await page.route(/\/assets\/maplibre-gl-(?!worker)[^/]+\.js$/, () => {
    // Left open on purpose.
  });
}
