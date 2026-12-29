import { expect, type Locator, type Page, test } from "@playwright/test";
import type { GalleryGlobals } from "../src/globals.ts";
import { openStory } from "./stories.ts";

// Interaction tests for PhotoRedactor and the tray's "Hide details" button.
// Each test opens one story as one frame and waits on page state, never on a
// timer. Drawing uses the mouse, which every engine drives the same way.

const DESKTOP = [1000, 800] as const;

async function open(
  page: Page,
  id: string,
  globals: Partial<GalleryGlobals> = {},
  viewport: readonly [number, number] = DESKTOP,
): Promise<void> {
  await openStory(
    page,
    { id, title: id, name: id },
    { name: id, globals: { look: "web", ...globals }, viewport },
  );
}

const editor = (page: Page) =>
  page.getByRole("dialog", { name: "Hide details" });
const readout = (page: Page, id: string) => page.getByTestId(id);

/** Drags the mouse through points given as shares of an element's box. */
async function drag(
  page: Page,
  target: Locator,
  points: readonly (readonly [number, number])[],
): Promise<void> {
  const box = (await target.boundingBox())!;
  const at = ([x, y]: readonly [number, number]) =>
    [box.x + x * box.width, box.y + y * box.height] as const;
  const [first, ...rest] = points;
  await page.mouse.move(...at(first!));
  await page.mouse.down();
  for (const point of rest) await page.mouse.move(...at(point), { steps: 6 });
  await page.mouse.up();
}

test.describe("PhotoRedactor", () => {
  test("opens as a modal with the reminder announced, and Cancel returns focus", async ({ page }) => {
    await open(page, "media-photoredactor--trigger");
    const trigger = page.getByRole("button", { name: "Edit photo" });
    await trigger.focus();
    await page.keyboard.press("Enter");
    const dialog = editor(page);
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute("data-ready", "true");
    await expect(
      dialog.getByRole("img", { name: "A street corner with a station sign" }),
    )
      .toBeVisible();
    // The reminder is one line on screen, with More for the rest, and it is
    // read out in the polite live region.
    const tip = dialog.getByRole("status");
    await expect(tip).toContainText("station and street names");
    await expect(tip).not.toContainText("must still answer the question");
    await expect(page.locator("[data-wp-live] [aria-live='polite']"))
      .toContainText("station and street names");
    await tip.getByRole("button", { name: "More" }).click();
    await expect(tip).toContainText("must still answer the question");
    await tip.getByRole("button", { name: "Less" }).click();
    await expect(tip).not.toContainText("must still answer the question");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
    await expect(readout(page, "result")).toContainText("cancelled");
    await expect(trigger).toBeFocused();
  });

  test("the tools are toggle buttons, and the reminder can be dismissed", async ({ page }) => {
    await open(page, "media-photoredactor--answer");
    const dialog = editor(page);
    const pixelate = dialog.getByRole("button", { name: "Pixelate" });
    const box = dialog.getByRole("button", { name: "Box" });
    const move = dialog.getByRole("button", { name: "Move" });
    await expect(pixelate).toHaveAttribute("aria-pressed", "true");
    await expect(box).toHaveAttribute("aria-pressed", "false");
    await box.click();
    await expect(box).toHaveAttribute("aria-pressed", "true");
    await expect(pixelate).toHaveAttribute("aria-pressed", "false");
    await move.focus();
    await page.keyboard.press("Enter");
    await expect(move).toHaveAttribute("aria-pressed", "true");
    await expect(readout(page, "tool")).toContainText("move");
    await dialog.getByRole("button", { name: "Dismiss" }).click();
    await expect(dialog.getByRole("status")).toHaveCount(0);
  });

  test("a drag draws a box or a stroke; undo and reset take them back", async ({ page }) => {
    await open(page, "media-photoredactor--answer");
    const dialog = editor(page);
    await expect(dialog).toHaveAttribute("data-ready", "true");
    const picture = dialog.getByRole("img");
    const undo = dialog.getByRole("button", { name: "Undo" });
    const reset = dialog.getByRole("button", { name: "Reset" });
    await expect(undo).toBeDisabled();
    await expect(reset).toBeDisabled();

    await dialog.getByRole("button", { name: "Box" }).click();
    await drag(page, picture, [[0.6, 0.2], [0.9, 0.35]]);
    await expect(dialog).toHaveAttribute("data-marks", "1");
    // A tap with the box tool is not a box.
    await drag(page, picture, [[0.5, 0.5], [0.5, 0.5]]);
    await expect(dialog).toHaveAttribute("data-marks", "1");

    await dialog.getByRole("button", { name: "Pixelate" }).click();
    await drag(page, picture, [[0.35, 0.42], [0.5, 0.42]]);
    await expect(dialog).toHaveAttribute("data-marks", "2");

    await undo.click();
    await expect(dialog).toHaveAttribute("data-marks", "1");
    await page.keyboard.press("Control+z");
    await expect(dialog).toHaveAttribute("data-marks", "0");
    await drag(page, picture, [[0.2, 0.3], [0.3, 0.3]]);
    await drag(page, picture, [[0.2, 0.6], [0.3, 0.6]]);
    await expect(dialog).toHaveAttribute("data-marks", "2");
    await reset.click();
    await expect(dialog).toHaveAttribute("data-marks", "0");
  });

  test("the marks show on the picture", async ({ page }) => {
    await open(page, "media-photoredactor--answer");
    const dialog = editor(page);
    await expect(dialog).toHaveAttribute("data-ready", "true");
    await dialog.getByRole("button", { name: "Box" }).click();
    const picture = dialog.getByRole("img");
    await drag(page, picture, [[0.1, 0.1], [0.4, 0.4]]);
    await expect(dialog).toHaveAttribute("data-marks", "1");
    // The middle of the box is black on the canvas.
    await expect.poll(() =>
      page.getByTestId("redact-canvas").evaluate(
        (canvas: HTMLCanvasElement) => {
          const g = canvas.getContext("2d")!;
          const p = g.getImageData(
            Math.floor(canvas.width * 0.25),
            Math.floor(canvas.height * 0.25),
            1,
            1,
          ).data;
          return [p[0], p[1], p[2]];
        },
      )
    ).toEqual([0, 0, 0]);
  });

  test("Send waits for the rule's tick and says so; the way out without marks shows once there are marks", async ({ page }) => {
    await open(page, "media-photoredactor--answer");
    const dialog = editor(page);
    await expect(dialog).toHaveAttribute("data-ready", "true");
    const send = dialog.getByRole("button", { name: "Send photo" });
    const skip = dialog.getByRole("button", {
      name: "Send without hiding anything",
    });
    await expect(send).toBeDisabled();
    await expect(dialog.getByTestId("redact-hint")).toContainText(
      "Tick the rule first",
    );
    await expect(skip).toHaveCount(0);
    await dialog.getByRole("button", { name: "Box" }).click();
    await drag(page, dialog.getByRole("img"), [[0.6, 0.2], [0.9, 0.35]]);
    await expect(dialog).toHaveAttribute("data-marks", "1");
    await expect(skip).toBeDisabled();
    await dialog.getByRole("checkbox", { name: /my photo follows the rule/i })
      .check();
    await expect(dialog.getByTestId("redact-hint")).toHaveCount(0);
    await expect(send).toBeEnabled();
    await skip.click();
    await expect(dialog).toBeHidden();
    await expect(readout(page, "result")).toContainText("skipped");
  });

  test("Send reports the marks", async ({ page }) => {
    await open(page, "media-photoredactor--marked");
    const dialog = editor(page);
    await dialog.getByRole("button", { name: "Send photo" }).click();
    await expect(readout(page, "result")).toContainText("sent 2");
  });

  test("zoom by buttons and keys, and the brush still draws when zoomed", async ({ page }) => {
    await open(page, "media-photoredactor--answer");
    const dialog = editor(page);
    await expect(dialog).toHaveAttribute("data-ready", "true");
    const zoomOut = dialog.getByRole("button", { name: "Zoom out" });
    const zoomIn = dialog.getByRole("button", { name: "Zoom in" });
    await expect(zoomOut).toBeDisabled();
    const picture = dialog.getByRole("img");
    const before = (await picture.boundingBox())!;
    await zoomIn.click();
    await expect(zoomOut).toBeEnabled();
    await expect.poll(async () => (await picture.boundingBox())!.width)
      .toBeCloseTo(before.width * 2, 0);
    await dialog.focus();
    await page.keyboard.press("-");
    await expect(zoomOut).toBeDisabled();
    await zoomIn.click();
    await drag(page, dialog.getByTestId("redact-stage"), [[0.45, 0.5], [
      0.55,
      0.5,
    ]]);
    await expect(dialog).toHaveAttribute("data-marks", "1");
  });

  test("the feed's editor has Done and no rule or Send as is", async ({ page }) => {
    await open(page, "media-photoredactor--feed");
    const dialog = editor(page);
    await expect(dialog.getByRole("checkbox")).toHaveCount(0);
    await expect(
      dialog.getByRole("button", { name: "Send without hiding anything" }),
    )
      .toHaveCount(0);
    await dialog.getByRole("button", { name: "Done" }).click();
    await expect(readout(page, "result")).toContainText("sent 2");
  });

  test("busy: the actions wait", async ({ page }) => {
    await open(page, "media-photoredactor--busy");
    const dialog = editor(page);
    await expect(
      dialog.getByRole("button", { name: "Send without hiding anything" }),
    )
      .toBeDisabled();

    await expect(dialog.getByRole("button", { name: "Undo" })).toBeDisabled();
    await expect(dialog.getByRole("button", { name: "Cancel" })).toBeDisabled();
  });

  test("on a phone in the iOS look the actions sit at the bottom", async ({ page }) => {
    await open(page, "media-photoredactor--answer", { look: "ios" }, [
      390,
      844,
    ]);
    const dialog = editor(page);
    const send =
      (await dialog.getByRole("button", { name: "Send photo" }).boundingBox())!;
    const picture = (await dialog.getByTestId("redact-stage").boundingBox())!;
    expect(send.y).toBeGreaterThan(picture.y + picture.height);
    expect(send.y + send.height).toBeGreaterThan(844 * 0.8);
  });

  test("wide: the tools and actions are a column beside the picture", async ({ page }) => {
    await open(page, "media-photoredactor--marked", {}, [1280, 800]);
    const dialog = editor(page);
    const send =
      (await dialog.getByRole("button", { name: "Send photo" }).boundingBox())!;
    const stage = (await dialog.getByTestId("redact-stage").boundingBox())!;
    expect(send.x).toBeGreaterThan(stage.x + stage.width);
  });
});

test.describe("AttachmentTray: Hide details", () => {
  test("a picture has a named icon chip, and says Hidden once marked", async ({ page }) => {
    await open(page, "feed-composer--hide-details");
    const hide = page.getByRole("button", { name: /^Hide details in / });
    await expect(hide).toHaveCount(1);
    // Icon only: the picture stays in view.
    await expect(hide).toHaveText("");
    const hidden = page.getByRole("button", {
      name: /^Change what is hidden in /,
    });
    await expect(hidden).toHaveCount(1);
    await expect(hidden).toContainText("Hidden");
  });
});
