// What a hider does with the hand, as a person does it on the page (SCR-12).
// The roles, test ids and the content catalog's card names find things; the
// draft copy never does, except for the few buttons that have no other handle.
import { expect, type Locator, type Page } from "@playwright/test";

export const open = (page: Page, tab: RegExp) =>
  page.getByRole("navigation").getByRole("button", { name: tab }).click();

export const hand = (page: Page) => page.getByTestId("hand-panel");

/** The Hand tab, to count its cards. */
export async function showHand(page: Page): Promise<void> {
  await open(page, /hand/i);
  await expect(hand(page)).toBeVisible();
}

/**
 * Takes the draw the hider is offered: picks a card if the picker asks for a
 * choice (the first, or the first whose name matches `named`) and keeps.
 */
export async function keepDraw(page: Page, named?: RegExp): Promise<void> {
  const picker = page.getByTestId("draw-picker");
  await expect(picker).toBeVisible();
  const confirm = picker.getByRole("button", { name: /^keep cards?$/i });
  const choices = picker.locator("button[aria-pressed]");
  // The cards mount a moment after the sheet: counting them at once on a busy
  // machine finds none and skips the pick. The sheet is ready when the cards
  // are there to choose from, or when nothing is left to choose.
  await expect(async () => {
    expect(
      await choices.count() > 0 || await confirm.isEnabled(),
    ).toBe(true);
  }).toPass();
  if (await choices.count() > 0) {
    await pick(
      named === undefined
        ? choices.first()
        : choices.filter({ hasText: named }).first(),
    );
  }
  await expect(confirm).toBeEnabled();
  await confirm.click();
  await expect(picker).toHaveCount(0);
}

/** Closes the sheet that shows cards a powerup drew straight into the hand. */
export async function acknowledgeReveal(page: Page): Promise<void> {
  const reveal = page.getByTestId("draw-reveal");
  await expect(reveal).toBeVisible();
  await reveal.getByRole("button", { name: /^keep cards?$/i }).click();
  await expect(reveal).toHaveCount(0);
}

/**
 * Takes whatever draw comes: a pick (the first card, or the first whose name
 * matches `named`), or a reveal of cards that go straight to the hand, as when
 * the deck has too few cards left to choose from.
 */
export async function takeDraw(page: Page, named?: RegExp): Promise<void> {
  const sheet = page.locator(
    "[data-testid=draw-picker],[data-testid=draw-reveal]",
  );
  await expect(sheet).toBeVisible();
  if (await sheet.getAttribute("data-testid") === "draw-picker") {
    await keepDraw(page, named);
  } else await acknowledgeReveal(page);
}

/** The play sheet of a powerup. */
export const sheetOf = (page: Page) => page.getByRole("dialog");

/** Plays the card behind the first Play button of the hand tab. */
export async function playFirst(page: Page): Promise<void> {
  await hand(page).getByRole("button", { name: /^play$/i }).first().click();
  await expect(sheetOf(page)).toBeVisible();
}

/** The Next button of the play sheet, not the carousel's. */
export const nextOf = (page: Page) =>
  sheetOf(page).getByRole("button", { name: /^next(?! card)/i });

/**
 * Chooses a card. In a carousel a tap on a card at the side only brings it to
 * the middle, so the card is tapped again until it is chosen.
 */
export async function pick(card: Locator): Promise<void> {
  for (let tap = 0; tap < 3; tap++) {
    await card.click();
    if (await card.getAttribute("aria-pressed") === "true") return;
  }
  throw new Error("the card was not chosen");
}

/** Chooses the first `count` cards of a choice step and moves on. */
export async function choose(page: Page, count: number): Promise<void> {
  const cards = sheetOf(page).locator("button[aria-pressed]");
  for (let i = 0; i < count; i++) await pick(cards.nth(i));
  await nextOf(page).click();
}

/** Holds a button down until it has filled: the web's way to confirm. */
export async function hold(page: Page, button: Locator): Promise<void> {
  await button.scrollIntoViewIfNeeded();
  const box = (await button.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(1500);
  await page.mouse.up();
}

/** Drags the thumb of a swipe-to-confirm to the end of its track (iOS and Android looks). */
export async function slide(page: Page, thumb: Locator): Promise<void> {
  await thumb.scrollIntoViewIfNeeded();
  const track = (await thumb.locator("xpath=ancestor::*[@role='group'][1]")
    .boundingBox())!;
  const box = (await thumb.boundingBox())!;
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(track.x + track.width - 4, y, { steps: 12 });
  await page.mouse.up();
}

/** Declares a station other than `not` in the station picker of `scope`. */
export async function declareOther(
  scope: Locator,
  not: string,
): Promise<string> {
  const radios = scope.getByTestId("station-picker").getByRole("radio");
  await expect(radios.nth(1)).toBeVisible();
  const count = await radios.count();
  for (let i = 0; i < count; i++) {
    const name = (await radios.nth(i).evaluate((el) =>
      (el as HTMLInputElement).labels?.[0]?.textContent ?? ""
    )).trim();
    if (name !== not) {
      await radios.nth(i).check();
      await scope.getByTestId("declare-station").getByRole("button").click();
      return name;
    }
  }
  throw new Error("no other station");
}
