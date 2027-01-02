import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import {
  DESKTOP,
  expectAccessible,
  NO_WEBGL2,
  open,
  openSummary,
  PHONE,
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
        "Radius or dividing line, dashed",
        "Where the seekers asked, a star",
      ]
    ) {
      await expect(legend).toContainText(text);
    }
    // A question that waits for its answer rules nothing out yet.
    await expect(legend).not.toContainText("Ruled out");
  });

  test("the result crosses out what the answer rules out, and the legend follows", async () => {
    await page.getByRole("button", { name: "Show the result" }).click();
    const legend = page.getByRole("region", { name: "Legend" }).first();
    await expect(legend).toContainText("Ruled out, hatched");
    await page.getByRole("button", { name: "Show the preview" }).click();
    await expect(legend).not.toContainText("Ruled out");
    await page.getByRole("button", { name: "Show the result" }).click();
    await expect(legend).toContainText("Ruled out, hatched");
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
    await expect(legend).not.toContainText("Ruled out");
    await expect(legend).not.toContainText("Where the seekers asked");
  });

  test("has no accessibility violations with the question drawn", async () => {
    await expectAccessible(page);
  });
});

// The map after an answered radar, the question alone (`Map/Exclusion`):
// which side is crossed out. The ruled-out side has a hue-free dim and a
// diagonal hatch over it; the side the hider is on has nothing over it. Both stories have the same camera, the same basemap
// and the same two spots, so what differs between the two pages at a spot is
// what the answer draws there.
test.describe("An answered radar", () => {
  test.skip(({ browserName }) => browserName === "firefox", NO_WEBGL2);

  /**
   * How hatched the map is at `box` (centre and size, in CSS pixels of the
   * page). The hatch is lines along `x + y = c`, 8 px apart: a step of
   * (2, 2) crosses half a line gap, a step of (2, -2) runs along a line. The
   * basemap has no such direction, so the difference of the two is about
   * zero where nothing is hatched.
   */
  async function hatch(
    page: Page,
    box: { x: number; y: number; size: number },
  ): Promise<number> {
    const half = box.size / 2;
    const png = await page.screenshot({
      clip: {
        x: box.x - half,
        y: box.y - half,
        width: box.size,
        height: box.size,
      },
    });
    const scale = await page.evaluate(() => globalThis.devicePixelRatio);
    return await page.evaluate(async ([base64, ratio]) => {
      const image = new Image();
      image.src = `data:image/png;base64,${base64}`;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext("2d")!;
      context.drawImage(image, 0, 0);
      const { data, width, height } = context.getImageData(
        0,
        0,
        canvas.width,
        canvas.height,
      );
      const lum = (x: number, y: number) => {
        const i = (y * width + x) * 4;
        return data[i]! * 0.3 + data[i + 1]! * 0.59 + data[i + 2]! * 0.11;
      };
      const d = Math.round(2 * (ratio as number));
      let across = 0;
      let along = 0;
      let n = 0;
      for (let y = d; y < height - d; y++) {
        for (let x = 0; x < width - d; x++) {
          across += Math.abs(lum(x, y) - lum(x + d, y + d));
          along += Math.abs(lum(x, y) - lum(x + d, y - d));
          n++;
        }
      }
      return (across - along) / n;
    }, [png.toString("base64"), scale] as const);
  }

  async function spots(page: Page) {
    const canvas = await page.locator("canvas.maplibregl-canvas").boundingBox();
    if (canvas === null) throw new Error("no map canvas");
    const at = (fx: number, fy: number, size: number) => ({
      x: canvas.x + canvas.width * fx,
      y: canvas.y + canvas.height * fy,
      size,
    });
    // Inside the circle, off the star and the label; outside the circle, off
    // the controls and the legend.
    return { inside: at(0.42, 0.62, 40), outside: at(0.8, 0.22, 40) };
  }

  async function shade(page: Page, answer: "yes" | "no") {
    await open(page, `map-exclusion--radar-${answer}`);
    await ready(page);
    await expect(page.locator("[data-map-state]")).toHaveAttribute(
      "data-settled",
      "true",
    );
    const where = await spots(page);
    return {
      inside: await hatch(page, where.inside),
      outside: await hatch(page, where.outside),
    };
  }

  test("yes crosses out the area around the circle and no the circle", async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (m) => {
      if (m.type() === "error" || m.type() === "warning") {
        errors.push(m.text());
      }
    });
    const yes = await shade(page, "yes");
    const no = await shade(page, "no");
    // The side the hider is not on is hatched, and the other side is not.
    expect(no.inside - yes.inside).toBeGreaterThan(3);
    expect(yes.outside - no.outside).toBeGreaterThan(3);
    expect(errors.filter((w) => /image|style|layer/i.test(w))).toEqual([]);
  });

  test("the legend names the hatch, the same for either answer", async ({ page }) => {
    for (const answer of ["yes", "no"]) {
      await open(page, `map-questiongeometryoverlay--radar-answered-${answer}`);
      await ready(page);
      const legend = page.getByRole("region", { name: "Legend" }).first();
      await expect(legend).toContainText("Ruled out, hatched");
      await expect(legend).toContainText("Radius or dividing line, dashed");
    }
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
    await expect(legend).toContainText("Ruled out, hatched");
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

  test("a thermometer crosses out a side only once it is answered", async ({ page }) => {
    await open(page, "map-questiongeometryoverlay--thermometer");
    const legend = page.getByRole("region", { name: "Legend" }).first();
    await expect(legend).toContainText("End of the thermometer");
    await expect(legend).not.toContainText("Ruled out");
    await page.getByRole("button", { name: "Show the result" }).click();
    await expect(legend).toContainText("Ruled out, hatched");
    await expect(legend).toContainText("End of the thermometer");
  });

  test("the exclusion stories cross out only what is ruled out", async ({ page }) => {
    const stories = {
      "no-answers": false,
      "radar-yes": true,
      "radar-no": true,
      "overlapping": true,
      "thermometer": true,
      "outside-play-area": true,
    } as const;
    for (const [story, ruledOut] of Object.entries(stories)) {
      await open(page, `map-exclusion--${story}`);
      const legend = page.getByRole("region", { name: "Legend" }).first();
      await expect(legend).toContainText("Where the seekers asked, a star");
      if (ruledOut) await expect(legend).toContainText("Ruled out, hatched");
      else await expect(legend).not.toContainText("Ruled out");
    }
  });
});

// The question before it is asked and on its page, on a phone and a desktop.
for (const [width, viewport] of [["390", PHONE], ["1280", DESKTOP]] as const) {
  test.describe(`The question preview at ${width}`, () => {
    test.skip(({ browserName }) => browserName === "firefox", NO_WEBGL2);

    test("the ask sheet's circle follows the distance, above the cost and the button", async ({ page }) => {
      await open(page, "map-questionpreview--ask-preview", {}, viewport);
      await ready(page);
      const preview = page.getByTestId("ask-preview");
      await expect(preview).toHaveAttribute("data-radius", "450");
      await expect(preview.getByRole("figure")).toContainText(
        "Yes keeps the area within 450 m of you.",
      );
      // One picture per answer, told apart by their captions.
      const figure = preview.getByRole("figure");
      await expect(figure).toHaveAttribute("data-outcomes", "2");
      await expect(figure.locator("canvas")).toHaveCount(2);
      await expect(figure).toContainText("If yes");
      await expect(figure).toContainText("If no");
      await page.getByRole("button", { name: /^increase/i }).click();
      await expect(preview).toHaveAttribute("data-radius", "500");
      await expect(preview.getByRole("figure")).toContainText(
        "Yes keeps the area within 500 m of you.",
      );
      // The picture sits above what the question costs and the send button,
      // and fits the width.
      const box = (await preview.boundingBox())!;
      const send = (await page.getByRole("button", { name: /^ask$/i })
        .boundingBox())!;
      expect(box.y + box.height).toBeLessThanOrEqual(send.y);
      expect(box.x + box.width).toBeLessThanOrEqual(viewport[0]);
      await expectAccessible(page);
    });

    for (const viewer of ["seeker", "hider"] as const) {
      test(`the ${viewer}'s page shows where the seekers asked, and what the answer keeps`, async ({ page }) => {
        await open(
          page,
          `map-questionpreview--question-page-${viewer}`,
          {},
          viewport,
        );
        await ready(page);
        const map = page.getByTestId("question-map");
        await expect(map).toHaveAttribute("data-mode", "result");
        await expect(map.getByTestId("asked-from")).toContainText(
          "The seekers asked from the star at",
        );
        await expect(map.getByRole("figure")).toContainText(
          "The hatched area is ruled out.",
        );
        await page.getByRole("button", { name: "Show the preview" }).click();
        await expect(map).toHaveAttribute("data-mode", "preview");
        await expect(map.getByRole("figure")).toContainText("Yes keeps");
        const box = (await map.boundingBox())!;
        expect(box.x + box.width).toBeLessThanOrEqual(viewport[0]);
        await expectAccessible(page);
      });
    }
  });
}
