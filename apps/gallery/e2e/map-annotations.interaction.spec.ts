import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import {
  expectAccessible,
  NO_WEBGL2,
  open,
  PHONE,
  plain,
  ready,
} from "./map-helpers.ts";
import { holdMapLibre, newGalleryContext } from "./stories.ts";

// Interaction tests for the seekers' annotations (DS-24): the layer, the
// toolbar, the editor sheet and the list. Like the other map specs, the
// checks that need the canvas run real MapLibre in software GL and share one
// page and one map; the rest run with MapLibre held back and read the DOM.
// The GL data (kinds, emphasis, the draft, simplification) is tested in
// `packages/map/src/annotations.test.ts`.

test.describe.configure({ timeout: 60_000 });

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

/** Waits until the text of `locator`, without bidi isolation marks, has `text`. */
async function expectText(
  locator: ReturnType<Page["locator"]>,
  text: string | RegExp,
): Promise<void> {
  if (typeof text === "string") {
    await expect.poll(plain(locator)).toContain(text);
  } else await expect.poll(plain(locator)).toMatch(text);
}

/**
 * Waits until the map has drawn everything it was given: tiles can be in
 * before the annotations are placed.
 */
async function settled(page: Page): Promise<void> {
  await expect(page.locator("[data-map-state]")).toHaveAttribute(
    "data-settled",
    "true",
  );
}

async function tap(page: Page, dx: number, dy: number): Promise<void> {
  const [x, y] = await mapPoint(page, dx, dy);
  await page.mouse.click(x, y);
}

// Drawing every kind on an empty map, one page and one map. Each test leaves
// the page usable for the next, and the order is the order of state.
test.describe("Drawing on the map", () => {
  test.describe.configure({ mode: "serial" });
  test.skip(({ browserName }) => browserName === "firefox", NO_WEBGL2);

  let context: BrowserContext | undefined;
  let page: Page;
  const errors: string[] = [];
  const demo = () => page.locator("[data-annotation-count]");
  const list = () => page.locator("[data-annotation-list]");
  const tool = (name: string) =>
    page.getByRole("group", { name: "Drawing tools" }).getByRole("button", {
      name,
      exact: true,
    });
  const canvas = () => page.locator("canvas.maplibregl-canvas");

  test.beforeAll(async ({ browser }, { project }) => {
    context = await newGalleryContext(browser, project);
    page = await context.newPage();
    page.on("console", (m) => {
      if (m.type() === "error" || m.type() === "warning") errors.push(m.text());
    });
    await open(page, "map-annotationlayer--empty");
    await ready(page);
    await settled(page);
  });

  test.afterAll(async () => {
    await context?.close();
  });

  test("starts empty, with every image its layers name", async () => {
    expect(errors.filter((w) => /image|style|layer/i.test(w))).toEqual([]);
    await expect(list()).toContainText("No notes yet.");
    // A wide map has the rail at the top start.
    await expect(page.locator("[data-annotation-toolbar]")).toHaveAttribute(
      "data-shape",
      "rail",
    );
  });

  test("a pin: tap, write a note, save", async () => {
    await tool("Pin").click();
    await expect(tool("Pin")).toHaveAttribute("aria-pressed", "true");
    await tap(page, -120, -80);
    const sheet = page.getByRole("dialog", { name: "Pin" });
    await expect(sheet).toBeVisible();
    await sheet.getByRole("textbox", { name: "Note" }).fill("Fountain");
    await sheet.getByRole("button", { name: "Save" }).click();
    await expect(sheet).toBeHidden();
    await expect(demo()).toHaveAttribute("data-annotation-count", "1");
    await expectText(list(), "Pin: Fountain");
  });

  test("a tap selects it; Delete removes it and undo brings it back", async () => {
    await page.getByRole("button", { name: "Done" }).click();
    await expect(demo()).not.toHaveAttribute("data-tool", /./);
    await tap(page, -120, -80);
    await expect(demo()).toHaveAttribute("data-selected", /^ann_/);
    const row = page.locator('[data-actions="selection"]');
    await expectText(row, "Pin: Fountain");
    await row.getByRole("button", { name: "Delete" }).click();
    await expect(demo()).toHaveAttribute("data-annotation-count", "0");
    await canvas().focus();
    await page.keyboard.press("Control+z");
    await expect(demo()).toHaveAttribute("data-annotation-count", "1");
  });

  test("a label needs its text", async () => {
    await canvas().focus();
    await page.keyboard.press("t");
    await expect(tool("Label")).toHaveAttribute("aria-pressed", "true");
    await tap(page, 110, -110);
    const sheet = page.getByRole("dialog", { name: "Label" });
    await sheet.getByRole("button", { name: "Save" }).click();
    await expect(sheet).toContainText("Write what the label says.");
    await sheet.getByRole("textbox", { name: "Label text" }).fill("Harbour");
    await sheet.getByRole("button", { name: "Save" }).click();
    await expectText(list(), "Label: Harbour");
  });

  test("a station mark from the keyboard: the cross, then Enter", async () => {
    await canvas().focus();
    await page.keyboard.press("s");
    await expect(tool("Mark")).toHaveAttribute("aria-pressed", "true");
    await canvas().focus();
    await expect(page.locator("[data-annotation-crosshair]")).toBeVisible();
    await page.keyboard.press("Enter");
    const sheet = page.getByRole("dialog", { name: "Station mark" });
    await expect(sheet).toContainText("Station:");
    await sheet.getByRole("radio", { name: "Suspect" }).check();
    await sheet.getByRole("button", { name: "Save" }).click();
    await expectText(list(), ", suspect");
  });

  test("an area: tap corners, undo one, close it on the first", async () => {
    await tool("Area").click();
    await tap(page, 60, 60);
    await tap(page, 180, 70);
    await tap(page, 150, 170);
    await expect(demo()).toHaveAttribute("data-draft-points", "3");
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(demo()).toHaveAttribute("data-draft-points", "2");
    await tap(page, 150, 170);
    await tap(page, 60, 60);
    const sheet = page.getByRole("dialog", { name: "Area" });
    await sheet.getByRole("radio", { name: /Rule out/ }).check();
    await sheet.getByRole("button", { name: "Save" }).click();
    await expect(list()).toContainText("Ruled-out area");
    await expect(demo()).toHaveAttribute("data-draft-points", "0");
  });

  test("a freehand line: drag to draw, the map stays put", async () => {
    await tool("Line").click();
    const before = await page.locator("[data-map-state]").getAttribute(
      "data-zoom",
    );
    const [x, y] = await mapPoint(page, -200, 150);
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (let i = 1; i <= 24; i++) {
      await page.mouse.move(x + i * 14, y + Math.sin(i / 3) * 20);
    }
    await page.mouse.up();
    await expectText(list(), /Line, [\d.,]+ m long/);
    await expect(demo()).toHaveAttribute("data-draft-points", "0");
    await expect(page.locator("[data-map-state]")).toHaveAttribute(
      "data-zoom",
      before ?? "",
    );
  });

  test("the mouse over an annotation marks it hovered", async () => {
    await page.getByRole("button", { name: "Done" }).click();
    const [x, y] = await mapPoint(page, -200 + 12 * 14, 150 + Math.sin(4) * 20);
    await page.mouse.move(x, y);
    await expect(demo()).toHaveAttribute("data-hovered", /^ann_/);
  });

  test("measuring adds nothing to the map's notes", async () => {
    await canvas().focus();
    await page.keyboard.press("m");
    await tap(page, -250, -150);
    await tap(page, 50, -150);
    await expect(page.locator("[data-measured]")).toContainText(/\d/);
    await canvas().focus();
    await page.keyboard.press("Escape");
    await expect(demo()).not.toHaveAttribute("data-tool", /./);
    await expect(demo()).toHaveAttribute("data-draft-points", "0");
    await expect(demo()).toHaveAttribute("data-annotation-count", "5");
  });

  test("a list row selects its annotation and moves the map to it", async () => {
    const row = page.getByRole("button", { name: /^Label: .?Harbour/ });
    await row.click();
    await expect(demo()).toHaveAttribute("data-selected", /^ann_/);
    await expect(page.locator("[data-map-state]")).toHaveAttribute(
      "data-zoom",
      "16.00",
    );
  });

  test("has no accessibility violations with annotations drawn", async () => {
    await expectAccessible(page);
  });
});

test.describe("Every kind on a phone", () => {
  test.skip(({ browserName }) => browserName === "firefox", NO_WEBGL2);

  test("draws in dark, with the bar at the bottom and the controls above it", async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (m) => {
      if (m.type() === "error" || m.type() === "warning") errors.push(m.text());
    });
    await open(
      page,
      "map-annotationlayer--all-kinds",
      { look: "android", theme: "dark" },
      PHONE,
    );
    await ready(page);
    await settled(page);
    expect(errors.filter((w) => /image|style|layer/i.test(w))).toEqual([]);
    await expect(page.locator("[data-annotation-toolbar]")).toHaveAttribute(
      "data-shape",
      "bar",
    );
    const inset = await page.locator("[data-map-state]").evaluate((e) =>
      parseFloat(getComputedStyle(e).getPropertyValue("--map-overlay-bottom"))
    );
    expect(inset).toBeGreaterThan(48);
    // The controls sit above the bar.
    const controls = await page.getByRole("group", { name: "Map controls" })
      .boundingBox();
    const bar = await page.locator("[data-annotation-toolbar] .panel")
      .boundingBox();
    expect(controls!.y + controls!.height).toBeLessThanOrEqual(bar!.y);
    await expectAccessible(page);
  });
});

// The toolbar, the editor and the list, with MapLibre held back.
test.describe("Around the annotations", () => {
  test.beforeEach(async ({ page }) => {
    await holdMapLibre(page);
  });

  test("with a selection open on a phone, the credit folds into its button", async ({ page }) => {
    await open(page, "map-annotationlayer--selected", { look: "ios" }, PHONE);
    await expect(page.locator('[data-actions="selection"]')).toBeVisible();
    await expect(page.getByRole("button", { name: "Credits" })).toBeVisible();
    const credit = page.getByText("© OpenStreetMap contributors", {
      exact: true,
    }).first();
    await expect(credit).toBeHidden();
    await page.getByRole("button", { name: "Close" }).click();
    await expect(credit).toBeVisible();
  });

  test("the list is there while the map loads", async ({ page }) => {
    await open(page, "map-annotationlayer--all-kinds");
    const rows = page.locator("[data-annotation-list] li");
    await expect(rows).toHaveCount(12);
    for (
      const text of [
        "Ruled-out area: Checked the whole block",
        "Focus area",
        "Pin: Meet at the fountain",
        "Label: Harbour side",
        "photo does not match",
      ]
    ) {
      await expectText(page.locator("[data-annotation-list]"), text);
    }
    await expect(rows.filter({ hasText: "Pin without a note" })).toContainText(
      "Not synced yet",
    );
  });

  test("tools are toggles with shortcuts; Done turns the tool off", async ({ page }) => {
    await open(page, "map-annotationtoolbar--default");
    const bar = page.locator('.stand-in[data-layout="bar"]');
    const stage = page.locator("[data-presses]");
    const line = bar.getByRole("button", { name: "Line", exact: true });
    await expect(line).toHaveAttribute("aria-keyshortcuts", "L");
    await line.click();
    await expect(line).toHaveAttribute("aria-pressed", "true");
    await expect(stage).toHaveAttribute("data-tool", "line");
    await line.click();
    await expect(stage).toHaveAttribute("data-tool", "");
    await line.focus();
    await page.keyboard.press("m");
    await expect(stage).toHaveAttribute("data-tool", "measure");
    await expect(bar).toContainText("Tap points to measure along them.");
    await bar.getByRole("button", { name: "Done" }).click();
    await expect(stage).toHaveAttribute("data-presses", "done");
    await expect(stage).toHaveAttribute("data-tool", "");
  });

  test("a selection offers Edit, Delete and Close", async ({ page }) => {
    await open(page, "map-annotationtoolbar--selection");
    const bar = page.locator('.stand-in[data-layout="bar"]');
    const stage = page.locator("[data-presses]");
    await expectText(bar, "Pin: Meet at the fountain");
    await bar.getByRole("button", { name: "Edit" }).click();
    await bar.getByRole("button", { name: "Delete" }).click();
    await expect(stage).toHaveAttribute("data-presses", "edit delete");
    await bar.getByRole("button", { name: "Close" }).click();
    await expect(bar).not.toContainText("Meet at the fountain");
  });

  test("the editor saves a label only with text", async ({ page }) => {
    await open(page, "map-annotationeditor--label");
    const sheet = page.getByRole("dialog", { name: "Label" });
    await sheet.getByRole("button", { name: "Save" }).click();
    await expect(sheet).toContainText("Write what the label says.");
    await sheet.getByRole("textbox", { name: "Label text" }).fill("  Casino  ");
    await sheet.getByRole("button", { name: "Save" }).click();
    await expect(sheet).toBeHidden();
    const saved = await page.locator("[data-saved]").getAttribute("data-saved");
    expect(JSON.parse(saved ?? "{}")).toMatchObject({
      kind: "label",
      text: "Casino",
    });
  });

  test("the editor sets an area's purpose and note", async ({ page }) => {
    await open(page, "map-annotationeditor--area");
    const sheet = page.getByRole("dialog", { name: "Area" });
    await sheet.getByRole("radio", { name: /Focus/ }).check();
    await sheet.getByRole("textbox", { name: "Note" }).fill("Look here");
    await sheet.getByRole("button", { name: "Save" }).click();
    const saved = await page.locator("[data-saved]").getAttribute("data-saved");
    expect(JSON.parse(saved ?? "{}")).toMatchObject({
      kind: "area",
      purpose: "focus",
      note: "Look here",
    });
  });

  test("the editor deletes an existing station mark, and closing it changes nothing", async ({ page }) => {
    await open(page, "map-annotationeditor--station-mark");
    const sheet = page.getByRole("dialog", { name: "Station mark" });
    await expectText(sheet, "Station: Monte-Carlo");
    await expect(sheet.getByRole("radio", { name: "Suspect" })).toBeChecked();
    await sheet.getByRole("button", { name: "Close" }).click();
    await expect(page.locator("[data-saved]")).toHaveAttribute(
      "data-saved",
      "",
    );
    await page.getByRole("button", { name: "Open the editor again" }).click();
    await page.getByRole("dialog", { name: "Station mark" }).getByRole(
      "button",
      { name: "Delete" },
    ).click();
    await expect(page.locator("[data-deleted]")).toBeAttached();
  });

  test("a list row selects, and its menu edits and deletes", async ({ page }) => {
    await open(page, "map-annotationlist--default");
    const stage = page.locator("[data-last]");
    await page.getByRole("button", { name: /^Label: .?Harbour side/ }).click();
    await expect(stage).toHaveAttribute("data-selected", /07$/);
    await page.getByRole("button", { name: /^Label: .?Harbour side/ }).click();
    await expect(stage).not.toHaveAttribute("data-selected", /./);
    await page.getByRole("button", { name: "More actions" }).first().click();
    await page.getByRole("menuitem", { name: "Delete" }).click();
    await expect(stage).toHaveAttribute("data-last", /^delete ann_.*01$/);
    await expectAccessible(page);
  });
});
