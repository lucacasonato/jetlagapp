import { expect, type Locator, type Page, test } from "@playwright/test";
import type { GalleryGlobals } from "../src/globals.ts";
import { openStory } from "./stories.ts";

// Interaction tests for the expansion's parts (SCR-17): the searchable pick
// list, the Time Trap list, the card order and the trap on a station's
// details. Every story is a pretend server: nothing waits on a real timer.

const DESKTOP = [800, 900] as const;

async function open(
  page: Page,
  id: string,
  globals: Partial<GalleryGlobals> = {},
): Promise<void> {
  await openStory(
    page,
    { id, title: id, name: id },
    { name: id, globals: { look: "web", ...globals }, viewport: DESKTOP },
  );
}

// Messages isolate their parameters for bidirectional text, so a text that
// holds a parameter has invisible marks around it. These patterns skip them.
const ISOLATES = "[\\u2066-\\u2069]*";
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const rx = (text: string, anchored = true): RegExp =>
  new RegExp(
    `${anchored ? `^${ISOLATES}` : ""}${[...text].map(escape).join(ISOLATES)}${
      anchored ? `${ISOLATES}$` : ""
    }`,
  );

/** The text a story harness shows for the test. */
const readout = (page: Page, id: string): Locator => page.getByTestId(id);

test.describe("PickList", () => {
  test("the search narrows the list and says how many match", async ({ page }) => {
    await open(page, "curses-picklist--stations");
    const list = page.getByTestId("pick-list");
    await expect(list.getByRole("radio")).toHaveCount(8);
    await expect(list.getByText("8 matches")).toBeVisible();
    await list.getByRole("combobox", { name: "Search" }).fill("mon");
    await expect(list.getByRole("radio")).toHaveCount(3);
    await expect(list.getByText("3 matches")).toBeVisible();
    // Accents and case do not matter.
    await list.getByRole("combobox", { name: "Search" }).fill("REVOIRES");
    await expect(list.getByRole("radio")).toHaveCount(1);
    await expect(list.getByText("1 match", { exact: true })).toBeVisible();
  });

  test("choosing a line reports it and keeps it while the search changes", async ({ page }) => {
    await open(page, "curses-picklist--stations");
    const list = page.getByTestId("pick-list");
    await expect(readout(page, "picked")).toHaveText(rx("none"));
    await list.getByRole("radio", { name: "Larvotto" }).check();
    await expect(readout(page, "picked")).toHaveText(rx("s-3"));
    await list.getByRole("combobox", { name: "Search" }).fill("fontv");
    await list.getByRole("radio", { name: "Fontvieille" }).check();
    await expect(readout(page, "picked")).toHaveText(rx("s-2"));
  });

  test("lines can be sorted by distance, with it at the end of each", async ({ page }) => {
    await open(page, "curses-picklist--nearest-first");
    const rows = page.getByTestId("pick-list").getByRole("radio");
    await expect(rows.first()).toHaveAccessibleName(/Monte-Carlo/);
    await expect(page.getByText("0.3 km")).toBeVisible();
    await expect(rows.last()).toHaveAccessibleName(/Les Révoires/);
  });

  test("sections have a heading each, and the search keeps them", async ({ page }) => {
    await open(page, "curses-picklist--in-sections");
    const list = page.getByTestId("pick-list");
    await expect(list.getByRole("heading", { name: "Matching" })).toBeVisible();
    await expect(list.getByRole("heading", { name: "Radar" })).toBeVisible();
    await list.getByRole("combobox", { name: "Search" }).fill("larv");
    await expect(list.getByRole("heading")).toHaveCount(1);
    await list.getByRole("radio", { name: "Larvotto" }).check();
    await expect(readout(page, "picked")).toHaveText(rx("s-3"));
  });

  test("a line can carry a hint", async ({ page }) => {
    await open(page, "curses-picklist--with-a-hint");
    await expect(page.getByText("Your own hiding zone")).toBeVisible();
  });

  test("an empty list says so, and a loading one says it is loading", async ({ page }) => {
    await open(page, "curses-picklist--empty");
    await expect(page.getByText("Nothing matches.")).toBeVisible();
    await open(page, "curses-picklist--loading");
    await expect(page.getByText("Loading the list.")).toBeVisible();
    await expect(page.getByRole("radio")).toHaveCount(0);
  });
});

test.describe("TimeTrapList", () => {
  test("every trap has its station and what it is worth now", async ({ page }) => {
    await open(page, "curses-timetraplist--hider");
    await expect(page.getByTestId("time-trap")).toHaveCount(3);
    const first = page.getByTestId("time-trap").first();
    await expect(first).toContainText("Larvotto");
    await expect(first.getByTestId("time-trap-value")).toHaveText(/\+18 min/);
    await expect(first).toContainText(/Grows by 6 min every 30 min/);
    await expect(first).toHaveAttribute("data-state", "live");
  });

  test("the hider says the seekers passed through, with a hold", async ({ page }) => {
    await open(page, "curses-timetraplist--hider");
    const claim = page.getByTestId("time-trap").first().getByRole("button", {
      name: /^Seekers passed through/,
    });
    await claim.focus();
    // A press sends nothing; the keyboard holds, and the hold confirms.
    await page.keyboard.press("Enter");
    await expect(readout(page, "claimed")).toHaveText(rx("none"));
    await page.keyboard.down("Enter");
    await expect(readout(page, "claimed")).toHaveText(rx("t-1"));
    await page.keyboard.up("Enter");
  });

  test("the seekers have their own words for the same claim", async ({ page }) => {
    await open(page, "curses-timetraplist--seekers");
    await expect(
      page.getByRole("button", { name: /^We passed through/ }),
    ).toHaveCount(2);
    await expect(
      page.getByRole("button", { name: /^Seekers passed through/ }),
    ).toHaveCount(0);
  });

  test("a claim on its way is off for that trap only", async ({ page }) => {
    await open(page, "curses-timetraplist--sending");
    const claims = page.getByRole("button", {
      name: /^Seekers passed through/,
    });
    await expect(claims.first()).toBeDisabled();
    await expect(claims.nth(1)).toBeEnabled();
  });

  test("a refused claim says why", async ({ page }) => {
    await open(page, "curses-timetraplist--refused");
    await expect(page.getByText("Not triggered", { exact: true }))
      .toBeVisible();
    await expect(page.getByText("That trap is already triggered."))
      .toBeVisible();
  });

  test("a trap that was triggered keeps its value and has no action", async ({ page }) => {
    await open(page, "curses-timetraplist--triggered");
    const trap = page.getByTestId("time-trap");
    await expect(trap).toHaveCount(1);
    await expect(trap).toHaveAttribute("data-state", "triggered");
    await expect(trap).toContainText("Triggered");
    await expect(trap.getByTestId("time-trap-value")).toHaveText(/\+12 min/);
    await expect(trap.getByRole("button")).toHaveCount(0);
  });
});

test.describe("CardOrder", () => {
  const handle = (page: Page, position: number) =>
    page.getByRole("button", { name: new RegExp(`position ${position}$`) });

  test("the first cards are small faces, and every row has a handle", async ({ page }) => {
    await open(page, "curses-cardorder--top-four");
    await expect(readout(page, "order")).toHaveText(rx("c-1,c-2,c-3,c-4"));
    await expect(page.getByTestId("order-row")).toHaveCount(4);
    await expect(page.getByRole("button", { name: /^Reorder/ })).toHaveCount(4);
  });

  test("the arrow keys on a handle move the card, and the handle keeps the focus", async ({ page }) => {
    await open(page, "curses-cardorder--top-four");
    await handle(page, 2).focus();
    await page.keyboard.press("ArrowUp");
    await expect(readout(page, "order")).toHaveText(rx("c-2,c-1,c-3,c-4"));
    // It is number 1 now, and still the focused control.
    await expect(handle(page, 1)).toBeFocused();
    await expect(page.getByTestId("order-said")).toContainText("number 1 of 4");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await expect(readout(page, "order")).toHaveText(rx("c-1,c-3,c-2,c-4"));
    // The ends stay where they are.
    await page.keyboard.press("End");
    await expect(readout(page, "order")).toHaveText(rx("c-1,c-3,c-4,c-2"));
    await page.keyboard.press("ArrowDown");
    await expect(readout(page, "order")).toHaveText(rx("c-1,c-3,c-4,c-2"));
  });

  test("dragging a handle over another row puts the card there", async ({ page }) => {
    await open(page, "curses-cardorder--top-four");
    const grab = await handle(page, 4).boundingBox();
    const first = await page.getByTestId("order-row").first().boundingBox();
    await page.mouse.move(
      grab!.x + grab!.width / 2,
      grab!.y + grab!.height / 2,
    );
    await page.mouse.down();
    await page.mouse.move(grab!.x + 4, first!.y + 4, { steps: 8 });
    await page.mouse.up();
    await expect(readout(page, "order")).toHaveText(rx("c-4,c-1,c-2,c-3"));
  });
});

test.describe("FeatureDetail with a Time Trap", () => {
  test("says what the trap is worth now and how it grows", async ({ page }) => {
    await open(page, "map-featuredetail--station-with-a-time-trap");
    const trap = page.getByTestId("feature-trap");
    await expect(trap).toContainText(/Time Trap here, worth \+18 min now/);
    await expect(trap).toContainText(/Grows by 6 min every 30 min/);
  });

  test("a station without one says nothing of traps", async ({ page }) => {
    await open(page, "map-featuredetail--station");
    await expect(page.getByTestId("feature-trap")).toHaveCount(0);
  });
});
