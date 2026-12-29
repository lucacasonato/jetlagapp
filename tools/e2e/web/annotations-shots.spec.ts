// Pictures of the seekers' map notes for the design review (SCR-08): the map
// with every kind of note and the tools open, a station's marks, and the
// notes in the Game tab, at a phone and a desktop width, light and dark. Off
// unless `E2E_SHOTS_DIR` is set:
//
//   E2E_SHOTS_DIR=/tmp/annotations-shots pnpm e2e:web -- --project=chromium annotations-shots.spec.ts
import { mkdirSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { closeContexts } from "../src/game-setup.ts";
import {
  annotationsOf,
  map,
  openTools,
  seekers,
  showGame,
  showMap,
  tapAt,
  tool,
} from "./annotations-steps.ts";

const dir = process.env["E2E_SHOTS_DIR"];

test.afterEach(closeContexts);

async function shoot(page: Page, state: string): Promise<void> {
  for (const width of [390, 1280]) {
    for (const scheme of ["light", "dark"] as const) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 800 });
      await page.emulateMedia({ colorScheme: scheme });
      await page.waitForTimeout(300);
      await expect(page.locator("[data-map-state]")).toHaveAttribute(
        "data-settled",
        "true",
        { timeout: 15_000 },
      ).catch(() => undefined);
      await page.screenshot({
        path: `${dir}/${state}-${width}-${scheme}.png`,
      });
    }
  }
}

const pin = {
  kind: "pin",
  point: { lat: 43.7396, lon: 7.4276 },
  note: "Meet at the fountain",
} as const;
const label = {
  kind: "label",
  point: { lat: 43.738, lon: 7.423 },
  text: "Casino side",
} as const;
const line = {
  kind: "line",
  points: [
    { lat: 43.737, lon: 7.42 },
    { lat: 43.7376, lon: 7.4222 },
    { lat: 43.7384, lon: 7.4236 },
    { lat: 43.739, lon: 7.426 },
  ],
  note: null,
} as const;
const focus = {
  kind: "area",
  purpose: "focus",
  ring: [
    { lat: 43.7352, lon: 7.4175 },
    { lat: 43.7352, lon: 7.4235 },
    { lat: 43.7322, lon: 7.4235 },
    { lat: 43.7322, lon: 7.4175 },
  ],
  note: "Check the harbour next",
} as const;
const ruledOut = {
  kind: "area",
  purpose: "eliminate",
  ring: [
    { lat: 43.76, lon: 7.4285 },
    { lat: 43.76, lon: 7.45 },
    { lat: 43.72, lon: 7.45 },
    { lat: 43.72, lon: 7.4285 },
  ],
  note: "Hider cannot be out east",
} as const;

test.describe("pictures", () => {
  test.skip(dir === undefined, "set E2E_SHOTS_DIR to take pictures");
  test.setTimeout(300_000);

  test("the seeker's notes on the map and in the Game tab", async ({ browser }) => {
    mkdirSync(dir!, { recursive: true });
    const { game, seeker } = await seekers(browser);
    const mine = await annotationsOf(seeker, game.seeker.email, game.gameId);
    for (const shape of [ruledOut, focus, line, pin, label]) {
      await mine.session.call("POST", mine.path, { shape });
    }
    await showMap(seeker, true);
    await expect(map(seeker)).toHaveAttribute("data-annotations", "5", {
      timeout: 20_000,
    });

    // A station, marked from the tools: the cross at the middle of the map
    // picks the one nearest it.
    await openTools(seeker);
    await tool(seeker, "Mark").click();
    await seeker.locator("canvas.maplibregl-canvas").focus();
    await seeker.keyboard.press("Enter");
    const sheet = seeker.getByRole("dialog", { name: "Station mark" });
    await sheet.getByRole("radio", { name: "Cleared" }).check();
    await sheet.getByRole("button", { name: "Save" }).click();
    await expect(map(seeker)).toHaveAttribute("data-annotations", "6", {
      timeout: 20_000,
    });
    await seeker.getByRole("button", { name: "Done" }).click();
    await expect(map(seeker)).toHaveAttribute("data-shaded", /.+/);
    await shoot(seeker, "tools");

    // A station's details with its marks: a tap on a station finds it.
    await seeker.setViewportSize({ width: 1280, height: 800 });
    const marks = seeker.getByTestId("station-marks");
    for (let i = 0; i < 80 && !(await marks.isVisible()); i++) {
      await tapAt(
        seeker,
        0.15 + (i % 10) * 0.07,
        0.25 + Math.floor(i / 10) * 0.08,
      );
      await seeker.waitForTimeout(150);
    }
    if (await marks.isVisible()) await shoot(seeker, "station");

    await showGame(seeker);
    await seeker.getByRole("button", { name: /notes on the map/i }).click();
    await shoot(seeker, "notes");
  });
});
