// The map editor (SCR-04a, 03 §4.1) against the local stack: an author makes
// a map, fills in the basics, draws the border and an exclusion zone, builds
// it, picks transit, renames a station and publishes the fixture region. The
// stack's map pipeline is the e2e fixture pipeline
// (`src/run/fixture-pipeline.ts`): every build is the Monaco fixture.
//
// Drawing needs the map's canvas, and Firefox here has no WebGL 2 (as in the
// gallery's editor tests): there the spec writes the border and the zone
// through the api, and the page takes the draft over, which tests the lock.
//
// Before a build the editor draws a hosted world map (OpenFreeMap). Its tiles
// are answered in the browser (`src/hosted-tiles.ts`), and the border search
// asks the stack's stub Nominatim (`src/run/fixture-places.ts`): no test
// reaches either real service.
import { expect, type Page, test } from "@playwright/test";
import { type Session, signInWithMaps } from "../src/accounts.ts";
import { e2eEnv } from "../src/env.ts";
import { type HostedTiles, stubHostedTiles } from "../src/hosted-tiles.ts";

const env = e2eEnv();

// The tile stub is a page route; the app's service worker stays out of the way.
test.use({ serviceWorkers: "block" });

let tiles: HostedTiles;
test.beforeEach(async ({ page }) => {
  tiles = await stubHostedTiles(page);
});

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

/** Picks the time zone: the field opens a search overlay, where the list is. */
async function pickZone(page: Page, zone: string): Promise<void> {
  await page.getByRole("button", { name: /^Time zone/ }).click();
  const overlay = page.getByRole("dialog", { name: "Time zone" });
  await overlay.getByRole("combobox").fill(zone);
  await overlay.getByRole("option", { name: zone, exact: true }).click();
  await expect(overlay).toHaveCount(0);
}

/** Finds a place by name and picks its first boundary, in the search overlay. */
async function findPlace(page: Page, name: string): Promise<void> {
  await page.getByRole("button", { name: /^Find a place/ }).click();
  const overlay = page.getByRole("dialog", { name: "Find a place" });
  const field = overlay.getByRole("combobox", { name: "Find a place" });
  await field.fill(name);
  await field.press("Enter");
  await overlay.getByRole("option").first().click();
  await expect(overlay).toHaveCount(0);
}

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

  // Basics: the time zone (the region is picked from the border).
  await pickZone(page, "Europe/Monaco");
  await saved(page);

  if (browserName === "firefox") {
    await drawThroughApi(page, session, mapId);
  } else {
    // The border: an area drawn corner by corner.
    await step(page, /Borders/);
    await page.getByRole("button", { name: "Draw an area", exact: true })
      .click();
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
    name: "Build draft",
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
  expect(draft.document.border?.shapes).toHaveLength(1);
  expect(draft.document.exclusions).toHaveLength(1);
  expect(draft.document.transit?.overrides?.stations?.map((s) => s.rename))
    .toContain("Monaco-Monte-Carlo (Gare)");

  // Review: build again, read the warnings, write what changed, publish.
  await step(page, /Review/);
  await expect(editor(page)).toHaveAttribute("data-build", "stale");
  await page.getByRole("button", { name: /Build again|Build draft/ })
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

test("a new map: a world map from the start, the border found by name, built and published", async ({ page, context, browserName }) => {
  const session = await signInWithMaps(context, env, { maps: [] });
  await page.setViewportSize({ width: 1600, height: 1000 });

  await page.goto(`${env.webUrl}/maps`);
  await page.getByRole("button", { name: "New map" }).first().click();
  await page.getByRole("textbox", { name: "Name" }).fill("Monaco, by name");
  await page.getByRole("button", { name: "Create map" }).click();
  await expect(page).toHaveURL(/\/maps\/[^/]+\/edit$/);
  const mapId = new URL(page.url()).pathname.split("/")[2]!;
  await expect(editor(page)).toHaveAttribute("data-step", "basics");

  // No build yet, and still a map: the hosted world map, with its credits.
  await expect(page.locator("[data-basemap-fallback]")).toContainText(
    "World map until the first build",
  );
  if (browserName !== "firefox") {
    await expect(page.locator("[data-map-state]")).toHaveAttribute(
      "data-map-state",
      "ready",
    );
    await expect.poll(() => tiles.asked).toContain("/planet");
    await expect(
      page.getByText("© OpenStreetMap contributors · OpenFreeMap").first(),
    ).toBeVisible();
  }

  // Basics (the time zone; the region comes from the place found), then on
  // to the border.
  await pickZone(page, "Europe/Monaco");
  await saved(page);
  await page.getByRole("button", { name: "Next: Borders" }).click();
  await expect(editor(page)).toHaveAttribute("data-step", "border");

  // Build draft is there from the start and says what it waits for.
  const build = page.locator("[data-build-next]").getByRole("button", {
    name: "Build draft",
  });
  await expect(build).toHaveAttribute("aria-disabled", "true");
  await expect(page.locator("[data-build-next]")).toContainText(
    "Set the border first.",
  );

  // The border, found by name (the stack's stub Nominatim answers).
  await findPlace(page, "Monaco");
  const result = page.getByRole("list", { name: "Boundaries found" })
    .locator("[data-result]").first();
  await expect(result).toContainText("Monaco");
  await expect(result).toContainText("Country");
  await result.getByRole("button", { name: "Add" }).click();
  await expect(editor(page)).toHaveAttribute("data-parts", "1");
  await saved(page);

  // Now it builds; the build's own basemap replaces the world map.
  await expect(build).not.toHaveAttribute("aria-disabled", "true");
  await build.click();
  await expect(editor(page)).toHaveAttribute("data-build", "succeeded");
  await expect(page.locator("[data-basemap-fallback]")).toHaveCount(0);

  const draft = await session.call<
    {
      document: {
        region?: string;
        border?: { shapes?: { name?: string }[] };
      };
    }
  >("GET", `/v1/maps/${mapId}/draft`);
  expect(draft.document.border?.shapes?.map((s) => s.name)).toEqual([
    "Monaco",
  ]);
  // Review: the region the server picked from the border, and its size.
  await step(page, /Review/);
  await expect(page.locator("[data-region]")).toContainText(
    /Monaco\W+, \W*Europe\W* · 1 MB/,
  );
  await expect(page.locator("[data-region]")).toHaveAttribute(
    "data-region",
    "ok",
  );
  // The bar says the build is done, on every step.
  await expect(page.locator('[data-build-status="succeeded"]')).toContainText(
    "Built",
  );
  const warnings = page.getByRole("checkbox", {
    name: /^I have read th(is|ese)$/,
  });
  for (const box of await warnings.all()) await box.check();
  await page.getByRole("textbox", { name: "What changed" }).fill(
    "First version: the principality, found by name.",
  );
  await page.getByRole("button", { name: "Publish version" }).last().click();
  await expect(page.getByText("Version 1 is published")).toBeVisible();
});

test("drawing keeps the side panel open on a wide window; on a phone a drawing bar has Done and Cancel", async ({ page, context, browserName }) => {
  const session = await signInWithMaps(context, env, { maps: [] });
  const map = await session.call<{ id: string }>("POST", "/v1/maps", {
    title: "Drawn by hand",
  });
  // Firefox here has no WebGL 2: the panels are checked, not the presses.
  const canDraw = browserName !== "firefox";
  const panel = page.locator("[data-overlay-panel]");
  const drawArea = page.getByRole("button", {
    name: "Draw an area",
    exact: true,
  });

  // A wide window: the panel stays open beside the map while drawing.
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto(`${env.webUrl}/maps/${map.id}/edit`);
  await step(page, /Borders/);
  await expect(panel).toHaveAttribute("data-layout", "side");
  await drawArea.click();
  const drawing = panel.locator('[data-drawing="add"]');
  await expect(drawing).toContainText("Drawing an area: 0 corners");
  await expect(drawing.getByRole("button", { name: "Cancel" })).toBeVisible();
  await expect(drawing.getByRole("button", { name: /^Done/ }))
    .toBeVisible();
  await expect(panel).not.toHaveAttribute("data-detent", "peek");
  await expect(page.locator("[data-draw-bar]")).toHaveCount(0);
  if (canDraw) {
    await pressMap(page, [[-120, -90], [120, -90], [0, 90]]);
    // The area so far, in the panel.
    await expect(panel.locator("[data-drawing-area]")).toContainText(
      "This area:",
    );
    await drawing.getByRole("button", { name: /^Done/ }).click();
    await expect(editor(page)).toHaveAttribute("data-parts", "1");
  } else {
    await drawing.getByRole("button", { name: "Cancel" }).click();
  }
  await expect(panel.locator("[data-drawing]")).toHaveCount(0);
  await saved(page);

  // A phone: the sheet drops to its header and a bar over the map has
  // Done and Cancel; the sheet comes back after either.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(panel).toHaveAttribute("data-layout", "bottom");
  const before = await panel.getAttribute("data-detent");
  await drawArea.click();
  const bar = page.locator("[data-draw-bar]");
  await expect(panel).toHaveAttribute("data-detent", "peek");
  await expect(bar).toContainText("Drawing an area: 0 corners");
  await bar.getByRole("button", { name: "Cancel" }).click();
  await expect(bar).toHaveCount(0);
  await expect(panel).not.toHaveAttribute("data-detent", "peek");
  if (before !== null && before !== "peek") {
    await expect(panel).toHaveAttribute("data-detent", "medium");
  }
  if (canDraw) {
    await drawArea.click();
    await expect(bar).toBeVisible();
    await expect(panel).toHaveAttribute("data-detent", "peek");
    await expect(bar.getByRole("button", { name: /^Done/ }))
      .toHaveAttribute("aria-disabled", "true");
    // Press once the sheet is down (it eases there; a tap on it raises it).
    await expect.poll(async () =>
      Number(
        await page.locator("[data-editor-stage]").getAttribute("data-covered"),
      )
    ).toBeLessThan(150);
    await pressMap(page, [[-60, -40], [60, -40], [0, 60]]);
    await expect(bar).toContainText("Drawing an area: 3 corners");
    await bar.getByRole("button", { name: /^Done/ }).click();
    await expect(editor(page)).toHaveAttribute("data-parts", "2");
    await expect(bar).toHaveCount(0);
    await expect(panel).toHaveAttribute("data-detent", "medium");
  }
});
