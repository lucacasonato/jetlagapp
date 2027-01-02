import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import {
  expectAccessible,
  NO_WEBGL2,
  open,
  PHONE,
  plain,
  ready,
} from "./map-helpers.ts";
import { holdMapLibre, HOSTED_TILES, newGalleryContext } from "./stories.ts";

// Interaction tests for the map authoring components (DS-11): the editor
// shell, the editor layer and the step panels. The checks that need the
// canvas run real MapLibre in software GL on one page and one map; the
// panels are DOM and run with MapLibre held back. The map data (union and
// subtract, handles, station rings) is tested in
// `packages/map/src/editor.test.ts`.

test.describe.configure({ timeout: 60_000 });

async function settled(page: Page): Promise<void> {
  await expect(page.locator("[data-map-state]")).toHaveAttribute(
    "data-settled",
    "true",
  );
}

/** Where on the page a point of the map is, from its centre. */
async function mapPoint(
  page: Page,
  dx: number,
  dy: number,
): Promise<[number, number]> {
  const box = await page.locator("canvas.maplibregl-canvas").boundingBox();
  if (box === null) throw new Error("no map canvas");
  return [box.x + box.width / 2 + dx, box.y + box.height / 2 + dy];
}

async function press(page: Page, dx: number, dy: number): Promise<void> {
  const [x, y] = await mapPoint(page, dx, dy);
  await page.mouse.click(x, y);
}

test.describe("Editing a border on the map", () => {
  test.describe.configure({ mode: "serial" });
  test.skip(({ browserName }) => browserName === "firefox", NO_WEBGL2);

  let context: BrowserContext | undefined;
  let page: Page;
  const errors: string[] = [];
  const demo = () => page.locator("[data-editor-demo]");
  const canvas = () => page.locator("canvas.maplibregl-canvas");

  test.beforeAll(async ({ browser }, { project }) => {
    context = await newGalleryContext(browser, project);
    page = await context.newPage();
    page.on("console", (m) => {
      if (m.type() === "error" || m.type() === "warning") errors.push(m.text());
    });
    await open(page, "map-mapeditorshell--border");
    await ready(page);
    await settled(page);
  });

  test.afterAll(async () => {
    await context?.close();
  });

  test("the side panel reserves its width and the map reflows beside it", async () => {
    expect(errors.filter((w) => /image|style|layer/i.test(w))).toEqual([]);
    const stage = page.locator("[data-editor-stage]");
    await expect(stage).toHaveAttribute("data-wp-side-panel", "open");
    const panel = await page.locator('[data-overlay-panel][data-layout="side"]')
      .boundingBox();
    const map = await canvas().boundingBox();
    expect(map!.x + map!.width).toBeLessThanOrEqual(panel!.x + 1);
  });

  test("an area is drawn corner by corner and closes on its first corner", async () => {
    await page.getByRole("button", { name: "Draw an area" }).click();
    await press(page, -120, -60);
    await press(page, 60, -90);
    await press(page, 40, 90);
    await expect(demo()).toHaveAttribute("data-drawing", "3");
    await expect(page.locator("[data-drawing]").first()).toBeAttached();
    await press(page, -120, -60);
    await expect(demo()).toHaveAttribute("data-parts", "4");
    await expect(demo()).toHaveAttribute("data-selected-part", /^part-new/);
    await expect(demo()).toHaveAttribute("data-history", "1/0");
  });

  test("a corner is dragged and the map stays put", async () => {
    await settled(page);
    const zoom = await page.locator("[data-map-state]").getAttribute(
      "data-zoom",
    );
    const [x, y] = await mapPoint(page, 40, 90);
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (let i = 1; i <= 10; i++) await page.mouse.move(x + i * 4, y + i * 3);
    await page.mouse.up();
    await expect(demo()).toHaveAttribute("data-history", "2/0");
    await expect(demo()).toHaveAttribute("data-selected-vertex", "2");
    await expect(page.locator("[data-map-state]")).toHaveAttribute(
      "data-zoom",
      zoom ?? "",
    );
    // The canvas did not pan: the first corner is still where it was.
    await press(page, -120, -60);
    await expect(demo()).toHaveAttribute("data-selected-vertex", "0");
  });

  test("corners are edited from the keyboard", async () => {
    const corners = () => demo().getAttribute("data-part-corners");
    const before = await corners();
    await canvas().focus();
    await page.keyboard.press("]");
    await expect(demo()).toHaveAttribute("data-selected-vertex", "1");
    await page.keyboard.press("ArrowRight");
    await expect(demo()).toHaveAttribute("data-history", "3/0");
    await page.keyboard.press("i");
    await expect(demo()).toHaveAttribute("data-selected-vertex", "2");
    await expect.poll(corners).not.toBe(before);
    await page.keyboard.press("Delete");
    await expect.poll(corners).toBe(before);
    await page.keyboard.press("Control+z");
    await expect.poll(corners).not.toBe(before);
    await page.getByRole("button", { name: "Redo" }).click();
    await expect.poll(corners).toBe(before);
    await expect(page.getByRole("status").filter({ hasText: /Corner \d/ }))
      .toHaveCount(1);
  });

  test("has no accessibility violations with the border drawn", async () => {
    await expectAccessible(page);
  });
});

test.describe("The editor on a phone", () => {
  test.skip(({ browserName }) => browserName === "firefox", NO_WEBGL2);

  test("the panel is a bottom sheet over the map, in dark", async ({ page }) => {
    await open(
      page,
      "map-mapeditorshell--transit",
      { look: "android", theme: "dark" },
      PHONE,
    );
    await ready(page);
    await settled(page);
    await expect(page.locator("[data-editor-stage]")).not.toHaveAttribute(
      "data-wp-side-panel",
      /./,
    );
    await expect(page.locator('[data-overlay-panel][data-layout="bottom"]'))
      .toBeVisible();
    await expectAccessible(page);
  });
});

// The panels, with MapLibre held back.
test.describe("Around the map", () => {
  test.beforeEach(async ({ page }) => {
    await holdMapLibre(page);
  });

  const demo = (page: Page) => page.locator("[data-editor-demo]");

  test("the steps switch the panel; undo and redo follow the history", async ({ page }) => {
    await open(page, "map-mapeditorshell--border");
    const steps = page.getByRole("navigation", { name: "Editor steps" });
    await steps.getByRole("button", { name: /Transit/ }).click();
    await expect(demo(page)).toHaveAttribute("data-step", "transit");
    await expect(steps.getByRole("button", { name: /Transit/ }))
      .toHaveAttribute("aria-current", "page");
    await expect(steps).toContainText("Has warnings");
    const undo = page.getByRole("button", { name: "Undo" });
    await expect(undo).toBeDisabled();
    await page.getByRole("checkbox", { name: /SNCF/ }).click();
    await expect(demo(page)).toHaveAttribute("data-history", "1/0");
    await page.keyboard.press("Control+z");
    await expect(demo(page)).toHaveAttribute("data-history", "0/1");
  });

  test("a boundary is found and added; a part becomes a cut-out", async ({ page }) => {
    await open(page, "map-mapeditorshell--border");
    // The panel lists nothing: the search and its results are in an overlay.
    await page.getByRole("button", { name: /^Find a place/ }).click();
    const overlay = page.getByRole("dialog", { name: "Find a place" });
    const search = overlay.getByRole("combobox", { name: "Find a place" });
    await expect(search).toBeFocused();
    await search.fill("Monaco");
    await search.press("Enter");
    const found = overlay.getByRole("option");
    await expect(found).toHaveCount(3);
    await expect.poll(plain(overlay.getByRole("listbox"))).toContain(
      "Quarter in Monaco",
    );
    const second = await found.nth(1).getAttribute("data-value");
    await found.nth(1).click();
    await expect(overlay).toHaveCount(0);
    // The pick is shown in the panel, and on the map, to add or cut out.
    const results = page.getByRole("list", { name: "Boundaries found" });
    await expect(results.getByRole("listitem")).toHaveCount(1);
    await expect(results.locator(`[data-result="${second}"]`)).toHaveCount(1);
    await results.getByRole("listitem").getByRole("button", {
      name: "Add",
    }).click();
    await expect(demo(page)).toHaveAttribute("data-parts", "4");
    await page.locator('[data-part="part-drawn"]').getByRole("button", {
      name: /^More for .?Area 1/,
    }).click();
    await page.getByRole("menuitem", { name: "Make it a cut-out" }).click();
    await expect(page.locator('[data-part="part-drawn"]')).toHaveAttribute(
      "data-mode",
      "subtract",
    );
  });

  test("the corner list inserts and removes corners", async ({ page }) => {
    await open(page, "map-mapeditorshell--border-corners");
    const corners = page.locator("[data-corners] li");
    await expect(corners).toHaveCount(6);
    await page.getByRole("button", { name: "Add a corner after corner 2" })
      .click();
    await expect(corners).toHaveCount(7);
    await page.getByRole("button", { name: "Remove corner 7" }).click();
    await expect(corners).toHaveCount(6);
  });

  test("a line's lines toggle, a mode turns off, a line lights its stations", async ({ page }) => {
    await open(page, "map-mapeditorshell--transit");
    await page.getByRole("button", { name: "Bus", exact: true }).click();
    const first = page.locator("[data-line]").first();
    await expect(first).toHaveAttribute("data-mode-off", "true");
    await expect(first.getByRole("checkbox")).toBeDisabled();
    await page.getByRole("button", { name: "Bus", exact: true }).click();
    await first.getByRole("button", { name: /^Show .* on the map$/ }).click();
    await expect(demo(page)).toHaveAttribute(
      "data-highlighted",
      (await first.getAttribute("data-line")) ?? "",
    );
  });

  test("a station is renamed, taken out and its duplicate merged", async ({ page }) => {
    await open(page, "map-mapeditorshell--stations");
    await page.getByText(/^Issues \d+$/).click();
    const rows = page.locator("[data-station]");
    await expect(rows).toHaveCount(2);
    await rows.first().getByRole("button").click();
    const detail = page.locator("[data-station-detail]");
    await expect(detail).toBeVisible();
    const name = detail.getByRole("textbox", { name: "Name" });
    await name.fill("Casino (Bus)");
    await expect(detail).toContainText("12 characters");
    await detail.getByRole("button", { name: "Save name" }).click();
    await expect(demo(page)).toHaveAttribute("data-history", "1/0");
    await detail.getByRole("switch", { name: "In the game" }).click();
    await expect(demo(page)).toHaveAttribute("data-station-states", "3");
    await page.getByRole("button", { name: "All stations" }).click();
    await page.getByRole("button", { name: "Add a station" }).click();
    await expect(page.locator("[data-placing]")).toContainText(
      "Press the map where the station is.",
    );
    await expectAccessible(page);
  });

  test("review: build, acknowledge, write the note, publish", async ({ page }) => {
    await open(page, "map-mapeditorshell--review");
    const publish = page.getByRole("button", { name: "Publish version" })
      .last();
    await expect(page.locator("[data-blocker]")).toContainText(
      "Acknowledge the 2 warnings first.",
    );
    for (
      const box of await page.getByRole("checkbox", {
        name: "I have read this",
      }).all()
    ) {
      await box.check();
    }
    await expect(page.locator("[data-blocker]")).toContainText(
      "Write what changed.",
    );
    await page.getByRole("textbox", { name: "What changed" }).fill(
      "Merged the Casino stops",
    );
    await expect(page.locator("[data-blocker]")).toHaveCount(0);
    await publish.click();
    await expect(page.locator("[data-draft-status]")).toContainText(
      "Version 5 is published",
    );
  });

  test("read-only: undo is off and Take over gives the draft back", async ({ page }) => {
    await open(page, "map-mapeditorshell--read-only", { look: "ios" }, PHONE);
    await expect(page.getByRole("button", { name: "Undo" })).toBeDisabled();
    await expect.poll(plain(page.locator("[data-save]"))).toContain(
      "Read-only",
    );
    await page.getByRole("button", { name: "Take over" }).click();
    await expect(page.locator("[data-map-editor]")).toHaveAttribute(
      "data-save-state",
      "saved",
    );
    await expectAccessible(page);
  });

  test("on a phone the sheet drops to its header while drawing", async ({ page }) => {
    await open(page, "map-mapeditorshell--border", { look: "ios" }, PHONE);
    const sheet = page.locator('[data-overlay-panel][data-layout="bottom"]');
    await expect(sheet).toHaveAttribute("data-detent", "medium");
    const stage = page.locator("[data-editor-stage]");
    const full = Number(await stage.getAttribute("data-covered"));
    expect(full).toBeGreaterThan(200);
    await page.getByRole("button", { name: "Draw an area" }).click();
    await expect(sheet).toHaveAttribute("data-detent", "peek");
    await expect.poll(async () =>
      Number(await stage.getAttribute("data-covered"))
    )
      .toBeLessThan(full / 2);
    await page.getByRole("button", { name: "Expand sheet" }).click();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(sheet).toHaveAttribute("data-detent", "medium");
  });

  test("Publish says why it waits, in the bar and at the bottom of the phone sheet", async ({ page }) => {
    await open(page, "map-mapeditorshell--review");
    const bar = page.locator("header").getByRole("button", {
      name: "Publish version",
    });
    await expect(bar).toHaveAttribute("aria-disabled", "true");
    await expect(bar).toHaveAccessibleDescription(
      /Acknowledge the 2 warnings first/,
    );
    await open(page, "map-mapeditorshell--review", { look: "android" }, PHONE);
    const docked = page.locator(".publish[data-docked]");
    await expect(docked.getByRole("button", { name: "Publish version" }))
      .toBeInViewport();
  });

  test("the panels report what is pressed", async ({ page }) => {
    await open(page, "map-draftstatus--errors");
    await page.getByRole("button", { name: "Fix it" }).click();
    await expect(page.locator("[data-last]")).toHaveAttribute(
      "data-last",
      "fix 0",
    );
    await expect(page.getByRole("button", { name: "Publish version" }))
      .toHaveAttribute("aria-disabled", "true");
  });
});

test.describe("A new map, before its first build", () => {
  test.skip(({ browserName }) => browserName === "firefox", NO_WEBGL2);

  test("the hosted world map is drawn (stubbed tiles), with its credits", async ({ page }) => {
    const asked: string[] = [];
    page.on("request", (r) => {
      if (r.url().startsWith(HOSTED_TILES)) {
        asked.push(new URL(r.url()).pathname);
      }
    });
    await open(page, "map-mapeditorshell--new-map");
    await ready(page);
    // The TileJSON, then tiles: all answered by the stub, never OpenFreeMap.
    expect(asked).toContain("/planet");
    expect(asked.some((p) => p.startsWith("/stub/"))).toBe(true);
    await expect(page.locator("canvas.maplibregl-canvas")).toBeVisible();
    // Both credits stay on the map, not only behind the Credits button.
    await expect(
      page.getByText("© OpenStreetMap contributors · OpenFreeMap").first(),
    ).toBeVisible();
    // The map pans and zooms: zoom in from the world.
    const before = await page.locator("[data-map-state]").getAttribute(
      "data-zoom",
    );
    expect(before).not.toBeNull();
    await page.getByRole("button", { name: "Zoom in" }).click();
    await expect(page.locator("[data-map-state]")).not.toHaveAttribute(
      "data-zoom",
      before!,
    );
  });
});

test.describe("While a build runs", () => {
  test.skip(({ browserName }) => browserName === "firefox", NO_WEBGL2);

  test("a build's progress arriving never snaps the zoom back", async ({ page }) => {
    await open(page, "map-mapeditorshell--border-building");
    await ready(page);
    await settled(page);
    const map = page.locator("[data-map-state]");
    const demo = page.locator("[data-editor-demo]");
    const framed = await map.getAttribute("data-zoom");
    await page.getByRole("button", { name: "Zoom in" }).click();
    await expect(map).not.toHaveAttribute("data-zoom", framed!);
    await settled(page);
    const zoomed = await map.getAttribute("data-zoom");
    // Progress updates arrive (a new step every quarter second).
    const from = Number(await demo.getAttribute("data-ticks"));
    await expect.poll(async () => Number(await demo.getAttribute("data-ticks")))
      .toBeGreaterThan(from + 4);
    await settled(page);
    await expect(map).toHaveAttribute("data-zoom", zoomed!);
  });
});
