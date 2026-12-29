import { expect, type Page, test } from "@playwright/test";
import type { GalleryGlobals } from "../src/globals.ts";
import { openStory } from "./stories.ts";

// Interaction tests for the deck builder (SCR-05b). Each story is a pretend
// controller over the real card catalog, so the counts, the mix, the presets,
// the filters and the map advice are the ones the app shows.

const DESKTOP = [1280, 900] as const;
const PHONE = [390, 844] as const;

async function open(
  page: Page,
  name: string,
  viewport: readonly [number, number] = DESKTOP,
  globals: Partial<GalleryGlobals> = {},
): Promise<void> {
  const id = `rooms-deckbuilder--${name}`;
  await openStory(
    page,
    { id, title: id, name: id },
    { name: id, globals: { look: "web", ...globals }, viewport },
  );
}

const total = (page: Page, count: number) =>
  expect(
    page.getByTestId("deck-builder").getByText(
      `${count} cards in the deck`,
      { exact: true },
    ),
  ).toBeVisible();

/** The story with its page in a scroll box of its own, as in the app. */
async function openScrolling(
  page: Page,
  name: string,
  viewport: readonly [number, number],
): Promise<void> {
  await open(page, name, viewport);
  await page.goto(`${page.url()}&scroll=1`);
  await page.waitForSelector("body.sb-show-main");
  await page.evaluate(() => document.fonts.ready);
}

/** Scrolls the page of the story, which is a box of its own as in the app. */
async function scrollList(page: Page): Promise<void> {
  const box = page.getByTestId("deck-scroll");
  await box.evaluate((el) => el.scrollTo(0, 1500));
  await expect.poll(() => box.evaluate((el) => el.scrollTop)).toBeGreaterThan(
    500,
  );
}

const group = (page: Page, id: string) => page.getByTestId(`deck-group-${id}`);

test.describe("DeckBuilder", () => {
  test("starts with the base deck and its mix", async ({ page }) => {
    await open(page, "base-deck");
    await total(page, 100);
    await expect(group(page, "timeBonus")).toContainText("55 cards");
    await expect(group(page, "powerup")).toContainText("21 cards");
    await expect(group(page, "curse")).toContainText("24 cards");
    // The mix is text, with each target beside it.
    const mix = page.getByRole("group", { name: "Deck mix" });
    await expect(mix).toContainText("Time bonuses");
    await expect(mix).toContainText("55 · 55%");
    await expect(mix).toContainText("Aim for 50%");
    // No expansion, so no presets to choose from.
    await expect(page.getByRole("radiogroup", { name: "Start from" }))
      .toHaveCount(0);
  });

  test("a count changes the deck, the group and the mix", async ({ page }) => {
    await open(page, "base-deck");
    await page.getByRole("button", { name: /^Decrease.*Veto Question/ })
      .click();
    await total(page, 99);
    await expect(group(page, "powerup")).toContainText("20 cards");
    await expect(page.getByRole("group", { name: "Deck mix" })).toContainText(
      "20 · 20%",
    );
    await expect(page.getByRole("spinbutton", { name: "Veto Question" }))
      .toHaveAttribute("aria-valuenow", "3");
  });

  test("the count is a spinbutton the keyboard can drive", async ({ page }) => {
    await open(page, "base-deck");
    const veto = page.getByRole("spinbutton", { name: "Veto Question" });
    await veto.focus();
    await veto.press("ArrowDown");
    await expect(veto).toHaveAttribute("aria-valuenow", "3");
    await veto.press("Home");
    await expect(veto).toHaveAttribute("aria-valuenow", "0");
    await expect(
      page.getByRole("button", { name: /^Decrease.*Veto Question/ }),
    ).toBeDisabled();
    await veto.press("End");
    await expect(veto).toHaveAttribute("aria-valuenow", "4");
    await total(page, 100);
  });

  test("a card with one copy is a switch", async ({ page }) => {
    await open(page, "base-deck");
    const egg = page.getByRole("switch", { name: "Curse of the Egg Partner" });
    await expect(egg).toBeChecked();
    await egg.focus();
    await egg.press("Space");
    await expect(egg).not.toBeChecked();
    await total(page, 99);
    await expect(group(page, "curse")).toContainText("23 cards");
    // The card says why it might not belong, in its own words.
    await expect(page.getByTestId("deck-card-curse_egg_partner")).toContainText(
      "object to this curse on ethical grounds",
    );
  });

  test("Done reports the deck", async ({ page }) => {
    await open(page, "base-deck");
    await page.getByRole("button", { name: /^Decrease.*Veto Question/ })
      .click();
    await page.getByRole("button", { name: "Done" }).click();
    await expect(page.getByTestId("deck-done")).toContainText(
      "99 cards in the deck",
    );
  });

  test("with the expansion, presets start the deck over", async ({ page }) => {
    await open(page, "with-the-expansion");
    await total(page, 180);
    const presets = page.getByRole("radiogroup", { name: "Start from" });
    await expect(presets.getByRole("radio", { name: "Everything" }))
      .toBeChecked();

    await presets.getByText("Balanced", { exact: true }).click();
    await expect(presets.getByRole("radio", { name: "Balanced" }))
      .toBeChecked();
    await total(page, 142);
    // Near the recommended mix: curses are about a quarter.
    await expect(page.getByRole("group", { name: "Deck mix" })).toContainText(
      "36 · 25%",
    );
    await expect(page.getByText("Every time bonus and powerup of both sets"))
      .toBeVisible();

    await presets.getByText("Base", { exact: true }).click();
    await total(page, 100);
    await presets.getByText("Everything", { exact: true }).click();
    await total(page, 180);
  });

  test("Reset undoes the changes and shows only when there are some", async ({ page }) => {
    await open(page, "with-the-expansion");
    const reset = page.getByRole("button", { name: "Reset deck" });
    await expect(reset).toHaveCount(0);
    await page.getByRole("button", { name: /^Decrease.*Veto Question/ })
      .click();
    await total(page, 179);
    await reset.click();
    await total(page, 180);
    await expect(reset).toHaveCount(0);
  });

  test("expansion cards come after the base ones, under their own label", async ({ page }) => {
    await open(page, "with-the-expansion");
    const curses = group(page, "curse");
    await expect(curses.getByText("Expansion", { exact: true })).toHaveCount(1);
    await expect(curses.getByText("Curse of the Mind Meld")).toBeVisible();
  });

  test("a map without bridges or museums leaves those curses out, with the reason", async ({ page }) => {
    await open(page, "map-leaves-cards-out");
    await total(page, 175);
    await expect(
      page.getByText(/The map leaves[^a-z]*5[^a-z]*cards out of the deck\./),
    ).toBeVisible();
    const troll = page.getByRole("switch", {
      name: "Curse of the Bridge Troll",
    });
    await expect(troll).not.toBeChecked();
    await expect(page.getByTestId("deck-card-curse_bridge_troll"))
      .toContainText("This map has no bridges.");
    await expect(page.getByTestId("deck-card-x_curse_planespotter"))
      .toContainText("This map has no commercial airports.");
    await expect(page.getByTestId("deck-card-curse_unguided_tourist"))
      .toContainText("Street View coverage is limited");
    // A card the map has no quarrel with stays in.
    await expect(
      page.getByRole("switch", { name: "Curse of Water Weight" }),
    ).toBeChecked();

    // The host can put one back.
    await troll.focus();
    await troll.press("Space");
    await expect(troll).toBeChecked();
    await total(page, 176);
    await expect(
      page.getByText(/The map leaves[^a-z]*4[^a-z]*cards out of the deck\./),
    ).toBeVisible();
  });

  test("the map's line has a link that shows the cards it left out", async ({ page }) => {
    await open(page, "map-leaves-cards-out");
    await page.getByRole("button", { name: "Show them" }).click();
    await expect(page.getByRole("button", { name: "Left out by the map" }))
      .toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("deck-match")).toContainText(
      /5[^a-z]*cards match\. 0 in the deck\./,
    );
    // The link is for the filter that is not on.
    await expect(page.getByRole("button", { name: "Show them" }))
      .toHaveCount(0);
  });

  test("the map says what it has, as well as what it lacks", async ({ page }) => {
    await open(page, "map-leaves-cards-out");
    await expect(page.getByTestId("deck-card-curse_water_weight"))
      .toContainText("This map has bodies of water.");
    await expect(page.getByTestId("deck-card-curse_water_weight"))
      .not.toContainText("If there are no bodies of water");
  });

  test("time bonuses are short in the list and whole by name", async ({ page }) => {
    await open(page, "base-deck", PHONE);
    await expect(group(page, "timeBonus")).toContainText("2m · 3m · 5m");
    await expect(page.getByRole("spinbutton", { name: /^Time bonus: 2 min/ }))
      .toHaveCount(1);
  });

  test("a map that has everything leaves nothing out", async ({ page }) => {
    await open(page, "map-has-everything");
    await total(page, 180);
    await expect(page.getByText("The map leaves")).toHaveCount(0);
    await expect(
      page.getByRole("switch", { name: "Curse of the Bridge Troll" }),
    ).toBeChecked();
  });

  test("a filter narrows the list, and acts on the cards it shows", async ({ page }) => {
    await open(page, "map-leaves-cards-out");
    const money = page.getByRole("button", { name: "Costs money" });
    await expect(money).toHaveAttribute("aria-pressed", "false");
    await money.click();
    await expect(money).toHaveAttribute("aria-pressed", "true");
    const match = page.getByTestId("deck-match");
    await expect(match).toContainText("4 cards match. 4 in the deck.");
    await expect(page.getByRole("switch")).toHaveCount(4);
    await expect(page.getByRole("spinbutton")).toHaveCount(0);

    // Everything shown is already in: there is nothing to put back.
    await expect(page.getByRole("button", { name: "Put these back" }))
      .toBeDisabled();
    await page.getByRole("button", { name: "Take these out" }).click();
    await expect(page.getByRole("button", { name: "Take these out" }))
      .toBeDisabled();
    await expect(match).toContainText("4 cards match. 0 in the deck.");
    await total(page, 171);
    await page.getByRole("button", { name: "Put these back" }).click();
    await expect(match).toContainText("4 cards match. 4 in the deck.");
    await total(page, 175);

    // Filters add up, and turning them off shows the whole list.
    await page.getByRole("button", { name: "Needs bridges" }).click();
    await expect(match).toContainText("5 cards match. 4 in the deck.");
    await money.click();
    await page.getByRole("button", { name: "Needs bridges" }).click();
    await expect(match).toHaveCount(0);
    await expect(page.getByRole("spinbutton").first()).toBeVisible();
  });

  test("an empty deck says it cannot be used", async ({ page }) => {
    await open(page, "empty-deck");
    await total(page, 0);
    await expect(page.getByText("The deck is empty. Put at least one card in."))
      .toBeVisible();
    await page.getByRole("switch", { name: "Curse of the Egg Partner" })
      .focus();
    await page.keyboard.press("Space");
    await expect(page.getByText("1 card in the deck", { exact: true }))
      .toBeVisible();
    await expect(page.getByText("The deck is empty.")).toHaveCount(0);
  });

  test("on a phone it is one column: the mix, the list, then Done", async ({ page }) => {
    await open(page, "base-deck", PHONE);
    const mix = (await page.getByRole("group", { name: "Deck mix" })
      .boundingBox())!;
    const row = (await page.getByTestId("deck-card-veto").boundingBox())!;
    const done = (await page.getByRole("button", { name: "Done" })
      .boundingBox())!;
    expect(mix.y).toBeLessThan(row.y);
    expect(row.y).toBeLessThan(done.y);
    expect(done.width).toBeGreaterThan(PHONE[0] * 0.8);
    // Nothing runs off the side.
    const scrolls = await page.evaluate(() =>
      document.documentElement.scrollWidth > innerWidth
    );
    expect(scrolls).toBe(false);
  });

  test("on a wide window the mix and Done are a panel beside the list", async ({ page }) => {
    await openScrolling(page, "base-deck", DESKTOP);
    const done = (await page.getByRole("button", { name: "Done" })
      .boundingBox())!;
    const row = (await page.getByTestId("deck-card-veto").boundingBox())!;
    expect(done.x).toBeGreaterThan(row.x + row.width);
    // The panel stays in view as the list scrolls.
    await scrollList(page);
    await expect(page.getByRole("button", { name: "Done" })).toBeInViewport();
    await expect(page.getByRole("group", { name: "Deck mix" }))
      .toBeInViewport();
  });
});
