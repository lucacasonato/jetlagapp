// What two seekers do with the map's notes, as a person does it on the page
// (SCR-08, 02 §4.6): the roles, test ids and data attributes find things; the
// draft copy never does, except for the few buttons that have no other handle.
import { expect, type Page } from "@playwright/test";
import { sessionOf } from "../src/accounts.ts";
import { e2eEnv } from "../src/env.ts";
import { openGame, playUntilSeeking, SEEKERS } from "../src/game-setup.ts";

const env = e2eEnv();

/** A note no other text of the game has, to look for where it must not be. */
export const NOTE = "needle-by-the-fountain";

/** Four players: the hider and a mate, and two seekers (`seeker` and `other`). */
export async function seekers(
  browser: Parameters<typeof playUntilSeeking>[0],
) {
  const table = await playUntilSeeking(browser, {
    position: SEEKERS,
    players: 4,
  });
  const mate = table.game.seekerMates[0]!;
  const other = await openGame(browser, mate.email, table.game.gameId, {
    position: SEEKERS,
  });
  return { ...table, other, mate };
}

/**
 * The Map tab. `draw` starts the GL map, which only a page that draws on it
 * needs (where WebGL runs on the CPU it waits to be asked for, and every map
 * drawn takes the others' share): the data a page is given is on the tab
 * either way.
 */
export async function showMap(page: Page, draw = false): Promise<void> {
  await page.getByRole("navigation").getByRole("button", { name: /^map$/i })
    .click();
  await expect(page.getByTestId("game-map")).toBeVisible();
  await expect(page.getByTestId("game-map")).toHaveAttribute(
    "data-state",
    "ready",
    { timeout: 30_000 },
  );
  if (!draw) return;
  const ask = page.getByTestId("map-on-demand");
  if (await ask.isVisible()) {
    await ask.getByRole("button", { name: /show map/i }).click();
  }
  await expect(page.locator("canvas.maplibregl-canvas")).toBeVisible();
}

export async function showGame(page: Page): Promise<void> {
  await page.getByRole("navigation").getByRole("button", { name: /^game$/i })
    .click();
  await expect(page.getByTestId("game-tab")).toBeVisible();
}

export const map = (page: Page) => page.getByTestId("game-map");

export const tools = (page: Page) =>
  page.getByRole("group", { name: "Drawing tools" });
export const tool = (page: Page, name: string) =>
  tools(page).getByRole("button", { name, exact: true });

/** Opens the drawing tools from the map's own button. */
export async function openTools(page: Page): Promise<void> {
  const open = map(page).getByRole("button", { name: /^draw on the map$/i });
  if (await open.getAttribute("aria-pressed") !== "true") await open.click();
  await expect(tools(page)).toBeVisible();
}

/** A tap on the canvas, at shares of its width and height. */
export async function tapAt(page: Page, x: number, y: number): Promise<void> {
  const box = await page.locator("canvas.maplibregl-canvas").boundingBox();
  if (box === null) throw new Error("the map has no canvas");
  await page.mouse.click(box.x + box.width * x, box.y + box.height * y);
}

/** Draws a ruled-out area over most of the map, with a note. */
export async function drawEliminateArea(page: Page): Promise<void> {
  await openTools(page);
  await tool(page, "Area").click();
  await tapAt(page, 0.2, 0.32);
  await tapAt(page, 0.85, 0.32);
  await tapAt(page, 0.85, 0.85);
  await tapAt(page, 0.2, 0.85);
  // The first corner closes it.
  await tapAt(page, 0.2, 0.32);
  const sheet = page.getByRole("dialog", { name: "Area" });
  await expect(sheet).toBeVisible();
  await sheet.getByRole("radio", { name: /Rule out/ }).check();
  await sheet.getByRole("textbox", { name: "Note" }).fill(NOTE);
  await sheet.getByRole("button", { name: "Save" }).click();
}

/** A seeker's calls to the annotations of the run being played. */
export async function annotationsOf(
  page: Page,
  email: string,
  gameId: string,
) {
  const session = await sessionOf(page.context(), env, email);
  const view = await session.call<{ run: { runId: string } }>(
    "GET",
    `/v1/games/${gameId}/view`,
  );
  return {
    session,
    path: `/v1/games/${gameId}/runs/${view.run.runId}/annotations`,
  };
}

/** A ruled-out area over the whole game area, as a seeker's device would send it. */
export const WIDE_AREA = {
  kind: "area",
  purpose: "eliminate",
  ring: [
    { lat: 43.7, lon: 7.38 },
    { lat: 43.7, lon: 7.48 },
    { lat: 43.78, lon: 7.48 },
    { lat: 43.78, lon: 7.38 },
  ],
  note: NOTE,
} as const;

export const share = async (page: Page) =>
  Number(await map(page).getAttribute("data-shaded"));

export const remaining = async (page: Page) => {
  const [left, all] = (await map(page).getAttribute("data-remaining") ?? "0/0")
    .split("/").map(Number);
  return { left: left!, all: all! };
};
