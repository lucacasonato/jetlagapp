// Pictures of the map editor screens for the design review (SCR-04a): the
// Maps tab, a map's page and the editor's steps on the built fixture map, at a
// phone and a desktop width, light and dark. Off unless `E2E_SHOTS_DIR` is set:
//
//   E2E_SHOTS_DIR=/tmp/scr04a-shots pnpm e2e:web -- --project=chromium map-editor-shots.spec.ts
import { mkdirSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { signInWithMaps } from "../src/accounts.ts";
import { e2eEnv } from "../src/env.ts";

const env = e2eEnv();
const dir = process.env["E2E_SHOTS_DIR"];

async function shoot(page: Page, name: string): Promise<void> {
  for (
    const [width, height] of [[390, 844], [1280, 800], [1600, 1000]] as const
  ) {
    for (const scheme of ["light", "dark"] as const) {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme: scheme });
      await page.waitForTimeout(150);
      await page.screenshot({
        path: `${dir}/screen-${name}--${width}-${scheme}.png`,
      });
    }
  }
}

test("map editor screens", async ({ page, context, browserName }) => {
  test.skip(
    dir === undefined || browserName !== "chromium",
    "E2E_SHOTS_DIR is not set, or not Chromium",
  );
  mkdirSync(dir!, { recursive: true });
  const session = await signInWithMaps(context, env, { maps: [] });
  const map = await session.call<{ id: string }>("POST", "/v1/maps", {
    title: "Monaco, trains and buses",
  });
  const ring = [[7.409, 43.724], [7.440, 43.724], [7.440, 43.752], [
    7.409,
    43.752,
  ]];
  await session.call("POST", `/v1/maps/${map.id}/draft/edits`, {
    mapId: map.id,
    baseRevision: 0,
    patch: [
      { op: "add", path: "/region", value: "europe/monaco" },
      { op: "add", path: "/primaryTimeZone", value: "Europe/Monaco" },
      { op: "add", path: "/basemapBuild", value: "20261222" },
      {
        op: "add",
        path: "/border",
        value: {
          bbox: [7.409, 43.724, 7.440, 43.752],
          shapes: [{ id: "p1", mode: "add", ring }],
        },
      },
      {
        op: "add",
        path: "/exclusions",
        value: [{
          id: "z1",
          label: "Building site",
          ring: [[7.418, 43.73], [7.424, 43.73], [7.421, 43.735]],
        }],
      },
    ],
  });
  await session.call("POST", `/v1/maps/${map.id}/draft/lock`, {
    mapId: map.id,
    takeOver: false,
  }).catch(() => {});

  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto(`${env.webUrl}/maps/${map.id}/edit`);
  const editor = page.getByTestId("map-editor");
  await expect(editor).toBeVisible();
  if (await page.getByRole("button", { name: "Take over" }).isVisible()) {
    await page.getByRole("button", { name: "Take over" }).click();
  }
  const step = (name: RegExp) =>
    page.getByRole("navigation", { name: "Editor steps" }).getByRole("button", {
      name,
    }).click();
  await step(/Basics/);
  await expect(editor).toHaveAttribute("data-step", "basics");
  await shoot(page, "editor-basics");
  await page.setViewportSize({ width: 1600, height: 1000 });
  await step(/Transit/);
  await page.locator("[data-build-first]").getByRole("button", {
    name: "Build and check",
  }).click();
  await expect(editor).not.toHaveAttribute("data-stations", "0");
  await shoot(page, "editor-transit");
  await page.setViewportSize({ width: 1600, height: 1000 });
  await step(/Borders/);
  await shoot(page, "editor-border");
  await page.setViewportSize({ width: 1600, height: 1000 });
  await step(/Exclusions/);
  await shoot(page, "editor-exclusions");
  await page.setViewportSize({ width: 1600, height: 1000 });
  await step(/Stations/);
  await shoot(page, "editor-stations");
  await page.setViewportSize({ width: 1600, height: 1000 });
  await step(/Review/);
  await shoot(page, "editor-review");

  await page.goto(`${env.webUrl}/maps`);
  await expect(page.getByTestId("maps-home")).toBeVisible();
  await shoot(page, "maps-home");
  await page.goto(`${env.webUrl}/maps/${map.id}`);
  await expect(page.getByTestId("map-detail")).toBeVisible();
  await shoot(page, "map-detail");
});
