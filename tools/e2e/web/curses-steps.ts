// What the hider and the seekers do with a curse, as a person does it on the
// page (SCR-13). Like `hand-steps.ts`: roles, test ids and the content
// catalog's card names find things; the draft copy never does, except for the
// few buttons that have no other handle.
import { expect, type Locator, type Page } from "@playwright/test";
import { ApiError } from "../src/accounts.ts";
import { sendIntent } from "../src/accounts.ts";
import { MONACO } from "../src/accounts.ts";
import { SimClockClient } from "../src/clock.ts";
import { e2eEnv } from "../src/env.ts";
import { fixAt } from "../src/accounts.ts";
import type { Table } from "../src/game-setup.ts";
import { carPhoto } from "../src/photo.ts";
import {
  choose,
  hold,
  nextOf,
  open,
  pick,
  sheetOf,
  showHand,
  takeDraw,
} from "./hand-steps.ts";

/** The card names of the content catalog. */
export const CURSE = {
  rightTurn: /right turn/i,
  luxuryCar: /luxury car/i,
  gamblersFeet: /gambler/i,
  labyrinth: /labyrinth/i,
  birdGuide: /bird guide/i,
  cairn: /cairn/i,
  ransomNote: /ransom note/i,
  spottyMemory: /spotty memory/i,
  jammedDoor: /jammed door/i,
  hangman: /hangman/i,
  lemon: /lemon phylactery/i,
  tumble: /endless tumble/i,
  uTurn: /u-turn/i,
  bridgeTroll: /bridge troll/i,
  drainedBrain: /drained brain/i,
} as const;

export const castSheet = (page: Page) => page.getByTestId("cast-sheet");

/**
 * The hider draws once per entry of `named`: the seekers ask, the hider keeps
 * the card of that name from the offer, or the first if the entry is
 * `undefined`. Every curse is in the base deck once, so a spec sets a deck of
 * the few cards it needs, and a draw that has too few cards left to choose
 * from puts them in the hand (`takeDraw`).
 */
export async function drawCards(
  table: Table,
  named: readonly (RegExp | undefined)[],
  from = 0,
): Promise<void> {
  await showHand(table.hider);
  for (const [i, name] of named.entries()) {
    await table.ask(from + i);
    await takeDraw(table.hider, name);
  }
}

/** Opens the cast sheet from the hand tab: Play on the card in front. */
export async function startCast(page: Page, named?: RegExp): Promise<void> {
  await showHand(page);
  await page.getByTestId("hand-panel").getByRole("button", {
    name: /^(play|cast)$/i,
  }).first().click();
  await expect(sheetOf(page)).toBeVisible();
  if (named !== undefined) {
    // The card in front may not be the one: choose it in the list.
    const card = sheetOf(page).locator("button[aria-pressed]").filter({
      hasText: named,
    }).first();
    await pick(card);
  }
}

/** Moves to the next step of the sheet. */
export async function next(page: Page): Promise<void> {
  const button = nextOf(page);
  await expect(button).toBeEnabled();
  await button.click();
}

/** Holds the cast button of the review step and waits for the sheet to go. */
export async function castNow(page: Page): Promise<void> {
  await hold(
    page,
    sheetOf(page).getByRole("button", { name: /cast curse/i }),
  );
  await expect(castSheet(page)).toHaveCount(0);
}

/** Pays a discard cost with the first `count` cards, and moves on. */
export const payByDiscard = (page: Page, count: number) => choose(page, count);

/** Adds a photo from the library to the evidence that is on screen in `scope`. */
export async function addPhoto(page: Page, scope: Locator): Promise<void> {
  const before = await scope.locator("[data-upload]").count();
  const chooser = page.waitForEvent("filechooser");
  await scope.getByRole("button", { name: /choose from library/i }).click();
  await (await chooser).setFiles({
    name: "evidence.jpg",
    mimeType: "image/jpeg",
    buffer: await carPhoto(page),
  });
  // The photo has gone up once it says so.
  await expect(scope.locator("[data-upload]")).toHaveCount(before + 1);
  await expect(scope.locator("[data-upload=submitted]")).toHaveCount(
    before + 1,
  );
}

/** The strip item of a curse. */
export const stripCurse = (page: Page) => page.locator("li[data-kind=curse]");

/** The curse page, opened from the strip. */
export async function openCurse(page: Page): Promise<Locator> {
  const detail = page.getByTestId("curse-detail");
  if (!await detail.isVisible()) {
    await stripCurse(page).getByRole("button").first().click();
  }
  await expect(detail).toBeVisible();
  return detail;
}

/** Whether the seekers' ask is refused now, and with what code. */
export async function askRefusal(table: Table): Promise<string | undefined> {
  const env = e2eEnv();
  const clock = new SimClockClient(env.apiUrl);
  try {
    await sendIntent(table.seekerApi, table.gameId, "AskQuestion", {
      catalogId: "radar.r9",
      askFix: { ...MONACO, fixAt: fixAt(await clock.now()) },
      manualPin: false,
    });
    return undefined;
  } catch (error) {
    if (error instanceof ApiError) return JSON.stringify(error.body);
    throw error;
  }
}

/** Opens a page of the game's tabs by name. */
export { open };

/** The seekers' blocking sheet, and what is in it. */
export const curseSheet = (page: Page) => page.getByTestId("curse-sheet");
export const handling = (scope: Locator) => scope.getByTestId("curse-handling");

/** Enters the roll of a physical die in the cost step. */
export async function enterRoll(page: Page, face: number): Promise<void> {
  const sheet = castSheet(page);
  await sheet.getByRole("button", { name: /enter a physical roll/i }).click();
  await sheet.getByRole("button", { name: new RegExp(`^${face}$`) }).click();
  await sheet.getByRole("button", { name: /use this result/i }).click();
}

/** Marks a curse cleared from the seekers' handling panel. */
export async function claimClear(scope: Locator): Promise<void> {
  const button = scope.getByRole("button", { name: /mark curse cleared/i });
  await expect(button).toBeEnabled();
  await button.click();
}

/**
 * Lets time pass on the sim clock in small steps: the server checks its
 * deadlines as the clock moves, and a socket needs real time to answer between
 * two moves. The pages are reloaded at the end.
 */
export async function passTime(
  clock: SimClockClient,
  step: string,
  count: number,
  pages: readonly Page[],
): Promise<void> {
  for (let i = 0; i < count; i++) {
    await clock.advance(step);
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  for (const page of pages) {
    await page.reload();
    await expect(page.getByRole("navigation")).toBeVisible({ timeout: 20_000 });
  }
}
