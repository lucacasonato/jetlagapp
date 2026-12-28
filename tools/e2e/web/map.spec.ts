// The in-game map (SCR-08, 02 §3, 03 §2.9.1–2.9.2) against the local stack on
// the sim clock. Both sides open the Map tab of a game of the Monaco fixture:
// the map files come through the room's map access, the hider sees the
// hiding zone and the seekers' positions, the seekers see each other and the
// elimination, never the hider. Copy is draft, so the checks use test ids and
// data attributes, not wording.
//
// Headless Firefox has no WebGL2, so the drawn map is only checked on the
// other browsers; the data the map is given is checked on all three.
import { expect, type Page, test } from "@playwright/test";
import { sessionOf } from "../src/accounts.ts";
import { SimClockClient } from "../src/clock.ts";
import { e2eEnv } from "../src/env.ts";
import {
  answerWaitingQuestion,
  closeContexts,
  playUntilSeeking,
  SEEKERS,
  showTab,
  storedText,
} from "../src/game-setup.ts";

const env = e2eEnv();
const clock = new SimClockClient(env.apiUrl);

test.afterEach(closeContexts);

/** Where the hider's phone says it is: a sentinel the seekers must not get. */
const HIDER_PHONE = { lat: 43.7311357, lng: 7.4199753 };

async function upload(
  page: Page,
  email: string,
  gameId: string,
  at: { lat: number; lng: number },
): Promise<void> {
  const session = await sessionOf(page.context(), env, email);
  const { now } = await clock.now();
  await session.call("POST", `/v1/games/${gameId}/locations`, {
    batchSeq: 0,
    fixes: [{ at: now, lat: at.lat, lng: at.lng, acc: 8, src: "fg" }],
  });
}

/**
 * Draws the map. Where WebGL runs on the CPU (Chromium's SwiftShader in CI)
 * the map waits to be asked for.
 */
async function drawMap(page: Page): Promise<void> {
  const ask = page.getByTestId("map-on-demand");
  await expect(page.getByTestId("game-map")).toHaveAttribute(
    "data-state",
    "ready",
    { timeout: 30_000 },
  );
  if (await ask.isVisible()) {
    await ask.getByRole("button", { name: /show map/i }).click();
  }
}

test.describe("the map tab", () => {
  test("role layers, live positions, the zone and map rules", async ({ browser, browserName }) => {
    const { game, hider, seeker } = await playUntilSeeking(browser, {
      position: SEEKERS,
    });
    const hiderMap = hider.getByTestId("game-map");
    const seekerMap = seeker.getByTestId("game-map");

    // Both read the pinned map through the room's access links.
    await expect(hiderMap).toHaveAttribute("data-state", "ready", {
      timeout: 30_000,
    });
    await expect(seekerMap).toHaveAttribute("data-state", "ready", {
      timeout: 30_000,
    });
    if (browserName !== "firefox") {
      await drawMap(hider);
      await drawMap(seeker);
      await expect(hiderMap.locator("[data-map-state]")).toHaveAttribute(
        "data-map-state",
        "ready",
      );
      await expect(seekerMap.locator("[data-map-state]")).toHaveAttribute(
        "data-map-state",
        "ready",
      );
    }

    // The hider's own zone; the seekers have none.
    await expect(hiderMap).toHaveAttribute("data-zones", "own");
    await expect(seekerMap).toHaveAttribute("data-zones", "");

    // Positions: the seeker's reaches the hider (the tracker); the hider's
    // never reaches the seeker.
    await upload(seeker, game.seeker.email, game.gameId, {
      lat: SEEKERS.latitude,
      lng: SEEKERS.longitude,
    });
    await upload(hider, game.hider.email, game.gameId, HIDER_PHONE);
    await expect(hiderMap).toHaveAttribute(
      "data-players",
      /seekers:seeker/,
    );
    await expect(seekerMap).toHaveAttribute("data-players", /self:seeker/);
    await expect(seekerMap).not.toHaveAttribute("data-players", /hider/);

    // Nothing of the hider on the seeker's device.
    const kept = await storedText(seeker);
    expect(kept).not.toContain(String(HIDER_PHONE.lat));
    expect(kept).not.toContain(String(HIDER_PHONE.lng));
  });

  test("the hider's own position, and the map rules", async ({ browser }) => {
    const { hider } = await playUntilSeeking(browser);
    const hiderMap = hider.getByTestId("game-map");
    await drawMap(hider);

    // The hider follows their own position, away from the zone: the map
    // follows it and the panel says how far out they are.
    await hider.context().grantPermissions(["geolocation"]);
    await hider.context().setGeolocation(SEEKERS);
    await hiderMap.getByRole("button", { name: /follow my location/i })
      .click();
    await expect(hiderMap).toHaveAttribute("data-players", /self:hider/);
    await expect(hider.getByTestId("outside-zone")).toBeVisible();
    await expect(hiderMap).toHaveAttribute("data-state", "ready");

    // The map's info button opens the map rules, and the map goes with the
    // Map tab.
    await hiderMap.getByTestId("map-rules").getByRole("button").click();
    await expect(hider).toHaveURL(/\/games\/[^/]+\/map-rules/);
    await expect(hider.getByTestId("game-map")).toHaveCount(0);
  });

  test("the seekers' elimination follows the answers", async ({ browser }) => {
    const { game, hider, seeker } = await playUntilSeeking(browser, {
      position: SEEKERS,
    });
    const seekerMap = seeker.getByTestId("game-map");

    // A radar question, answered: stations are ruled out and its circle drawn.
    // Before it, no station is (the engine's own tests cover the mask).
    await seeker.getByRole("navigation").getByRole("button", {
      name: /questions/i,
    }).click();
    // The map is only there on the Map tab.
    await expect(seeker.getByTestId("game-map")).toHaveCount(0);
    const catalog = seeker.getByTestId("question-catalog");
    await catalog.getByRole("button", { name: /radar/i }).first().click();
    await catalog.locator("li[data-category=radar]").first().getByRole(
      "button",
      { name: /^ask$/i },
    ).click();
    const sheet = seeker.getByTestId("ask-sheet");
    await expect(sheet).toHaveAttribute("data-state", "valid");
    await sheet.getByRole("button", { name: /^ask$/i }).click();
    await expect(sheet).toBeHidden();
    await answerWaitingQuestion(hider, game);
    await showTab(seeker, /history/i);
    await expect(
      seeker.getByTestId("question-history").locator("li[data-state=answered]"),
    ).toHaveCount(1);
    await seeker.getByRole("navigation").getByRole("button", { name: /map/i })
      .click();
    await expect(seekerMap).toHaveAttribute("data-questions", "1");
    await expect(async () => {
      const [left, all] = (await seekerMap.getAttribute("data-remaining") ??
        "0/0").split("/").map(Number);
      expect(all).toBeGreaterThan(0);
      expect(left).toBeLessThan(all!);
    }).toPass();
  });
});
