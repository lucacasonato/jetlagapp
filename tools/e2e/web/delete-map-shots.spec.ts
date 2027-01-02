// Pictures of deleting and archiving a map for the design review, in the three
// looks, at a phone and a desktop width, light and dark: the Maps tab with a
// row's action (the menu, or the swipe on the touch looks), the confirm sheet
// for a draft and for a published map, the delete row on the map's page and the
// note after. Off unless `E2E_SHOTS_DIR` is set:
//
//   E2E_SHOTS_DIR=/tmp/delete-map-shots pnpm e2e:web -- --project=chromium delete-map-shots.spec.ts
import { mkdirSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { signInWithMaps } from "../src/accounts.ts";
import { e2eEnv } from "../src/env.ts";
import { holdConfirm } from "../src/game-setup.ts";

const env = e2eEnv();
const dir = process.env["E2E_SHOTS_DIR"];

const LOOKS = {
  web: undefined,
  ios:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
  android:
    "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36",
} as const;
type Look = keyof typeof LOOKS;

const WIDTHS = [390, 1280] as const;
const SCHEMES = ["light", "dark"] as const;

async function shot(page: Page, name: string): Promise<void> {
  await page.waitForTimeout(450);
  await page.screenshot({ path: `${dir}/${name}.png` });
}

const rowOf = (page: Page, title: string) =>
  page.getByTestId("maps-home").getByRole("listitem").filter({
    hasText: title,
  }).last();

test.describe("pictures", () => {
  test.skip(dir === undefined, "set E2E_SHOTS_DIR to take pictures");

  for (const look of Object.keys(LOOKS) as Look[]) {
    for (const scheme of SCHEMES) {
      test(`${look} ${scheme}: delete and archive a map`, async ({ browser }) => {
        test.setTimeout(120_000);
        mkdirSync(dir!, { recursive: true });
        const userAgent = LOOKS[look];
        const context = await browser.newContext({
          ignoreHTTPSErrors: true,
          colorScheme: scheme,
          ...(userAgent === undefined
            ? {}
            : { userAgent, deviceScaleFactor: 2, hasTouch: true }),
        });
        try {
          const session = await signInWithMaps(context, env, {
            maps: [{
              id: "map_monaco",
              title: "Monaco weekend",
              stations: 40,
              published: { number: 2, at: "2026-12-12T10:00:00.000Z" },
              visibility: "public",
            }],
          });
          const draft = await session.call<{ id: string }>("POST", "/v1/maps", {
            title: "Lisbon trams",
            visibility: "private",
          });
          const monaco = [...session.versions.keys()][0]!;
          const page = await context.newPage();
          for (const width of WIDTHS) {
            await page.setViewportSize({
              width,
              height: width === 390 ? 844 : 900,
            });
            const tag = `${look}-${scheme}-${width}`;

            // The list, and what a row offers.
            await page.goto(`${env.webUrl}/maps`);
            await expect(rowOf(page, "Lisbon trams")).toBeVisible();
            await shot(page, `01-list-${tag}`);
            if (look === "web") {
              await rowOf(page, "Lisbon trams").getByRole("button", {
                name: "More actions",
              }).click();
              await shot(page, `02-row-menu-${tag}`);
              await page.keyboard.press("Escape");
            } else {
              // A touch swipe toward the start edge, as a finger does.
              const box = (await rowOf(page, "Lisbon trams").boundingBox())!;
              const cdp = await context.newCDPSession(page);
              const y = box.y + box.height / 2;
              const from = box.x + box.width - 40;
              await cdp.send("Input.dispatchTouchEvent", {
                type: "touchStart",
                touchPoints: [{ x: from, y }],
              });
              for (let step = 1; step <= 8; step++) {
                await cdp.send("Input.dispatchTouchEvent", {
                  type: "touchMove",
                  touchPoints: [{ x: from - step * 30, y }],
                });
              }
              await cdp.send("Input.dispatchTouchEvent", {
                type: "touchEnd",
                touchPoints: [],
              });
              await shot(page, `02-row-swipe-${tag}`);
              await page.reload();
              await expect(rowOf(page, "Lisbon trams")).toBeVisible();
            }

            // The confirm sheet for a draft and for a published map.
            for (
              const [title, name] of [["Lisbon trams", "draft"], [
                "Monaco weekend",
                "published",
              ]] as const
            ) {
              await rowOf(page, title).getByRole("button", {
                name: "More actions",
              }).evaluate((el: HTMLElement) => el.click());
              await page.getByRole("menuitem").first().click();
              await expect(page.getByTestId("confirm-sheet")).toBeVisible();
              await shot(page, `03-confirm-${name}-${tag}`);
              await page.keyboard.press("Escape");
              await expect(page.getByTestId("confirm-sheet")).toHaveCount(0);
            }

            // The map's own page: the danger row ends it.
            for (
              const [id, name] of [[draft.id, "draft"], [
                monaco,
                "published",
              ]] as const
            ) {
              await page.goto(`${env.webUrl}/maps/${id}`);
              await expect(page.getByTestId("map-danger")).toBeVisible();
              await page.getByTestId("map-danger").scrollIntoViewIfNeeded();
              await shot(page, `04-detail-${name}-${tag}`);
            }
            await page.getByTestId("remove-map").click();
            await expect(page.getByTestId("confirm-sheet")).toBeVisible();
            await shot(page, `05-detail-confirm-published-${tag}`);
            await page.keyboard.press("Escape");
          }

          // The hold, filling, and the note after a delete.
          await page.setViewportSize({ width: 390, height: 844 });
          await page.goto(`${env.webUrl}/maps/${draft.id}`);
          await page.getByTestId("remove-map").click();
          await expect(page.getByTestId("confirm-sheet")).toBeVisible();
          await page.waitForTimeout(600);
          const hold = page.getByTestId("confirm-hold").getByRole("button");
          await hold.focus();
          await page.keyboard.down("Enter");
          await page.waitForTimeout(250);
          await page.screenshot({
            path: `${dir}/06-hold-${look}-${scheme}-390.png`,
          });
          await page.keyboard.up("Enter");
          await page.waitForTimeout(600);
          // Let go early and nothing goes: a full hold does it.
          await expect(page.getByTestId("confirm-sheet")).toBeVisible();
          await holdConfirm(page.getByTestId("confirm-hold"));
          await expect(page.getByTestId("maps-notice")).toBeVisible();
          await shot(page, `07-notice-deleted-${look}-${scheme}-390`);
          await page.setViewportSize({ width: 1280, height: 900 });
          await shot(page, `07-notice-deleted-${look}-${scheme}-1280`);

          // Archiving the published map: the note says games keep it.
          await page.goto(`${env.webUrl}/maps/${monaco}`);
          await page.getByTestId("remove-map").click();
          await holdConfirm(page.getByTestId("confirm-hold"));
          await expect(page.getByTestId("maps-notice")).toBeVisible();
          await shot(page, `07-notice-archived-${look}-${scheme}-1280`);
        } finally {
          await context.close();
        }
      });
    }
  }
});
