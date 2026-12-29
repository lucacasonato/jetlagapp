// The feed lists the same items in the same order on every device (SCR-09,
// 03 §6): the server's commit order. A device's own clock, a wrong one or one
// that is minutes off, decides nothing. Two browsers play one game with their
// clocks set apart, and both feeds are read item by item.
import { expect, type Locator, type Page, test } from "@playwright/test";
import { askAndAnswer, sessionOf } from "../src/accounts.ts";
import { SimClockClient } from "../src/clock.ts";
import { e2eEnv } from "../src/env.ts";
import {
  closeContexts,
  declareFirstStation,
  holdConfirm,
  moveClock,
  openGame,
  playUntilSeeking,
  SEEKERS,
} from "../src/game-setup.ts";
import { takeDraw } from "./hand-steps.ts";

test.afterEach(closeContexts);

const MINUTE = 60_000;
const WAIT = { timeout: 20_000 };

const tab = (page: Page, name: RegExp): Locator =>
  page.getByRole("navigation").getByRole("button", { name });

async function openFeed(page: Page): Promise<void> {
  await page.getByRole("navigation").getByRole("button", { name: /feed/i })
    .click();
  await expect(page.getByTestId("feed-tab")).toBeVisible();
}

/** The page's clock runs `offset` ms from the real one, from now on. */
async function skew(page: Page, offset: number): Promise<void> {
  await page.clock.install({ time: Date.now() });
  await page.clock.setSystemTime(Date.now() + offset);
}

const field = (page: Page): Locator =>
  page.getByRole("textbox", { name: /^message/i });

async function say(page: Page, text: string): Promise<void> {
  await field(page).fill(text);
  await page.getByRole("button", { name: "Send message" }).click();
}

async function channel(page: Page, name: RegExp): Promise<void> {
  await page.locator("label").filter({
    has: page.getByRole("radio", { name }),
  }).click();
}

const bubble = (page: Page, text: string): Locator =>
  page.getByRole("article").filter({ hasText: text });

/**
 * What the feed lists, top to bottom: each message by its words, every other
 * item (system lines, cards) by its kind. Who a message is from reads
 * differently on each side ("You"), so the words stand for it.
 */
async function listing(page: Page): Promise<string[]> {
  // The list draws only what is near the viewport: walk it top to bottom.
  return await page.getByRole("feed").evaluate(async (list) => {
    const found = new Map<string, { top: number; label: string }>();
    const frame = () => new Promise((done) => requestAnimationFrame(done));
    const step = Math.max(100, list.clientHeight / 2);
    for (let at = 0;; at += step) {
      list.scrollTop = at;
      await frame();
      await frame();
      for (const node of list.querySelectorAll<HTMLElement>(":scope > .slot")) {
        const item = node.querySelector<HTMLElement>(
          ".item:not([data-type=unread])",
        );
        const id = item?.dataset["id"];
        // The "new messages" line is this device's own mark, not an item.
        if (item === null || id === undefined) continue;
        const kind = item.dataset["type"] ?? "";
        const label = kind !== "message"
          ? `[${kind}]`
          : /\b[mr]\d+-\w+/.exec(item.textContent ?? "")?.[0] ?? "[message]";
        found.set(id, { top: node.offsetTop, label });
      }
      if (at + list.clientHeight >= list.scrollHeight) break;
    }
    list.scrollTop = list.scrollHeight;
    return [...found.values()].sort((a, b) => a.top - b.top).map((i) =>
      i.label
    );
  });
}

test("every device lists the same items in the same order, whatever its clock says", async ({ browser }) => {
  const env = e2eEnv();
  const clock = new SimClockClient(env.apiUrl);
  const { game, hider, seeker } = await playUntilSeeking(browser, {
    position: SEEKERS,
  });
  await openFeed(hider);
  await openFeed(seeker);
  // One device runs five minutes ahead, the other five behind.
  await skew(hider, 5 * MINUTE);
  await skew(seeker, -5 * MINUTE);

  const both = async (text: string) => {
    await expect(bubble(hider, text)).toBeVisible();
    await expect(bubble(seeker, text)).toBeVisible();
  };

  // Turns that cross each other, one second of the game apart.
  await say(hider, "m1-hider first");
  await both("m1-hider");
  await clock.advance("PT1S");
  await say(seeker, "m2-seeker answers");
  await both("m2-seeker");
  await clock.advance("PT1S");
  await say(hider, "m3-hider again");
  await both("m3-hider");

  // A reaction on the oldest message moves nothing.
  const first = bubble(seeker, "m1-hider");
  await first.hover();
  await first.getByRole("button", { name: "Add reaction" }).first().click();
  await seeker.getByRole("toolbar", { name: "Quick reactions" })
    .getByRole("button", { name: /react with .?🔥/iu }).click();
  await expect(bubble(hider, "m1-hider").getByText("🔥")).toBeVisible();

  // A question and its answer: the card and the lines of the game.
  const seekerApi = await sessionOf(
    seeker.context(),
    env,
    game.seeker.email,
  );
  const hiderApi = await sessionOf(hider.context(), env, game.hider.email);
  await askAndAnswer(seekerApi, hiderApi, game.gameId, clock, "radar.r9");
  await takeDraw(hider);

  await say(seeker, "m4-seeker after the question");
  await both("m4-seeker");
  await clock.advance("PT1S");

  // A message written offline goes out last, though it was written first:
  // the server committed the other one before it. It waits at the bottom
  // until then and moves into place.
  await seeker.context().setOffline(true);
  await expect(seeker.getByTestId("feed-tab")).toHaveAttribute(
    "data-offline",
    "true",
  );
  await say(seeker, "m5-seeker offline");
  await expect(bubble(seeker, "m5-seeker")).toBeVisible();
  await say(hider, "m6-hider meanwhile");
  await expect(bubble(hider, "m6-hider")).toBeVisible();
  await seeker.context().setOffline(false);
  await both("m5-seeker");
  await both("m6-hider");
  await expect(
    seeker.locator("[data-delivery=queued], [data-delivery=sending]"),
  ).toHaveCount(0);

  // Both sides write at once, five each, without waiting for each other.
  const burst = async (page: Page, who: string) => {
    for (let i = 1; i <= 5; i++) await say(page, `m7-${who}${i}`);
  };
  await Promise.all([burst(hider, "h"), burst(seeker, "s")]);
  for (let i = 1; i <= 5; i++) {
    await both(`m7-h${i}`);
    await both(`m7-s${i}`);
  }
  await expect(
    seeker.locator("[data-delivery=queued], [data-delivery=sending]"),
  ).toHaveCount(0);
  await expect(
    hider.locator("[data-delivery=queued], [data-delivery=sending]"),
  ).toHaveCount(0);

  // Seekers only: the hider never gets it, in any channel.
  await channel(seeker, /seekers/i);
  await say(seeker, "m8-seekers only");
  await expect(bubble(seeker, "m8-seekers")).toBeVisible();
  await channel(seeker, /everyone/i);

  const seen = await listing(hider);
  await expect.poll(() => listing(seeker)).toEqual(seen);
  // The messages are in the order the server took them: the one the seeker
  // wrote offline came in after the hider's, though it was written first.
  const words = seen.filter((item) => item.startsWith("m"));
  expect(words.slice(0, 6)).toEqual([
    "m1-hider",
    "m2-seeker",
    "m3-hider",
    "m4-seeker",
    "m6-hider",
    "m5-seeker",
  ]);
  expect(words).toHaveLength(16);
  // The question's items are between the third message and the fourth.
  expect(seen.indexOf("m3-hider")).toBeLessThan(seen.indexOf("m4-seeker") - 1);
  expect(seen).not.toContain("m8-seekers");
  await expect(bubble(hider, "m8-seekers")).toHaveCount(0);
  await expect(
    hider.getByTestId("feed-channels").getByRole("radio", { name: /seekers/i }),
  ).toHaveCount(0);

  // Reloaded, and on a device that has never seen the game: the same list.
  await hider.reload();
  await seeker.reload();
  await openFeed(hider);
  await openFeed(seeker);
  const fresh = await openGame(browser, game.seeker.email, game.gameId, {
    position: SEEKERS,
  });
  await skew(fresh, 3 * MINUTE);
  await openFeed(fresh);
  for (const page of [hider, seeker, fresh]) {
    await expect.poll(() => listing(page)).toEqual(seen);
  }
});

test("after the sides swap in a new run, both sides still list the whole game's Everyone feed", async ({ browser }) => {
  test.setTimeout(180_000);
  const env = e2eEnv();
  const clock = new SimClockClient(env.apiUrl);
  const { game, hider, seeker } = await playUntilSeeking(browser, {
    position: SEEKERS,
  });
  await openFeed(hider);
  await openFeed(seeker);
  const both = async (text: string) => {
    await expect(bubble(hider, text)).toBeVisible();
    await expect(bubble(seeker, text)).toBeVisible();
  };
  await say(hider, "r1-a hider of run one");
  await both("r1-a");
  await say(seeker, "r1-b seeker of run one");
  await both("r1-b");

  // The hider's claim stands after two minutes: run one is over.
  await moveClock(clock, "PT12M", [hider, seeker]);
  await tab(hider, /^game$/i).click();
  await holdConfirm(hider.getByTestId("claim-found"));
  await clock.advance("PT2M");
  for (const page of [hider, seeker]) {
    await expect(page.getByTestId("run-summary")).toBeVisible(WAIT);
  }
  await hider.getByTestId("run-continue").getByRole("button").click();
  await seeker.getByTestId("run-continue").getByRole("button").click();
  await tab(seeker, /next run/i).click();
  await expect(seeker.getByTestId("start-now")).toBeVisible(WAIT);
  // Run two: the old seeker hides.
  await holdConfirm(seeker.getByTestId("start-now"));
  await expect(seeker.getByTestId("hiding-panel")).toBeVisible(WAIT);
  await declareFirstStation(seeker);
  await moveClock(clock, "PT30M", [hider, seeker]);
  await expect(seeker.getByTestId("seeking-panel")).toBeVisible(WAIT);

  await openFeed(hider);
  await openFeed(seeker);
  await say(hider, "r2-a seeker of run two");
  await both("r2-a");
  await say(seeker, "r2-b hider of run two");
  await both("r2-b");

  const fresh = [
    await openGame(browser, game.hider.email, game.gameId),
    await openGame(browser, game.seeker.email, game.gameId),
  ];
  for (const page of fresh) await openFeed(page);
  const reference = await listing(hider);
  expect(reference.filter((item) => item.startsWith("r"))).toEqual([
    "r1-a",
    "r1-b",
    "r2-a",
    "r2-b",
  ]);
  for (const page of [seeker, ...fresh]) {
    await expect.poll(() => listing(page)).toEqual(reference);
  }
});
