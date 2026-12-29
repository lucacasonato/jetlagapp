// Pictures of the deck builder for the design review, at a phone and a desktop
// width, light and dark. Off unless `E2E_SHOTS_DIR` is set:
//
//   E2E_SHOTS_DIR=/tmp/scr05b-shots pnpm e2e:web -- --project=chromium deck-builder-shots.spec.ts
import { mkdirSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { signInWithMaps } from "../src/accounts.ts";
import { e2eEnv } from "../src/env.ts";

const env = e2eEnv();
const dir = process.env["E2E_SHOTS_DIR"];

async function shot(page: Page, name: string): Promise<void> {
  await page.waitForTimeout(450);
  await page.screenshot({ path: `${dir}/${name}.png` });
}

test.describe("pictures", () => {
  test.skip(dir === undefined, "set E2E_SHOTS_DIR to take pictures");

  for (const scheme of ["light", "dark"] as const) {
    for (const width of [390, 1280] as const) {
      test(`${scheme} ${width}`, async ({ browser }) => {
        mkdirSync(dir!, { recursive: true });
        const context = await browser.newContext({
          ignoreHTTPSErrors: true,
          colorScheme: scheme,
          viewport: { width, height: width === 390 ? 844 : 900 },
        });
        try {
          await signInWithMaps(context, env, {
            products: ["base", "exp1"],
            maps: [{
              id: "map_bare",
              title: "Bare Island",
              stations: 312,
              published: { number: 1, at: "2026-12-05T10:00:00.000Z" },
              featureCounts: { museum: 2, post_office: 1, body_of_water: 3 },
              limitedStreetView: true,
            }],
          });
          const page = await context.newPage();
          await page.goto(`${env.webUrl}/rooms/new`);
          await page.getByRole("radio", { name: /Bare Island/ }).check({
            force: true,
          });
          const name = `${scheme}-${width}`;
          if (width === 390) {
            await page.getByRole("button", { name: "Next" }).click();
            await page.getByRole("button", { name: "Next" }).click();
          }
          await expect(page.getByText("Standard, 177 cards")).toBeVisible();
          await page.getByRole("button", { name: "Customise deck" })
            .scrollIntoViewIfNeeded();
          await shot(page, `01-rules-${name}`);
          await page.getByRole("button", { name: "Customise deck" }).click();
          await expect(page.getByTestId("deck-builder")).toBeVisible();
          await shot(page, `02-builder-${name}`);
          await page.getByTestId("deck-card-curse_bridge_troll")
            .scrollIntoViewIfNeeded();
          await shot(page, `03-curses-${name}`);
          await page.getByRole("button", { name: "Costs money" }).click();
          await shot(page, `04-filter-${name}`);
        } finally {
          await context.close();
        }
      });
    }
  }
});
