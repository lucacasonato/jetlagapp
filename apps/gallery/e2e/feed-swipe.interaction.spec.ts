import { expect, type Locator, type Page, test } from "@playwright/test";
import type { GalleryGlobals } from "../src/globals.ts";
import { openStory } from "./stories.ts";

// Swipe to reply on the phone looks (03 §6.2): the message follows the
// finger, the reply arrow comes in, a tick plays once past the threshold, and
// letting go there starts a reply in the composer, which takes focus. Drags
// are touch pointer events, and on Chromium also a real touch through the
// DevTools protocol.

const PHONE = [390, 844] as const;
const THRESHOLD = 60;

async function open(page: Page, look: GalleryGlobals["look"]): Promise<void> {
  await openStory(
    page,
    { id: "feed-reactions--interactive", title: "", name: "" },
    { name: "swipe", globals: { look }, viewport: PHONE },
  );
}

const message = (page: Page, which: "other" | "photo" | "own") =>
  page.locator(`[data-demo="${which}"]`);
const bubbleOf = (page: Page, which: "other" | "photo" | "own") =>
  message(page, which).getByRole("group").first();
const field = (page: Page) => page.getByRole("textbox", { name: /^Message/ });
const replying = (page: Page) => page.getByText(/^Replying to/);
const haptics = (page: Page) => page.getByText(/^Haptics:/);

/** The row's sideways offset, in pixels. */
const offsetOf = (page: Page, which: "other" | "photo" | "own") =>
  message(page, which).locator(".row").evaluate((row) =>
    new DOMMatrixReadOnly(getComputedStyle(row).transform).m41
  );

/**
 * A touch drag made of pointer events: down where `target` is, moves through
 * `path` (offsets from there), and up at the last one.
 */
async function touchDrag(
  page: Page,
  target: Locator,
  path: readonly (readonly [number, number])[],
  options: { release?: boolean } = {},
): Promise<void> {
  await target.scrollIntoViewIfNeeded();
  const box = (await target.boundingBox())!;
  const x = box.x + box.width / 3;
  const y = box.y + box.height / 2;
  await page.evaluate(
    ([sx, sy, steps, release]) => {
      const start = document.elementFromPoint(sx as number, sy as number)!;
      const send = (type: string, dx: number, dy: number) =>
        start.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            pointerId: 7,
            pointerType: "touch",
            isPrimary: true,
            button: type === "pointermove" ? -1 : 0,
            buttons: type === "pointerup" ? 0 : 1,
            clientX: (sx as number) + dx,
            clientY: (sy as number) + dy,
          }),
        );
      send("pointerdown", 0, 0);
      for (const [dx, dy] of steps as [number, number][]) {
        send("pointermove", dx, dy);
      }
      if (release) {
        const [dx, dy] = (steps as [number, number][]).at(-1) ?? [0, 0];
        send("pointerup", dx, dy);
      }
    },
    [x, y, path, options.release ?? true] as const,
  );
}

const steps = (to: number, dy = 0) =>
  Array.from({ length: 8 }, (_, i) => [((i + 1) / 8) * to, dy] as const);

test.describe("swipe to reply", () => {
  test.use({ hasTouch: true });

  for (const look of ["ios", "android"] as const) {
    test(`${look}: past the threshold the message follows, ticks once and replies`, async ({ page }) => {
      await open(page, look);
      // Half way: it moves with the finger and the arrow is coming in.
      await touchDrag(page, bubbleOf(page, "other"), steps(THRESHOLD / 2), {
        release: false,
      });
      expect(await offsetOf(page, "other")).toBeGreaterThan(20);
      await expect(message(page, "other").locator(".reply-cue")).toBeVisible();
      await expect(haptics(page)).not.toContainText("selection");
      // Let go short of the threshold: no reply, and it springs back.
      await page.evaluate(() => {
        document.querySelector('[data-demo="other"] .row')!.dispatchEvent(
          new PointerEvent("pointerup", {
            bubbles: true,
            pointerId: 7,
            pointerType: "touch",
          }),
        );
      });
      await expect.poll(() => offsetOf(page, "other")).toBe(0);
      await expect(replying(page)).toHaveCount(0);

      // All the way: one tick, however far it goes, then a reply.
      await touchDrag(page, bubbleOf(page, "other"), [
        ...steps(THRESHOLD + 20),
        [THRESHOLD + 60, 0],
        [THRESHOLD + 10, 0],
        [THRESHOLD + 40, 0],
      ]);
      await expect(haptics(page)).toHaveText(/selection/);
      expect((await haptics(page).textContent())!.match(/selection/g))
        .toHaveLength(1);
      await expect(replying(page)).toBeVisible();
      await expect(field(page)).toBeFocused();
      await expect.poll(() => offsetOf(page, "other")).toBe(0);
    });
  }

  test("the message never moves past its limit", async ({ page }) => {
    await open(page, "ios");
    await touchDrag(page, bubbleOf(page, "other"), steps(400), {
      release: false,
    });
    const offset = await offsetOf(page, "other");
    expect(offset).toBeGreaterThan(THRESHOLD);
    expect(offset).toBeLessThan(100);
  });

  test("a vertical start is a scroll: the message stays put", async ({ page }) => {
    await open(page, "ios");
    await touchDrag(page, bubbleOf(page, "other"), [[2, 20], [40, 22], [
      120,
      24,
    ]]);
    expect(await offsetOf(page, "other")).toBe(0);
    await expect(replying(page)).toHaveCount(0);
  });

  test("own messages and photos swipe too; the photo does not open", async ({ page }) => {
    await open(page, "android");
    await touchDrag(page, bubbleOf(page, "own"), steps(THRESHOLD + 20));
    await expect(replying(page)).toBeVisible();
    await page.getByRole("button", { name: "Cancel reply" }).click();
    await touchDrag(
      page,
      message(page, "photo").getByRole("listitem").first(),
      steps(THRESHOLD + 20),
    );
    await expect(replying(page)).toBeVisible();
    await expect(page.getByText(/Last action:\W*open/)).toHaveCount(0);
  });

  test("on the web there is no swipe: Reply stays in the actions", async ({ page }) => {
    await open(page, "web");
    await touchDrag(page, bubbleOf(page, "other"), steps(THRESHOLD + 30));
    expect(await offsetOf(page, "other")).toBe(0);
    await expect(replying(page)).toHaveCount(0);
  });

  test("a real touch swipe (Chromium)", async ({ page, browserName }) => {
    test.skip(
      browserName !== "chromium",
      "a touch drag is driven through the DevTools protocol",
    );
    await open(page, "ios");
    const bubble = bubbleOf(page, "other");
    const box = (await bubble.boundingBox())!;
    const x = box.x + box.width / 3;
    const y = box.y + box.height / 2;
    const cdp = await page.context().newCDPSession(page);
    const touch = (
      type: "touchStart" | "touchMove" | "touchEnd",
      dx: number,
    ) =>
      cdp.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: type === "touchEnd" ? [] : [{ x: x + dx, y }],
      });
    await touch("touchStart", 0);
    for (let dx = 10; dx <= THRESHOLD + 30; dx += 10) {
      await touch("touchMove", dx);
    }
    await expect(haptics(page)).toHaveText(/selection/);
    await touch("touchEnd", 0);
    await expect(replying(page)).toBeVisible();
    await expect(field(page)).toBeFocused();
  });
});
