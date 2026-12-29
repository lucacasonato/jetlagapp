import { expect, type Page, test } from "@playwright/test";
import type { GalleryGlobals } from "../src/globals.ts";
import { openStory } from "./stories.ts";
// Only the table: its import of the haptics types is erased.
import { VOICE_HAPTICS } from "../../../packages/ui/src/feed/voice-haptics.ts";
import type { HapticPattern } from "../../../packages/ui/src/context/haptics.ts";

/** What the gallery's service writes for each beat of a pattern. */
const beats = (pattern: HapticPattern): string[] =>
  pattern.map((step) =>
    "impact" in step
      ? step.intensity === undefined
        ? `impact:${step.impact}`
        : `impact:${step.impact}@${step.intensity}`
      : "notify" in step
      ? `notify:${step.notify}`
      : "selection"
  );

// The components ask the haptics service for feedback at the moments the
// specs name. The gallery's service records each call in `window.__haptics`
// (src/haptics.ts); the native shells play them (`bridge.haptics`).

async function open(
  page: Page,
  id: string,
  globals: Partial<GalleryGlobals> = {},
): Promise<void> {
  await openStory(
    page,
    { id, title: id, name: id },
    { name: id, globals: { look: "web", ...globals }, viewport: [800, 900] },
  );
  await page.evaluate(() => (globalThis.__haptics = []));
}

const played = (page: Page) =>
  expect.poll(() => page.evaluate(() => globalThis.__haptics ?? []));

const sorted = (list: readonly string[]) => [...list].sort();
/** For patterns: the later beats of one run on timers and can interleave. */
const playedInAnyOrder = (page: Page) =>
  expect.poll(async () =>
    sorted(await page.evaluate(() => globalThis.__haptics ?? []))
  );

test("a switch, a segmented control and a select tick on a change", async ({ page }) => {
  await open(page, "primitives-switch--default");
  await page.getByText("Sound", { exact: true }).click();
  await played(page).toEqual(["selection"]);

  await open(page, "primitives-segmentedcontrol--default");
  await page.getByRole("radio", { name: "Large" }).check({ force: true });
  await played(page).toEqual(["selection"]);

  await open(page, "primitives-select--default");
  await page.getByLabel("Hiding station").selectOption("bern");
  await played(page).toEqual(["selection"]);
});

test("a hold that completes lands with a light impact; one let go early does not", async ({ page }) => {
  await open(page, "primitives-holdtoconfirm--short-hold");
  const box = (await page.getByRole("button", { name: "End game" })
    .boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.up();
  await expect(page.getByTestId("count")).toHaveText("Waiting for 0 players");
  await page.mouse.down();
  await expect(page.getByTestId("count")).toHaveText("Waiting for 1 player");
  await page.mouse.up();
  await played(page).toEqual(["impact:light"]);
});

test("a swipe that completes lands with a light impact", async ({ page }) => {
  await open(page, "primitives-holdtoconfirm--swipe", { look: "ios" });
  const thumb = (await page.getByRole("button", { name: "End game" })
    .boundingBox())!;
  const track = (await page.locator(".slide .track").boundingBox())!;
  const y = thumb.y + thumb.height / 2;
  await page.mouse.move(thumb.x + thumb.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(track.x + track.width, y, { steps: 8 });
  await page.mouse.up();
  await expect(page.getByTestId("count")).toHaveText("Waiting for 1 player");
  await played(page).toEqual(["impact:light"]);
});

test("a destructive confirm plays a warning; the safe choice nothing", async ({ page }) => {
  await open(page, "overlays-dialog--destructive");
  await page.getByRole("button", { name: "Keep playing" }).click();
  await played(page).toEqual([]);
  await open(page, "overlays-dialog--destructive");
  await page.getByRole("button", { name: "Leave game" }).click();
  await played(page).toEqual(["notify:warning"]);
});

test("the dice result lands with a tick", async ({ page }) => {
  await open(page, "dice-diceroller--interactive");
  await page.getByRole("button", { name: "Roll for me" }).click();
  await page.getByRole("button", { name: "Server answers" }).click();
  await expect(page.locator(".dice[data-state='result']")).toBeVisible();
  await played(page).toEqual(["selection"]);
});

test("a long press on a message opens its menu with an impact", async ({ page }) => {
  await open(page, "feed-messages--text-bubbles", { look: "ios" });
  const bubble = page.locator(".bubble").first();
  const box = (await bubble.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect(page.getByRole("menu")).toBeVisible();
  await page.mouse.up();
  await played(page).toEqual(["impact:medium"]);
});

test("the voice recorder plays its start and its stop", async ({ page }) => {
  await open(page, "feed-composer--recorder");
  const mic = page.getByRole("button", { name: "Record voice message" });
  const box = (await mic.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect(page.getByText("Slide to cancel")).toBeVisible();
  // Pressed without moving the mouse, so the press stays held.
  await page.getByRole("button", { name: "Advance 10s" }).dispatchEvent(
    "click",
  );
  await page.mouse.up();
  await expect(page.getByText("1 recording handed over")).toBeVisible();
  await playedInAnyOrder(page).toEqual(sorted([
    ...beats(VOICE_HAPTICS.start),
    ...beats(VOICE_HAPTICS.stop),
  ]));
});

test("the voice recorder ticks halfway up, locks, and warns on discard", async ({ page }) => {
  await open(page, "feed-composer--recorder");
  const mic = page.getByRole("button", { name: "Record voice message" });
  const box = (await mic.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await expect(page.getByText("Slide to cancel")).toBeVisible();
  await page.mouse.move(x, y - 40);
  await page.mouse.move(x, y - 100);
  await page.mouse.up();
  const discard = page.getByRole("button", { name: "Discard recording" });
  await expect(discard).toBeVisible();
  await discard.focus();
  await discard.press("Enter");
  await playedInAnyOrder(page).toEqual(sorted([
    ...beats(VOICE_HAPTICS.start),
    ...beats(VOICE_HAPTICS.threshold),
    ...beats(VOICE_HAPTICS.lock),
    ...beats(VOICE_HAPTICS.cancel),
  ]));
});
