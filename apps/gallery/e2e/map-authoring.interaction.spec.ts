import { expect, type Page, test } from "@playwright/test";
import { expectAccessible, open, PHONE } from "./map-helpers.ts";
import { holdMapLibre } from "./stories.ts";

// Interaction tests for the panels the map editor screen adds (SCR-04a): the
// basics, the exclusion zones and the version list. They are DOM, so
// MapLibre is held back. The editor's map and the steps that share it are in
// `map-editor.interaction.spec.ts`.

const last = (page: Page) => page.locator("[data-last]");

test.beforeEach(async ({ page }) => {
  await holdMapLibre(page);
});

test("exclusions: the rule, Draw a zone, select one and label it", async ({ page }) => {
  await open(page, "map-exclusioneditor--default");
  const panel = page.locator("[data-exclusion-editor]");
  await expect(panel).toContainText(
    "Only include areas where all players feel safe.",
  );
  await expect(page.locator("[data-zone]")).toHaveCount(2);
  await expect(page.locator('[data-zone="zone-works"]')).toContainText(
    "Building site",
  );
  await expect(page.locator('[data-zone="zone-2"]')).toContainText("Zone 2");
  await page.getByRole("button", { name: "Draw a zone" }).click();
  await expect(last(page)).toHaveAttribute("data-last", "draw");
  await page.getByRole("button", { name: /^Delete .?Zone 2/ }).click();
  await expect(last(page)).toHaveAttribute("data-last", "delete zone-2");

  await open(page, "map-exclusioneditor--selected");
  const label = page.getByRole("textbox", { name: "What it is" });
  await expect(label).toHaveValue("Building site");
  await label.fill("Harbour works");
  await label.press("Enter");
  await expect(last(page)).toHaveAttribute(
    "data-last",
    "label zone-works Harbour works",
  );
  await expectAccessible(page);
});

test("exclusions: while drawing, Done waits for three corners", async ({ page }) => {
  await open(page, "map-exclusioneditor--drawing");
  await expect(page.locator('[data-drawing="exclusion"]')).toContainText(
    "Drawing a zone: 2 corners",
  );
  await expect(page.getByRole("button", { name: /^Done/ }))
    .toHaveAttribute(
      "aria-disabled",
      "true",
    );
  await page.getByRole("button", { name: "Undo corner" }).click();
  await expect(last(page)).toHaveAttribute("data-last", "undo corner");
});

test.describe("basics by touch", () => {
  // Firefox has no touch emulation: there the same picker is pressed with
  // the pointer (the iOS look picks the sheet either way).
  test.use({
    hasTouch: async ({ browserName }, use) => {
      await use(browserName !== "firefox");
    },
  });

  test("the time zone is picked from a sheet with a search", async ({ page, browserName }) => {
    const press = (locator: ReturnType<Page["locator"]>) =>
      browserName === "firefox" ? locator.click() : locator.tap();
    await open(page, "map-mapbasics--new", { look: "ios" }, PHONE);
    // A button, not a typing field: it opens the list in a sheet.
    const field = page.getByRole("button", { name: /Time zone/ });
    await press(field);
    const sheet = page.getByRole("dialog", { name: "Time zone" });
    await expect(sheet).toBeVisible();
    await sheet.getByRole("searchbox").or(sheet.getByRole("combobox")).first()
      .fill("Zur");
    await expect(sheet.getByRole("button")).toContainText(["Europe/Zurich"]);
    await press(sheet.getByRole("button", { name: "Europe/Zurich" }));
    await expect(sheet).toBeHidden();
    await expect(last(page)).toHaveAttribute("data-last", "zone Europe/Zurich");
    await expect(field).toContainText("Europe/Zurich");
    await expectAccessible(page);
  });
});

test("basics: what a build needs, no region asked, and text is reported when the field is left", async ({ page }) => {
  await open(page, "map-mapbasics--new");
  await expect(page.locator("[data-map-basics]")).toContainText(
    "Pick the map's time zone.",
  );
  // The region the data comes from is picked from the border, never typed.
  await expect(page.getByRole("textbox", { name: "Region" })).toHaveCount(0);
  const name = page.getByRole("textbox", { name: "Name" });
  await name.fill("Monaco");
  // Nothing is reported while typing.
  await expect(last(page)).toHaveAttribute("data-last", "");
  await name.press("Enter");
  await expect(last(page)).toHaveAttribute("data-last", "title Monaco");
  await expectAccessible(page);
});

test("build status: every state reads at a glance and opens the details", async ({ page }) => {
  await open(page, "map-buildstatus--states");
  const chip = (state: string) =>
    page.locator(`[data-build-status="${state}"]`);
  await expect(chip("none")).toContainText("Not built");
  await expect(chip("queued")).toContainText("Build waiting");
  await expect(chip("running")).toContainText("Building 3 of 8");
  await expect(chip("failed")).toContainText("Build failed · Show why");
  await expect(chip("stale")).toContainText("Draft changed since the build");
  await expect(chip("succeeded")).toContainText(/Built \d/);
  await chip("failed").getByRole("button").click();
  await expect(last(page)).toHaveAttribute("data-last", "open failed");
  await expectAccessible(page);
});

test("a failed build says why, offers Try again, and blocks publishing", async ({ page }) => {
  await open(page, "map-draftstatus--failed");
  const status = page.locator("[data-draft-status]");
  await expect(status).toHaveAttribute("data-build", "failed");
  await expect(status).toContainText("The build failed");
  await expect(status).toContainText(
    "The map is too large to build. Make the border smaller.",
  );
  await expect(status).not.toContainText("Built from this draft");
  await expect(status.getByRole("button", { name: "Publish version" }))
    .toHaveAttribute("aria-disabled", "true");
  await expect(status).toContainText(
    "The last build failed. Build again first.",
  );
  await status.getByRole("button", { name: "Try again" }).click();
  await expect(last(page)).toHaveAttribute("data-last", "build");
  await open(page, "map-draftstatus--queued");
  await expect(page.locator("[data-draft-status]")).toContainText(
    "Waiting for a builder",
  );
});

test("versions: the owner marks one as wrong after a question; a viewer cannot", async ({ page }) => {
  await open(page, "map-mapversionlist--owner");
  const current = page.locator('[data-version="3"]');
  await expect(current).toContainText("Current");
  await expect(page.locator('[data-version="2"]')).toContainText(
    "Marked wrong",
  );
  // A version marked wrong cannot be marked again.
  await expect(
    page.locator('[data-version="2"]').getByRole("button", { name: /^More/ }),
  ).toHaveCount(0);
  const more = current.getByRole("button", { name: /^More for version .?3/ });
  await more.click();
  await page.getByRole("menuitem", { name: "Mark as wrong" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("Mark version 3 as wrong?");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(last(page)).toHaveAttribute("data-last", "");
  await more.click();
  await page.getByRole("menuitem", { name: "Mark as wrong" }).click();
  await page.getByRole("alertdialog").getByRole("button", {
    name: "Mark as wrong",
  }).click();
  await expect(last(page)).toHaveAttribute("data-last", "deprecate mv_3");
  await current.getByRole("button", { name: "Map rules" }).click();
  await expect(last(page)).toHaveAttribute("data-last", "rules 3");

  await open(page, "map-mapversionlist--viewer", {}, PHONE);
  await expect(page.getByRole("button", { name: /^More/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Map rules" })).toHaveCount(3);
});

test("a new map: Build draft says why it waits, and a place found becomes the border", async ({ page }) => {
  await open(page, "map-mapeditorshell--new-map");
  const demo = page.locator("[data-editor-new-demo]");
  const build = page.getByRole("button", { name: "Build draft" });
  await expect(build).toHaveAttribute("aria-disabled", "true");
  await expect(build).toHaveAccessibleDescription(/Set the border first/);
  await expect(page.locator("[data-build-next]")).toContainText(
    "Set the border first. In Borders, find a place or draw an area.",
  );

  const search = page.getByRole("combobox", { name: "Find a place" });
  await search.fill("Monaco");
  await search.press("Enter");
  const results = page.getByRole("list", { name: "Boundaries found" });
  await expect(results.locator("[data-result]").first()).toContainText(
    "Monaco",
  );
  await results.locator("[data-result]").first().getByRole("button", {
    name: "Add",
  }).click();
  await expect(demo).not.toHaveAttribute("data-parts", "0");
  await expect(build).not.toHaveAttribute("aria-disabled", "true");
  await build.click();
  await expect(demo).toHaveAttribute("data-last", "build");
  await expectAccessible(page);
});

test("checks of one kind are one card with their subjects and one acknowledgement", async ({ page }) => {
  await open(page, "map-draftstatus--grouped");
  const card = page.locator('[data-code="CATEGORY_EMPTY"]');
  await expect(card).toHaveCount(1);
  await expect(card).toHaveAttribute("data-count", "3");
  await expect(card.locator("[data-subjects] li")).toHaveCount(3);
  await expect(card).toContainText("Museums");
  await card.getByRole("checkbox", { name: "I have read these" }).check();
  // One press acknowledges all three.
  await expect(page.locator("[data-last]")).toHaveAttribute(
    "data-last",
    "ack 3 true",
  );
});
