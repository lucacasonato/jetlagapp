// A sheet or a dialog covers the bottom bar (the iOS floating tab bar, the
// Android navigation bar): a phone presents them over it, so while one is open
// the bar is out of the picture and takes no press, and the last row of the
// sheet can be reached and pressed. On the game's Map tab at a phone width,
// with the iOS and Android looks. With `E2E_SHOTS_DIR` set it also writes
// pictures of the open Layers sheet, light and dark:
//
//   E2E_SHOTS_DIR=/tmp/sheets-shots pnpm e2e:web -- --project=chromium sheets-over-tab-bar.spec.ts
import { mkdirSync } from "node:fs";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { closeContexts, playUntilSeeking, SEEKERS } from "../src/game-setup.ts";

test.afterEach(closeContexts);
test.describe.configure({ timeout: 120_000 });

const LOOKS = {
  ios:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
  android:
    "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36",
} as const;

const PHONE = { width: 390, height: 844 } as const;
const dir = process.env["E2E_SHOTS_DIR"];

/** The Map tab, at a phone width, with the look's user agent. */
async function seekerOnMap(
  browser: Parameters<typeof playUntilSeeking>[0],
  look: keyof typeof LOOKS,
): Promise<Page> {
  const { seeker } = await playUntilSeeking(browser, {
    position: SEEKERS,
    look: { userAgent: LOOKS[look], deviceScaleFactor: 2 },
  });
  await seeker.setViewportSize(PHONE);
  await seeker.getByRole("navigation").getByRole("button", { name: /^map$/i })
    .click();
  const map = seeker.getByTestId("game-map");
  await expect(map).toHaveAttribute("data-state", "ready", {
    timeout: 30_000,
  });
  // Where WebGL runs on the CPU the map waits to be asked for.
  const ask = seeker.getByTestId("map-on-demand");
  if (await ask.isVisible()) {
    await ask.getByRole("button", { name: /show map/i }).click();
  }
  return seeker;
}

/** The bar as it is in the page, found by its label (a hidden bar has no role). */
const bar = (page: Page) => page.locator("nav[aria-label]").last();

/** True when the topmost element at the middle of `target` is inside `within`. */
async function hitsInside(target: Locator, within: Locator): Promise<boolean> {
  const box = await target.boundingBox();
  if (box === null) throw new Error("nothing to hit-test");
  const root = await within.elementHandle();
  return await target.page().evaluate(
    ({ x, y, root }) => {
      const hit = document.elementFromPoint(x, y);
      return hit !== null && root !== null && root.contains(hit);
    },
    { x: box.x + box.width / 2, y: box.y + box.height / 2, root },
  );
}

/** Nothing of the bar shows or takes a press. */
async function expectBarOut(page: Page): Promise<void> {
  const navigation = bar(page);
  await expect(navigation).toBeHidden();
  const tabs = navigation.locator("button");
  const count = await tabs.count();
  expect(count).toBeGreaterThan(0);
  for (let index = 0; index < count; index++) {
    expect(await hitsInside(tabs.nth(index), navigation)).toBe(false);
  }
}

for (const look of ["ios", "android"] as const) {
  test.describe(`a sheet over the tab bar, ${look} look`, () => {
    test("the Layers sheet covers the bar and its last row is pressable", async ({ browser }) => {
      const seeker = await seekerOnMap(browser, look);
      await expect(bar(seeker)).toBeVisible();
      const layers = seeker.getByTestId("game-map").getByRole("button", {
        name: /^layers$/i,
      });
      await layers.click();
      const sheet = seeker.getByRole("dialog", { name: /layers/i });
      await expect(sheet).toBeVisible();
      await expectBarOut(seeker);

      // The last row of the list: reached by scrolling, with room below it,
      // and a press on it changes the layer.
      const last = sheet.getByRole("checkbox").last();
      await last.scrollIntoViewIfNeeded();
      await last.evaluate((element) => {
        let node = element.parentElement;
        while (node !== null && node.scrollHeight <= node.clientHeight) {
          node = node.parentElement;
        }
        node?.scrollTo(0, node.scrollHeight);
      });
      const box = (await last.boundingBox())!;
      expect(box.y + box.height).toBeLessThanOrEqual(PHONE.height - 8);
      const before = await last.isChecked();
      await last.click();
      expect(await last.isChecked()).toBe(!before);

      if (dir !== undefined) {
        mkdirSync(dir, { recursive: true });
        for (const scheme of ["light", "dark"] as const) {
          await seeker.emulateMedia({ colorScheme: scheme });
          await seeker.waitForTimeout(400);
          await seeker.screenshot({
            path: `${dir}/layers-sheet-${look}-390-${scheme}.png`,
          });
        }
      }

      await seeker.keyboard.press("Escape");
      await expect(sheet).toBeHidden();
      await expect(bar(seeker)).toBeVisible();
    });

    test("the legend sheet covers the bar too", async ({ browser }) => {
      const seeker = await seekerOnMap(browser, look);
      const legend = seeker.getByTestId("game-map").getByRole("button", {
        name: /^legend$/i,
      });
      await legend.click();
      const sheet = seeker.getByRole("dialog", { name: /legend/i });
      await expect(sheet).toBeVisible();
      await expectBarOut(seeker);
      // The sheet runs to the bottom edge of the screen.
      const panel = (await sheet.boundingBox())!;
      expect(panel.y + panel.height).toBeGreaterThanOrEqual(PHONE.height - 1);
      await sheet.getByRole("button", { name: /close/i }).click();
      await expect(sheet).toBeHidden();
      await expect(bar(seeker)).toBeVisible();
    });
  });
}
