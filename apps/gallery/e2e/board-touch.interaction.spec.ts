import { expect, type Locator, type Page, test } from "@playwright/test";
import type { GalleryGlobals } from "../src/globals.ts";
import { openStory } from "./stories.ts";

// Moving a player between teams on the lobby board with a finger (a phone or
// a tablet): by dragging the handle, by holding the row and dragging, and by
// the "Move" menu. The context is a touch one (`hasTouch`, `isMobile`), so
// the page scrolls with a finger and the hover media queries answer "none".
// Playwright has no touch drag, so most drags are touch pointer events
// dispatched on the row, as the swipe tests do; Chromium also gets a real
// touch through the DevTools protocol. The mouse drag is tested in a plain
// desktop context. Firefox has no `isMobile`, so the touch tests skip there.

const PHONE = [390, 844] as const;
const SHORT = [390, 420] as const;

async function open(
  page: Page,
  viewport: readonly [number, number] = PHONE,
  globals: Partial<GalleryGlobals> = {},
): Promise<void> {
  const id = "lobby-lobbyteamboard--interactive";
  await openStory(
    page,
    { id, title: id, name: id },
    { name: id, globals: { look: "ios", ...globals }, viewport },
  );
  await page.evaluate(() => (globalThis.__haptics = []));
}

const ISOLATES = "[\\u2066-\\u2069]*";
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const rx = (text: string): RegExp =>
  new RegExp([...text].map(escape).join(ISOLATES));

const foxes = (page: Page) => page.getByRole("listitem", { name: rx("Foxes") });
const owls = (page: Page) =>
  page.getByRole("listitem", { name: rx("Nachteulen") });
const unassigned = (page: Page) =>
  page.getByRole("region", { name: "Not on a team" });
const players = (scope: Locator) => scope.locator("li.player");
const haptics = (page: Page) => page.evaluate(() => globalThis.__haptics ?? []);
const polite = (page: Page) =>
  page.locator("[data-wp-live] [aria-live='polite']");

async function centre(target: Locator): Promise<{ x: number; y: number }> {
  await target.scrollIntoViewIfNeeded();
  const box = (await target.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** A touch pointer event, dispatched on what was under the first one. */
async function pointer(
  page: Page,
  type: "pointerdown" | "pointermove" | "pointerup",
  x: number,
  y: number,
): Promise<void> {
  await page.evaluate(
    ([kind, px, py]) => {
      const bag = globalThis as unknown as { __target?: Element };
      if (kind === "pointerdown") {
        bag.__target = document.elementFromPoint(px as number, py as number)!;
      }
      bag.__target!.dispatchEvent(
        new PointerEvent(kind as string, {
          bubbles: true,
          cancelable: true,
          pointerId: 9,
          pointerType: "touch",
          isPrimary: true,
          button: kind === "pointermove" ? -1 : 0,
          buttons: kind === "pointerup" ? 0 : 1,
          clientX: px as number,
          clientY: py as number,
        }),
      );
    },
    [type, x, y] as const,
  );
}

/** Moves from one point to another in a few steps. */
async function glide(
  page: Page,
  from: { x: number; y: number },
  to: { x: number; y: number },
): Promise<void> {
  for (let i = 1; i <= 6; i++) {
    await pointer(
      page,
      "pointermove",
      from.x + ((to.x - from.x) * i) / 6,
      from.y + ((to.y - from.y) * i) / 6,
    );
  }
}

const handleOf = (row: Locator) => row.locator("[data-handle]");
const lifted = (page: Page) => page.locator("li.player[data-lifted]");

test.describe("touch: moving a player", () => {
  test.skip(
    ({ browserName }) => browserName === "firefox",
    "Firefox has no isMobile",
  );
  test.use({ hasTouch: true, isMobile: true });

  test("the handle drags a player to another team, with a tap on pickup and on drop", async ({ page }) => {
    await open(page);
    await expect(players(foxes(page))).toHaveCount(3);
    await expect(players(owls(page))).toHaveCount(2);

    const row = players(foxes(page)).first();
    const start = await centre(handleOf(row));
    await pointer(page, "pointerdown", start.x, start.y);
    // A twitch is not a drag.
    await pointer(page, "pointermove", start.x + 2, start.y);
    await expect(lifted(page)).toHaveCount(0);
    await pointer(page, "pointermove", start.x + 8, start.y + 8);
    await expect(lifted(page)).toHaveCount(1);
    expect(await haptics(page)).toEqual(["impact:light"]);

    const target = await centre(owls(page).locator(".team-head"));
    await glide(page, start, target);
    await expect(owls(page)).toHaveAttribute("data-over");
    await expect(foxes(page)).not.toHaveAttribute("data-over");

    await pointer(page, "pointerup", target.x, target.y);
    await expect(players(foxes(page))).toHaveCount(2);
    await expect(players(owls(page))).toHaveCount(3);
    await expect(owls(page)).not.toHaveAttribute("data-over");
    await expect(polite(page)).toContainText(rx("moved to Nachteulen"));
    expect(await haptics(page)).toEqual(["impact:light", "impact:light"]);
  });

  test("holding the row lifts it, and it can be dropped on the unassigned list", async ({ page }) => {
    await open(page, [390, 1200]);
    await expect(players(unassigned(page))).toHaveCount(2);
    const row = players(foxes(page)).first();
    const start = await centre(row.locator(".name"));
    await pointer(page, "pointerdown", start.x, start.y);
    await page.waitForTimeout(120);
    await expect(lifted(page)).toHaveCount(0);
    await expect(lifted(page)).toHaveCount(1, { timeout: 1000 });
    const target = await centre(unassigned(page).getByRole("heading"));
    await glide(page, start, target);
    await expect(unassigned(page)).toHaveAttribute("data-over");
    await pointer(page, "pointerup", target.x, target.y);
    await expect(players(unassigned(page))).toHaveCount(3);
    await expect(players(foxes(page))).toHaveCount(2);
  });

  test("a finger that moves before the hold scrolls the page and moves nobody", async ({ page }) => {
    await open(page);
    const row = players(foxes(page)).first();
    const start = await centre(row.locator(".name"));
    await pointer(page, "pointerdown", start.x, start.y);
    await pointer(page, "pointermove", start.x, start.y + 24);
    await page.waitForTimeout(400);
    await expect(lifted(page)).toHaveCount(0);
    await pointer(page, "pointerup", start.x, start.y + 24);
    await expect(players(foxes(page))).toHaveCount(3);
    expect(await haptics(page)).toEqual([]);
  });

  test("letting go over nothing, or over the same team, moves nobody", async ({ page }) => {
    await open(page);
    const row = players(foxes(page)).first();
    const start = await centre(handleOf(row));
    await pointer(page, "pointerdown", start.x, start.y);
    await glide(page, start, { x: start.x + 6, y: start.y + 30 });
    await expect(lifted(page)).toHaveCount(1);
    await expect(foxes(page)).not.toHaveAttribute("data-over");
    await pointer(page, "pointerup", start.x + 6, start.y + 30);
    await expect(players(foxes(page))).toHaveCount(3);
    await expect(players(owls(page))).toHaveCount(2);
  });

  test("the handle does not scroll the page, the rest of the row does", async ({ page }) => {
    await open(page);
    const row = players(foxes(page)).first();
    expect(
      await handleOf(row).evaluate((el) => getComputedStyle(el).touchAction),
    )
      .toBe("none");
    expect(await row.evaluate((el) => getComputedStyle(el).touchAction))
      .toBe("auto");
  });

  test("the page scrolls while a row is held near the bottom edge", async ({ page }) => {
    await open(page, SHORT);
    const row = players(foxes(page)).first();
    const start = await centre(handleOf(row));
    await pointer(page, "pointerdown", start.x, start.y);
    await pointer(page, "pointermove", start.x, start.y + 10);
    await glide(page, { x: start.x, y: start.y + 10 }, {
      x: start.x,
      y: SHORT[1] - 6,
    });
    await expect.poll(() => page.evaluate(() => globalThis.scrollY))
      .toBeGreaterThan(40);
    // Back to the top edge: it scrolls up again.
    const there = await page.evaluate(() => globalThis.scrollY);
    await pointer(page, "pointermove", start.x, 6);
    await expect.poll(() => page.evaluate(() => globalThis.scrollY))
      .toBeLessThan(there);
    await pointer(page, "pointerup", start.x, 6);
  });

  test("the menu moves a player with taps, and is a sheet of every other team", async ({ page }) => {
    await open(page);
    const row = players(foxes(page)).first();
    await row.getByRole("button").tap();
    const menu = page.getByRole("menu");
    // Every other team, and the way off all teams.
    await expect(menu.getByRole("menuitem")).toHaveCount(3);
    await expect(menu.getByRole("menuitem").last()).toHaveText(
      "Remove from team",
    );
    await page.getByRole("menuitem", { name: rx("Move to Nachteulen") }).tap();
    await expect(players(foxes(page))).toHaveCount(2);
    await expect(players(owls(page))).toHaveCount(3);
    await expect(polite(page)).toContainText(rx("moved to Nachteulen"));
  });

  test("a real touch on the handle drags a player (Chromium)", async ({ page, context, browserName }) => {
    test.skip(browserName !== "chromium", "DevTools touch input");
    await open(page);
    const cdp = await context.newCDPSession(page);
    const touch = (
      type: "touchStart" | "touchMove" | "touchEnd",
      x: number,
      y: number,
    ) =>
      cdp.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: type === "touchEnd" ? [] : [{ x, y }],
      });
    const start = await centre(handleOf(players(foxes(page)).first()));
    const target = await centre(owls(page).locator(".team-head"));
    await touch("touchStart", start.x, start.y);
    for (let i = 1; i <= 8; i++) {
      await touch(
        "touchMove",
        start.x + ((target.x - start.x) * i) / 8,
        start.y + ((target.y - start.y) * i) / 8,
      );
    }
    await expect(lifted(page)).toHaveCount(1);
    await expect(owls(page)).toHaveAttribute("data-over");
    await touch("touchEnd", target.x, target.y);
    await expect(players(owls(page))).toHaveCount(3);
    await expect(players(foxes(page))).toHaveCount(2);
    // The page did not scroll under the finger.
    expect(await page.evaluate(() => globalThis.scrollY)).toBe(0);
  });

  test("a real touch held on the row drags a player (Chromium)", async ({ page, context, browserName }) => {
    test.skip(browserName !== "chromium", "DevTools touch input");
    await open(page);
    const cdp = await context.newCDPSession(page);
    const touch = (
      type: "touchStart" | "touchMove" | "touchEnd",
      x: number,
      y: number,
    ) =>
      cdp.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: type === "touchEnd" ? [] : [{ x, y }],
      });
    const start = await centre(players(foxes(page)).first().locator(".name"));
    const target = await centre(owls(page).locator(".team-head"));
    await touch("touchStart", start.x, start.y);
    await expect(lifted(page)).toHaveCount(1, { timeout: 1500 });
    for (let i = 1; i <= 8; i++) {
      await touch(
        "touchMove",
        start.x + ((target.x - start.x) * i) / 8,
        start.y + ((target.y - start.y) * i) / 8,
      );
    }
    await expect(owls(page)).toHaveAttribute("data-over");
    await touch("touchEnd", target.x, target.y);
    await expect(players(owls(page))).toHaveCount(3);
    expect(await page.evaluate(() => globalThis.scrollY)).toBe(0);
  });
});

test.describe("mouse: moving a player", () => {
  test("a row is dragged onto a team, and Escape puts it back", async ({ page }) => {
    await open(page, [800, 900], { look: "web" });
    const row = players(foxes(page)).first();
    const start = await centre(row.locator(".name"));
    const target = await centre(owls(page).locator(".team-head"));
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(target.x, target.y, { steps: 8 });
    await expect(lifted(page)).toHaveCount(1);
    await expect(owls(page)).toHaveAttribute("data-over");
    await page.keyboard.press("Escape");
    await expect(lifted(page)).toHaveCount(0);
    await expect(owls(page)).not.toHaveAttribute("data-over");
    await page.mouse.up();
    await expect(players(foxes(page))).toHaveCount(3);

    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(target.x, target.y, { steps: 8 });
    await page.mouse.up();
    await expect(players(foxes(page))).toHaveCount(2);
    await expect(players(owls(page))).toHaveCount(3);
  });
});
