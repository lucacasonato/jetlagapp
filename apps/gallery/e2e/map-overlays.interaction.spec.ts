import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import {
  expectAccessible,
  NO_WEBGL2,
  open,
  openSummary,
  plain,
  ready,
} from "./map-helpers.ts";
import { holdMapLibre, newGalleryContext } from "./stories.ts";

// Interaction tests for the map overlays (DS-10b): question geometry, the
// elimination mask and the answer explanation. Like the other map specs they
// run real MapLibre in software GL, which costs seconds per map, so:
// - the checks that need the canvas share a page per story and open as few
//   maps as they can;
// - the rest run with MapLibre held back and read the DOM around the map.
// The geometry itself (regions, sides, labels, what a seeker never gets) is
// tested as data in `packages/map/src/overlays.test.ts`.

test.describe.configure({ timeout: 60_000 });

// One map with a question on it. Each test leaves the page usable for the
// next, and the order is the order of state.
test.describe("A question on the map", () => {
  test.describe.configure({ mode: "serial" });
  test.skip(({ browserName }) => browserName === "firefox", NO_WEBGL2);

  let context: BrowserContext | undefined;
  let page: Page;
  const errors: string[] = [];

  test.beforeAll(async ({ browser }, { project }) => {
    context = await newGalleryContext(browser, project);
    page = await context.newPage();
    page.on("console", (m) => {
      if (m.type() === "error" || m.type() === "warning") {
        errors.push(m.text());
      }
    });
    await open(page, "map-questiongeometryoverlay--radar");
    await ready(page);
  });

  test.afterAll(async () => {
    await context?.close();
  });

  test("draws the preview with every image its layers name, and the legend explains it", async () => {
    await expect(page.locator("[data-map-state]")).toHaveAttribute(
      "data-map-state",
      "ready",
    );
    // A layer that names an image the surface did not draw logs a warning.
    expect(errors.filter((w) => /image|style|layer/i.test(w))).toEqual([]);
    const legend = page.getByRole("region", { name: "Legend" }).first();
    for (
      const text of [
        "Yes side, solid",
        "No side, hatched",
        "Radius or dividing line, dashed",
        "Where the seekers asked, a star",
      ]
    ) {
      await expect(legend).toContainText(text);
    }
  });

  test("the result keeps the answered side only, and the legend follows", async () => {
    await page.getByRole("button", { name: "Show the result" }).click();
    const legend = page.getByRole("region", { name: "Legend" }).first();
    await expect(legend).toContainText("Yes side, solid");
    await expect(legend).not.toContainText("No side, hatched");
    await page.getByRole("button", { name: "Show the preview" }).click();
    await expect(legend).toContainText("No side, hatched");
  });

  test("the summary says what the question shows", async () => {
    const summary = await openSummary(page);
    await expect(summary).toContainText("Questions drawn on the map");
    await expect(summary).toContainText("Radar: a circle of 450 m");
    await expect(summary).toContainText("Question shapes");
  });

  test("the layer list switches the question shapes off", async () => {
    await page.getByRole("button", { name: "Layers" }).click();
    const shapes = page.getByRole("checkbox", { name: /Question shapes/ });
    await expect(shapes).toBeChecked();
    await shapes.uncheck();
    await page.keyboard.press("Escape");
    // Opening the layer list closed the legend: open it again. Focus is back
    // on the layers button, whose tooltip covers the next button.
    await page.getByRole("button", { name: "Legend" }).focus();
    await page.keyboard.press("Enter");
    const legend = page.getByRole("region", { name: "Legend" }).first();
    await expect(legend).toBeVisible();
    await expect(legend).not.toContainText("Yes side, solid");
  });

  test("has no accessibility violations with the question drawn", async () => {
    await expectAccessible(page);
  });
});

test.describe("Answer explanations", () => {
  test.skip(({ browserName }) => browserName === "firefox", NO_WEBGL2);

  test("a seeker's is a figure with its sentence, and the canvas is not read out", async ({ page }) => {
    await open(page, "map-answerexplanationvisual--seeker");
    await ready(page);
    // The sentence under the picture is the figure's name.
    const figure = page.getByRole("figure", {
      name: /^Radar: a circle of 450 m/,
    });
    await expect(figure).toBeVisible();
    await expect(figure.locator("canvas")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    await expect(figure.locator("canvas")).toHaveAttribute("tabindex", "-1");
    await expectAccessible(page);
  });

  test("the hider's draws in dark too", async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (m) => {
      if (m.type() === "error" || m.type() === "warning") {
        errors.push(m.text());
      }
    });
    await open(page, "map-answerexplanationvisual--hider", { theme: "dark" });
    await ready(page);
    await expect(page.locator("[data-map-state]")).toHaveAttribute(
      "data-theme-drawn",
      "dark",
    );
    expect(errors.filter((w) => /image|style|layer/i.test(w))).toEqual([]);
    await expectAccessible(page);
  });
});

test.describe("The elimination mask", () => {
  test.skip(({ browserName }) => browserName === "firefox", NO_WEBGL2);

  test("draws the mask and the edge of the possible area", async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (m) => {
      if (m.type() === "error" || m.type() === "warning") {
        errors.push(m.text());
      }
    });
    await open(page, "map-eliminationmask--default");
    await ready(page);
    expect(errors.filter((w) => /image|style|layer/i.test(w))).toEqual([]);
    const legend = page.getByRole("region", { name: "Legend" }).first();
    await expect(legend).toContainText("Ruled out, grey hatching");
    await expect(legend).toContainText("Edge of what is still possible");
    await expect(legend).toContainText("Station ruled out");
  });
});

// What is around the maps, with MapLibre held back.
test.describe("Around the overlays", () => {
  test.beforeEach(async ({ page }) => {
    await holdMapLibre(page);
  });

  test("every question asked rules more of the game area out", async ({ page }) => {
    await open(page, "map-eliminationmask--default");
    const summary = await openSummary(page);
    const share = async (): Promise<number> => {
      const text = await plain(summary)();
      const found = /(\d+)% of the game area is ruled out/.exec(text);
      expect(found).not.toBeNull();
      return Number(found![1]);
    };
    const remaining = async (): Promise<number> => {
      const text = await plain(summary)();
      const found = /(\d+) of 83 stations are still possible/.exec(text);
      expect(found).not.toBeNull();
      return Number(found![1]);
    };
    const first = await share();
    const stations = await remaining();
    expect(first).toBeGreaterThan(0);
    await page.getByRole("button", { name: "Ask the next question" }).click();
    await expect.poll(share).toBeGreaterThan(first);
    expect(await remaining()).toBeLessThan(stations);
    await page.getByRole("button", { name: "Start again" }).click();
    await expect.poll(share).toBeLessThan(first);
  });

  test("the six diagrams each have a sentence under them", async ({ page }) => {
    await open(page, "map-answerexplanationvisual--variants");
    // The gallery's own frame is a figure too: these are the diagrams.
    const diagrams = page.locator("figure[data-viewer]");
    await expect(diagrams).toHaveCount(6);
    for (
      const text of [
        "Radar:",
        "Thermometer:",
        "Matching: the area whose nearest museum",
        "Measuring:",
        "Tentacles:",
        "Matching: the seekers' own neighbourhood",
      ]
    ) {
      await expect(diagrams.filter({ hasText: text })).toHaveCount(1);
    }
  });

  test("a preview and a result differ in the legend of the thermometer", async ({ page }) => {
    await open(page, "map-questiongeometryoverlay--thermometer");
    const legend = page.getByRole("region", { name: "Legend" }).first();
    await expect(legend).toContainText("Hotter side, up chevrons");
    await expect(legend).toContainText("Colder side, down chevrons");
    await expect(legend).toContainText("End of the thermometer");
    await page.getByRole("button", { name: "Show the result" }).click();
    await expect(legend).toContainText("Hotter side, up chevrons");
    await expect(legend).not.toContainText("Colder side, down chevrons");
  });
});
