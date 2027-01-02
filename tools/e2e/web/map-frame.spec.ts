// How the in-game map frames the game area (SCR-08): the whole-area button
// centres the area in the part of the map that nothing covers (the chip and
// the rules button at the top, the control column, the credits and the scale
// bar at the bottom), with the same margin on each side. The scale bar shows,
// and in the iOS look the map runs on under the floating tab bar. Both roles,
// in the three looks, at a phone and a desktop width.
//
// Headless Firefox has no WebGL2, so there is no drawn map to check there.
//
// With `E2E_SHOTS_DIR` set it also takes pictures for the design review,
// light and dark:
//
//   E2E_SHOTS_DIR=/tmp/map-frame pnpm e2e:web -- --project=chromium map-frame.spec.ts
import { mkdirSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { closeContexts, openGame, seedGame } from "../src/game-setup.ts";

const dir = process.env["E2E_SHOTS_DIR"];

const LOOKS = {
  web: undefined,
  ios:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
  android:
    "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36",
} as const;
type Look = keyof typeof LOOKS;

const SIZES = [[390, 844], [1280, 800]] as const;
/** Pixels of rounding a projected edge may be off by. */
const TOLERANCE = 3;

test.afterEach(closeContexts);

async function showMap(page: Page): Promise<void> {
  await page.getByRole("navigation").getByRole("button", { name: /^map$/i })
    .click();
  const map = page.getByTestId("game-map");
  await expect(map).toHaveAttribute("data-state", "ready", {
    timeout: 30_000,
  });
  // Where WebGL runs on the CPU the map waits to be asked for.
  const ask = page.getByTestId("map-on-demand");
  if (await ask.isVisible()) {
    await ask.getByRole("button", { name: /show map/i }).click();
  }
  await expect(map.locator("[data-map-state]")).toHaveAttribute(
    "data-map-state",
    "ready",
    { timeout: 30_000 },
  );
}

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

interface Frame {
  view: Box;
  area: Box;
  free: Box;
  overlays: { name: string; box: Box }[];
  canvasBottom: number;
  viewport: number;
}

/** What is on the map, in page pixels. */
function frameOf(page: Page): Promise<Frame> {
  return page.getByTestId("game-map").evaluate((root) => {
    const view = root.querySelector<HTMLElement>("[data-map-state]")!;
    const v = view.getBoundingClientRect();
    const box = (value: string | null): Box => {
      const [l, t, r, b] = (value ?? "").split(" ").map(Number);
      return {
        left: v.left + l!,
        top: v.top + t!,
        right: v.left + r!,
        bottom: v.top + b!,
      };
    };
    const overlays = [
      ...root.querySelectorAll<HTMLElement>("[data-map-overlay]"),
    ]
      .map((e) => ({ name: e.className, rect: e.getBoundingClientRect() }))
      .filter(({ rect }) => rect.width > 0 && rect.height > 0)
      .map(({ name, rect }) => ({
        name,
        box: {
          left: rect.left,
          top: rect.top,
          right: rect.right,
          bottom: rect.bottom,
        },
      }));
    const canvas = view.querySelector("canvas")!.getBoundingClientRect();
    return {
      view: { left: v.left, top: v.top, right: v.right, bottom: v.bottom },
      area: box(view.getAttribute("data-area-box")),
      free: box(view.getAttribute("data-free-box")),
      overlays,
      canvasBottom: canvas.bottom,
      viewport: innerHeight,
    };
  });
}

const overlap = (a: Box, b: Box): boolean =>
  a.left < b.right - TOLERANCE && b.left < a.right - TOLERANCE &&
  a.top < b.bottom - TOLERANCE && b.top < a.bottom - TOLERANCE;

/** The area sits in the free part, the same margin all round, under nothing. */
async function expectFramed(page: Page): Promise<Frame> {
  let frame: Frame | undefined;
  await expect(async () => {
    frame = await frameOf(page);
    const { area, free } = frame;
    const margins = {
      left: area.left - free.left,
      right: free.right - area.right,
      top: area.top - free.top,
      bottom: free.bottom - area.bottom,
    };
    // Centred across and down: the margins of each axis are equal.
    expect(Math.abs(margins.left - margins.right), JSON.stringify(margins))
      .toBeLessThanOrEqual(TOLERANCE);
    expect(Math.abs(margins.top - margins.bottom), JSON.stringify(margins))
      .toBeLessThanOrEqual(TOLERANCE);
    // The tight axis keeps the small margin.
    const tight = Math.min(...Object.values(margins));
    expect(tight, JSON.stringify(margins)).toBeGreaterThanOrEqual(
      12 - TOLERANCE,
    );
    expect(tight, JSON.stringify(margins)).toBeLessThanOrEqual(16 + TOLERANCE);
    for (const { name, box } of frame.overlays) {
      expect(overlap(box, area), `${name} covers the area`).toBe(false);
      expect(overlap(box, free), `${name} is in the free part`).toBe(false);
    }
  }).toPass({ timeout: 10_000 });
  return frame!;
}

async function shoot(page: Page, name: string): Promise<void> {
  if (dir === undefined) return;
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.waitForTimeout(300);
    await expect(page.getByTestId("game-map").locator("[data-tiles]"))
      .toHaveAttribute("data-tiles", "idle", { timeout: 15_000 })
      .catch(() => undefined);
    await page.screenshot({ path: `${dir}/${name}-${scheme}.png` });
  }
  await page.emulateMedia({ colorScheme: "light" });
}

test.describe("the game area on the map", () => {
  test.setTimeout(300_000);

  for (const look of Object.keys(LOOKS) as Look[]) {
    test(`${look}: the whole-area button centres the area clear of the overlays`, async ({ browser, browserName }) => {
      test.skip(browserName === "firefox", "headless Firefox has no WebGL2");
      if (dir !== undefined) mkdirSync(dir, { recursive: true });
      const userAgent = LOOKS[look];
      const game = await seedGame();
      const options = {
        ...(userAgent === undefined
          ? {}
          : { look: { userAgent, deviceScaleFactor: 2 } }),
        context: { viewport: { width: 390, height: 844 } },
      };
      const pages = {
        hider: await openGame(browser, game.hider.email, game.gameId, options),
        seeker: await openGame(
          browser,
          game.seeker.email,
          game.gameId,
          options,
        ),
      };
      for (const [role, page] of Object.entries(pages)) {
        await showMap(page);
        const map = page.getByTestId("game-map");
        for (const [width, height] of SIZES) {
          await page.setViewportSize({ width, height });
          await map.getByRole("button", { name: /whole game area/i }).click();
          await expect(map.locator("[data-settled]")).toHaveAttribute(
            "data-settled",
            "true",
            { timeout: 15_000 },
          );
          await shoot(page, `${role}-${look}-${width}`);
          const frame = await expectFramed(page);

          // The scale bar shows, in the map and above any tab bar.
          const scale = map.locator("[data-scale-bar]");
          await expect(scale).toBeVisible();
          const bar = (await scale.boundingBox())!;
          expect(bar.y + bar.height).toBeLessThanOrEqual(frame.view.bottom);
          const nav = page.getByRole("navigation").last();
          const tabs = await nav.boundingBox();
          if (tabs !== null && tabs.y > height / 2) {
            expect(bar.y + bar.height).toBeLessThanOrEqual(tabs.y + TOLERANCE);
          }

          // iOS: the map runs on under the floating tab bar, to the bottom
          // edge of the screen. Elsewhere the bar sits below the map.
          if (width === 390) {
            if (look === "ios") {
              expect(frame.canvasBottom).toBeGreaterThanOrEqual(
                frame.viewport - 1,
              );
            } else if (tabs !== null) {
              expect(frame.canvasBottom).toBeLessThanOrEqual(
                tabs.y + TOLERANCE,
              );
            }
          }
        }
      }
    });
  }
});
