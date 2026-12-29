// The deck builder in room creation (SCR-05b, 03 §4.2 step 3, 01 §5.6) against
// the local stack: the map's facts decide which cards start out of the deck,
// the host changes counts and filters, and what the api has is the deck that
// was built. Copy is draft, so the checks use roles, test ids and the room the
// api returns, and only the few words that are the point of a check.
import { expect, type Page, test } from "@playwright/test";
import { type MapSeed, type Session, signInWithMaps } from "../src/accounts.ts";
import { e2eEnv } from "../src/env.ts";

const env = e2eEnv();

interface RoomView {
  settings: {
    expansion: boolean;
    deck: { entries: { defId: string; count: number }[] } | null;
  };
}

const PUBLISHED = { number: 1, at: "2026-12-05T10:00:00.000Z" } as const;

/** A map with no bridges, no Street View to speak of, and the other layers the cards ask for. */
const BARE: MapSeed = {
  id: "map_bare",
  title: "Bare Island",
  stations: 312,
  published: PUBLISHED,
  featureCounts: {
    museum: 2,
    post_office: 1,
    commercial_airport: 1,
    body_of_water: 3,
  },
  limitedStreetView: true,
};

/** A map that has everything. */
const FULL: MapSeed = {
  id: "map_full",
  title: "Full City",
  stations: 312,
  published: PUBLISHED,
  featureCounts: {
    bridge: 9,
    museum: 2,
    post_office: 1,
    commercial_airport: 1,
    body_of_water: 3,
  },
};

const next = (page: Page) => page.getByRole("button", { name: "Next" });
const back = (page: Page) =>
  // The step's own Back, not the top bar's: it is in the screen's pinned foot
  // on a phone, outside the page's test id.
  page.locator("[data-stack-foot], [data-testid=room-create]").getByRole(
    "button",
    { name: "Back" },
  );
const done = (page: Page) => page.getByRole("button", { name: "Done" });
const create = (page: Page) =>
  page.getByRole("button", { name: "Create room" });
const deckPage = (page: Page) => page.getByTestId("deck-builder");

async function pickMap(page: Page, title: string): Promise<void> {
  await page.getByRole("radio", { name: new RegExp(title) }).check({
    force: true,
  });
}

/** The rules step, with the map picked. */
async function toRules(page: Page, title: string): Promise<void> {
  await page.goto(`${env.webUrl}/rooms/new`);
  await expect(page.getByTestId("room-create")).toBeVisible();
  await pickMap(page, title);
  await next(page).click();
  await next(page).click();
  await expect(page.getByTestId("step-rules")).toBeVisible();
}

/** Schedule: play now. Then review and create. */
async function createNow(page: Page): Promise<string> {
  await next(page).click();
  await page.getByRole("radio", { name: "Play now" }).check({ force: true });
  await next(page).click();
  await create(page).click();
  await expect(page).toHaveURL(/\/rooms\/rom_[A-Za-z0-9_-]{22}/);
  return /\/rooms\/(rom_[A-Za-z0-9_-]{22})/.exec(page.url())![1]!;
}

const roomOf = (session: Session, id: string) =>
  session.call<RoomView>("GET", `/v1/rooms/${id}`);

const count = (room: RoomView, defId: string) =>
  room.settings.deck!.entries.find((e) => e.defId === defId)?.count;
const sum = (room: RoomView) =>
  room.settings.deck!.entries.reduce((n, e) => n + e.count, 0);

test.describe("deck builder", () => {
  test.describe("on a phone", () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test("the map takes cards out, the host changes the rest, and the api has the deck", async ({ page, context }) => {
      const account = await signInWithMaps(context, env, {
        products: ["base", "exp1"],
        maps: [BARE, FULL],
      });
      await toRules(page, "Bare Island");
      // The map's facts are read after the pick. Bridge Troll and the
      // Unguided Tourist have nothing to play on here.
      await expect(page.getByText("Standard, 178 cards")).toBeVisible();

      await page.getByRole("button", { name: "Customise deck" }).click();
      await expect(deckPage(page)).toBeVisible();
      await expect(page.getByTestId("step-rules")).toHaveCount(0);
      await expect(
        page.getByRole("switch", { name: "Curse of the Bridge Troll" }),
      )
        .not.toBeChecked();
      await expect(page.getByTestId("deck-card-curse_bridge_troll"))
        .toContainText("This map has no bridges.");
      await expect(page.getByTestId("deck-card-curse_unguided_tourist"))
        .toContainText("Street View coverage is limited");
      await expect(page.getByText(/The map leaves[^a-z]*2[^a-z]*cards/))
        .toBeVisible();
      // The curses the map has a use for are in.
      await expect(
        page.getByRole("switch", { name: "Curse of the Curious Explorer" }),
      )
        .toBeChecked();

      // Done is a foot that stays on screen over a list of 180 cards.
      await expect(done(page)).toBeInViewport();
      await page.getByTestId("deck-card-x_curse_shrewd_critic")
        .scrollIntoViewIfNeeded();
      await expect(done(page)).toBeInViewport();
      await page.getByRole("heading", { name: "Deck", level: 2 })
        .scrollIntoViewIfNeeded();

      // Counts, a switch and a filter with a bulk action.
      await page.getByRole("button", { name: /^Decrease.*Veto Question/ })
        .click();
      await page.getByRole("switch", { name: "Curse of the Bridge Troll" })
        .check({ force: true });
      await page.getByRole("button", { name: "Costs money" }).click();
      await expect(page.getByTestId("deck-match"))
        .toContainText(/4[^a-z]*cards match/);
      await page.getByRole("button", { name: "Take these out" }).click();
      await page.getByRole("button", { name: "Costs money" }).click();
      await expect(page.getByText("Curse of the Egg Partner")).toBeVisible();
      await expect(
        page.getByRole("switch", { name: "Curse of the Egg Partner" }),
      )
        .not.toBeChecked();

      await done(page).click();
      await expect(page.getByTestId("step-rules")).toBeVisible();
      await expect(deckPage(page)).toHaveCount(0);
      // 178 - veto + bridge troll - four money curses.
      await expect(page.getByText("Customised, 174 cards")).toBeVisible();

      const id = await createNow(page);
      const room = await roomOf(account, id);
      expect(room.settings.expansion).toBe(true);
      expect(sum(room)).toBe(174);
      expect(count(room, "veto")).toBe(3);
      expect(count(room, "curse_bridge_troll")).toBe(1);
      expect(count(room, "curse_unguided_tourist")).toBe(0);
      expect(count(room, "curse_egg_partner")).toBe(0);
      expect(count(room, "curse_impressionable_consumer")).toBe(0);
      expect(count(room, "x_curse_bargain_hunter")).toBe(0);
      expect(count(room, "x_curse_anonymous_benefactor")).toBe(0);
      expect(count(room, "x_curse_planespotter")).toBe(1);
    });

    test("changing the map runs the check again", async ({ page, context }) => {
      const account = await signInWithMaps(context, env, {
        products: ["base", "exp1"],
        maps: [BARE, FULL],
      });
      await toRules(page, "Bare Island");
      await expect(page.getByText("Standard, 178 cards")).toBeVisible();

      await back(page).click();
      await back(page).click();
      await pickMap(page, "Full City");
      await next(page).click();
      await next(page).click();
      await expect(page.getByText("Standard, 180 cards")).toBeVisible();
      const id = await createNow(page);
      // The whole standard deck, so the room stores no custom one.
      expect((await roomOf(account, id)).settings.deck).toBeNull();
    });

    test("without the expansion the deck is the base cards", async ({ page, context }) => {
      const account = await signInWithMaps(context, env, {
        products: ["base"],
        maps: [FULL],
      });
      await toRules(page, "Full City");
      await expect(page.getByText("Standard, 100 cards")).toBeVisible();
      await page.getByRole("button", { name: "Customise deck" }).click();
      // No expansion: nothing to choose a preset from, and no expansion cards.
      await expect(page.getByRole("radiogroup", { name: "Start from" }))
        .toHaveCount(0);
      await expect(page.getByTestId("deck-card-x_curse_shrewd_critic"))
        .toHaveCount(0);
      await page.getByRole("button", { name: /^Decrease.*Veto Question/ })
        .click();
      await done(page).click();
      const id = await createNow(page);
      const room = await roomOf(account, id);
      expect(sum(room)).toBe(99);
      expect(room.settings.deck!.entries.some((e) => e.defId.startsWith("x_")))
        .toBe(false);
    });
  });

  test("a wide screen opens the builder as a page with the mix in a panel", async ({ page, context }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const account = await signInWithMaps(context, env, {
      products: ["base", "exp1"],
      maps: [BARE],
    });
    await page.goto(`${env.webUrl}/rooms/new`);
    await expect(page.getByTestId("room-create")).toBeVisible();
    await pickMap(page, "Bare Island");
    await page.getByRole("button", { name: "Customise deck" }).click();

    await expect(deckPage(page)).toBeVisible();
    await expect(page.getByTestId("step-map")).toHaveCount(0);
    // The panel is beside the list, and stays in view as the list scrolls.
    const panel = (await done(page).boundingBox())!;
    const row = (await page.getByTestId("deck-card-veto").boundingBox())!;
    expect(panel.x).toBeGreaterThan(row.x + row.width);
    await page.getByTestId("deck-card-x_curse_shrewd_critic")
      .scrollIntoViewIfNeeded();
    await expect(done(page)).toBeInViewport();
    await expect(page.getByRole("group", { name: "Deck mix" }))
      .toBeInViewport();

    // A preset starts the deck over, and the mix follows.
    const presets = page.getByRole("radiogroup", { name: "Start from" });
    await presets.getByText("Balanced", { exact: true }).click();
    await expect(presets.getByRole("radio", { name: "Balanced" }))
      .toBeChecked();
    await expect(page.getByRole("group", { name: "Deck mix" }))
      .toContainText(/25%/);
    await done(page).click();
    await expect(page.getByTestId("step-rules")).toBeVisible();
    await expect(page.getByText(/Customised, \d+ cards/)).toBeVisible();

    const day = page.getByTestId("day-1");
    await day.getByLabel("Date").fill("2026-06-14");
    await day.getByLabel("Starts").fill("09:00");
    await day.getByLabel("Ends").fill("21:00");
    await create(page).click();
    await expect(page).toHaveURL(/\/rooms\/rom_[A-Za-z0-9_-]{22}/);
    const id = /\/rooms\/(rom_[A-Za-z0-9_-]{22})/.exec(page.url())![1]!;
    const room = await roomOf(account, id);
    // The balanced preset keeps every time bonus and powerup, and half the curses.
    expect(sum(room)).toBe(142);
    expect(count(room, "tb_2_3_5")).toBe(25);
    expect(count(room, "curse_zoologist")).toBe(1);
    expect(count(room, "curse_cairn")).toBe(0);
    // The map's own advice still holds over the preset.
    expect(count(room, "curse_bridge_troll")).toBe(0);
  });
});
