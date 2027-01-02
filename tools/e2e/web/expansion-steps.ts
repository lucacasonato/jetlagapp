// What a hider does to get an expansion card into the hand, as a person does
// it on the page (SCR-17).
import { expect, type Page } from "@playwright/test";
import { handOf, type Table } from "../src/game-setup.ts";
import { acknowledgeReveal, pick, showHand } from "./hand-steps.ts";

/**
 * Keeps the card of the open draw whose text matches `named`, or the first one
 * when the offer has no such card.
 */
export async function keepPreferring(page: Page, named: RegExp): Promise<void> {
  const sheet = page.locator(
    "[data-testid=draw-picker],[data-testid=draw-reveal]",
  );
  await expect(sheet).toBeVisible();
  if (await sheet.getAttribute("data-testid") !== "draw-picker") {
    await acknowledgeReveal(page);
    return;
  }
  const picker = page.getByTestId("draw-picker");
  const choices = picker.locator("button[aria-pressed]");
  await expect(async () => {
    expect(await choices.count()).toBeGreaterThan(0);
  }).toPass();
  const wanted = choices.filter({ hasText: named });
  await pick(await wanted.count() > 0 ? wanted.first() : choices.first());
  const confirm = picker.getByRole("button", { name: /^keep cards?$/i });
  await expect(confirm).toBeEnabled();
  await confirm.click();
  await expect(picker).toHaveCount(0);
}

/**
 * The seekers ask until the hider's hand holds `defId` and `size` cards. The
 * deck is dealt in the order the table lists it, so a card listed first is in
 * the first draw.
 */
export async function drawUntil(
  table: Table,
  defId: string,
  named: RegExp,
  size: number,
): Promise<void> {
  await showHand(table.hider);
  for (let i = 0; i < 9; i++) {
    const have = await handOf(table.hiderApi, table.gameId);
    if (have.some((c) => c.defId === defId) && have.length >= size) {
      return;
    }
    await table.ask(i);
    await keepPreferring(table.hider, named);
    await expect.poll(async () =>
      (await handOf(table.hiderApi, table.gameId)).length
    ).toBe(have.length + 1);
  }
  throw new Error(`${defId} was not drawn`);
}

/** A station's radio: its name, then how far it is from the hider. */
export const stationNamed = (name: string): RegExp =>
  new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}( |$)`);

const fill = (ids: readonly string[]) =>
  Object.fromEntries(ids.map((id) => [id, 1]));

/**
 * The stack deals a deck in the order of the catalog, not the order a spec
 * lists it in. These decks put the card of the spec first, and curses after it
 * so that the pile is not empty once the card is drawn.
 */
export const PROPHET_DECK = {
  x_curse_prophet: 1,
  ...fill([
    "x_curse_open_mind",
    "x_curse_seventh_seal",
    "x_curse_sniper",
    "x_curse_okaihau_express",
    "x_curse_data_leak",
    "x_curse_prosperous_home",
    "x_curse_queue",
    "x_curse_zipped_lip",
  ]),
};

export const EMPTY_MIND_DECK = {
  x_curse_empty_mind: 1,
  ...fill([
    "x_curse_pomologist",
    "x_curse_divine_blessing",
    "x_curse_chasm",
    "x_curse_clone",
    "x_curse_featherless_flight",
    "x_curse_anonymous_benefactor",
    "x_curse_open_mind",
    "x_curse_seventh_seal",
  ]),
};
