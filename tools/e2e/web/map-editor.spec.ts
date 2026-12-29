// The map editor (SCR-04a, 03 §4.1) against the local stack: an author makes
// a map, fills in the basics, draws the border and an exclusion zone, builds
// it, picks transit, renames a station and publishes the fixture region. The
// stack's map pipeline is the e2e fixture pipeline
// (`src/run/fixture-pipeline.ts`): every build is the Monaco fixture.
//
// Drawing needs the map's canvas, and Firefox here has no WebGL 2 (as in the
// gallery's editor tests): there the spec writes the border and the zone
// through the api, and the page takes the draft over, which tests the lock.
import { expect, type Page, test } from "@playwright/test";
import { type Session, signInWithMaps } from "../src/accounts.ts";
import { e2eEnv } from "../src/env.ts";

const env = e2eEnv();

interface Draft {
  revision: number;
  document: {
    region?: string;
    border?: { bbox: number[]; shapes?: unknown[] };
    exclusions?: { id: string; label?: string }[];
    transit?: {
      modes?: string[];
      overrides?: { stations?: { ref: string; rename?: string }[] };
    };
  };
}

const editor = (page: Page) => page.getByTestId("map-editor");

async function step(page: Page, name: RegExp): Promise<void> {
  await page.getByRole("navigation", { name: "Editor steps" }).getByRole(
    "button",
    { name },
  ).click();
}

/** Presses the map at offsets from its centre, in CSS pixels. */
async function pressMap(
  page: Page,
  points: readonly [number, number][],
): Promise<void> {
  const box = await page.locator("canvas.maplibregl-canvas").boundingBox();
  if (box === null) throw new Error("no map canvas");
  for (const [dx, dy] of points) {
    await page.mouse.click(
      box.x + box.width / 2 + dx,
      box.y + box.height / 2 + dy,
    );
  }
}

const SQUARE: [number, number][] = [[-120, -90], [120, -90], [120, 90], [
  -120,
  90,
]];
const SMALL: [number, number][] = [[-30, -20], [30, -20], [0, 30]];

async function saved(page: Page): Promise<void> {
  await expect(editor(page)).toHaveAttribute("data-save", "saved");
}

/** Firefox: the border and a zone go in through the api, and the page takes over. */
async function drawThroughApi(
  page: Page,
  session: Session,
  mapId: string,
): Promise<void> {
  const draft = await session.call<Draft>("GET", `/v1/maps/${mapId}/draft`);
  const ring = [[7.409, 43.724], [7.440, 43.724], [7.440, 43.752], [
    7.409,
    43.752,
  ]];
  await session.call("POST", `/v1/maps/${mapId}/draft/lock`, {
    mapId,
    takeOver: true,
  });
  await session.call("POST", `/v1/maps/${mapId}/draft/edits`, {
    mapId,
    baseRevision: draft.revision,
    patch: [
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
          ring: [[7.42, 43.73], [7.425, 43.73], [7.42, 43.735]],
        }],
      },
    ],
  });
  await page.reload();
  await expect(editor(page)).toHaveAttribute("data-save", "readOnly");
  await page.getByRole("button", { name: "Take over" }).click();
  await saved(page);
}

test("an author draws a map, builds it, curates a station and publishes it", async ({ page, context, browserName }) => {
  const session = await signInWithMaps(context, env, { maps: [] });
  // A desktop window: the editor's panel is a side panel beside the map.
  await page.setViewportSize({ width: 1600, height: 1000 });

  // A new map, from the Maps tab.
  await page.goto(`${env.webUrl}/maps`);
  await expect(page.getByTestId("maps-empty")).toBeVisible();
  await page.getByRole("button", { name: "New map" }).first().click();
  await page.getByRole("textbox", { name: "Name" }).fill(
    "Monaco, trains and buses",
  );
  await page.getByRole("button", { name: "Create map" }).click();
  await expect(page).toHaveURL(/\/maps\/[^/]+\/edit$/);
  const mapId = new URL(page.url()).pathname.split("/")[2]!;
  await expect(editor(page)).toHaveAttribute("data-step", "basics");

  // Basics: the region and the time zone.
  const region = page.getByRole("textbox", { name: "Region" });
  await region.fill("europe/monaco");
  await region.press("Tab");
  const zone = page.getByRole("combobox", { name: "Time zone" });
  await zone.click();
  await zone.fill("Europe/Monaco");
  await page.getByRole("option", { name: "Europe/Monaco", exact: true })
    .click();
  await saved(page);

  if (browserName === "firefox") {
    await drawThroughApi(page, session, mapId);
  } else {
    // The border: an area drawn corner by corner.
    await step(page, /Borders/);
    await page.getByRole("button", { name: "Draw an area" }).click();
    // A press on the first corner closes the area (the sheet is down while drawing).
    await pressMap(page, [...SQUARE, SQUARE[0]!]);
    await expect(editor(page)).toHaveAttribute("data-parts", "1");
    await saved(page);

    // An exclusion zone inside it, with a label.
    await step(page, /Exclusions/);
    await page.getByRole("button", { name: "Draw a zone" }).click();
    await pressMap(page, [...SMALL, SMALL[0]!]);
    await expect(editor(page)).toHaveAttribute("data-zones", "1");
    const label = page.getByRole("textbox", { name: "What it is" });
    await label.fill("Building site");
    await label.press("Enter");
    await saved(page);
  }

  // Transit needs a build of the draft first.
  await step(page, /Transit/);
  await page.locator("[data-build-first]").getByRole("button", {
    name: "Build and check",
  }).click();
  await expect(editor(page)).not.toHaveAttribute("data-stations", "0");
  await page.getByRole("button", { name: "Tram", exact: true }).or(
    page.getByRole("button", { name: "Bus", exact: true }),
  )
    .first().click();
  await saved(page);

  // A station renamed through the curation route.
  await step(page, /Stations/);
  await page.getByRole("searchbox", { name: "Search stations" }).or(
    page.getByRole("combobox", { name: "Search stations" }),
  )
    .first().fill("Monaco");
  await page.locator("[data-station]").first().getByRole("button").first()
    .click();
  const name = page.locator("[data-station-detail]").getByRole("textbox", {
    name: "Name",
  });
  await name.fill("Monaco-Monte-Carlo (Gare)");
  await page.getByRole("button", { name: "Save name" }).click();
  await saved(page);

  let draft = await session.call<Draft>("GET", `/v1/maps/${mapId}/draft`);
  expect(draft.document.region).toBe("europe/monaco");
  expect(draft.document.border?.shapes).toHaveLength(1);
  expect(draft.document.exclusions).toHaveLength(1);
  expect(draft.document.transit?.overrides?.stations?.map((s) => s.rename))
    .toContain("Monaco-Monte-Carlo (Gare)");

  // Review: build again, read the warnings, write what changed, publish.
  await step(page, /Review/);
  await expect(editor(page)).toHaveAttribute("data-build", "stale");
  await page.getByRole("button", { name: /Build again|Build and check/ })
    .first().click();
  await expect(editor(page)).toHaveAttribute("data-build", "succeeded");
  const warnings = page.getByRole("checkbox", {
    name: /^I have read th(is|ese)$/,
  });
  for (const box of await warnings.all()) await box.check();
  await page.getByRole("textbox", { name: "What changed" }).fill(
    "First version: the principality, trains and buses.",
  );
  await page.getByRole("button", { name: "Publish version" }).last().click();
  await expect(page.getByText("Version 1 is published")).toBeVisible();

  const versions = await session.call<
    { items: { number: number; lifecycle: string; changelog: string }[] }
  >(
    "GET",
    `/v1/maps/${mapId}/versions`,
  );
  expect(versions.items).toEqual([
    expect.objectContaining({
      number: 1,
      lifecycle: "current",
      changelog: "First version: the principality, trains and buses.",
    }),
  ]);
  draft = await session.call<Draft>("GET", `/v1/maps/${mapId}/draft`);
  expect(draft.revision).toBeGreaterThan(0);

  // The map's page lists the version.
  await page.goto(`${env.webUrl}/maps/${mapId}`);
  const list = page.getByTestId("map-versions");
  await expect(list.locator('[data-version="1"]')).toContainText("Current");
});
