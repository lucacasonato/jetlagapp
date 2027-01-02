// The guided unlock (SCR-02; 03 §3.3) against the local stack and a bank of
// made-up words (`src/unlock-bank.ts`): the lock state of room creation, the
// question, a wrong and a right word, the cooldown, the swaps, the expansion,
// and the two onboarding questions.
//
// The server picks the question, so the specs read the page off the screen and
// look the word up in the bank. Copy is draft: buttons and fields are found by
// the text of the catalog, not by words written here.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { sessionOf, signInWithMaps } from "../src/accounts.ts";
import { SimClockClient } from "../src/clock.ts";
import { e2eEnv } from "../src/env.ts";
import { newEmail, signIn } from "../src/game-setup.ts";
import { forgetAttempts, rightWord, seedBank } from "../src/unlock.ts";
import { WRONG_WORD } from "../src/unlock-bank.ts";
import { scrollersIn } from "./scrollers.ts";

const env = e2eEnv();
const clock = new SimClockClient(env.apiUrl);

const messageDir = fileURLToPath(
  new URL("../../../messages/en/", import.meta.url),
);
const catalog: Record<string, string> = {};
for (const file of ["unlock", "rooms", "onboarding", "common"]) {
  Object.assign(
    catalog,
    JSON.parse(readFileSync(`${messageDir}${file}.json`, "utf8")),
  );
}

function t(key: string): string {
  const text = catalog[key];
  if (text === undefined) throw new Error(`no message ${key}`);
  return text;
}

const exact = (key: string) =>
  new RegExp(`^${t(key).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);

const button = (page: Page, key: string) =>
  page.getByRole("button", { name: exact(key) });

test.beforeAll(async () => {
  await seedBank();
});
test.beforeEach(() => {
  forgetAttempts();
});

/** The lockout title. */
const lockedOut = (page: Page) =>
  page.getByTestId("unlock-challenge").getByRole("heading", {
    name: t("unlock.challenge.lockedOutTitle"),
  });

/** Types a word and sends it. */
async function answer(page: Page, word: string): Promise<void> {
  await page.getByLabel(t("unlock.answer.label")).fill(word);
  await button(page, "unlock.answer.submit").click();
}

/** The api's view of the signed-in account. */
async function entitlements(page: Page, email: string): Promise<string[]> {
  const session = await sessionOf(page.context(), env, email);
  const { items } = await session.call<{ items: { product: string }[] }>(
    "GET",
    "/v1/me/entitlements",
  );
  return items.map((item) => item.product).sort();
}

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("room creation sends a locked host to the unlock and back", async ({ page, context }) => {
    const host = await signInWithMaps(context, env, { products: [] });
    await page.goto(`${env.webUrl}/rooms/new`);
    await expect(page.getByTestId("room-create-locked")).toBeVisible();
    await button(page, "rooms.create.locked.action").click();

    await expect(page).toHaveURL(`${env.webUrl}/unlock?next=%2Frooms%2Fnew`);
    await expect(page.getByTestId("unlock-challenge")).toBeVisible();

    // A wrong word: the server swaps the question and the screen says so.
    await answer(page, WRONG_WORD);
    await expect(page.getByText(t("unlock.answer.wrong"))).toBeVisible();

    await answer(page, await rightWord(page));
    await expect(page.getByTestId("unlock-success")).toBeVisible();
    expect(await entitlements(page, host.account.email)).toEqual(["base"]);

    // The expansion is offered, and the way back is the room.
    await expect(button(page, "unlock.success.expansion.yes")).toBeVisible();
    await button(page, "unlock.success.continue").click();
    await expect(page).toHaveURL(`${env.webUrl}/rooms/new`);
    await expect(page.getByTestId("room-create")).toBeVisible();
    await expect(page.getByTestId("room-create-locked")).toHaveCount(0);
  });

  test("the flow is full screen, with no tab bar to leave by", async ({ page, context }) => {
    await signInWithMaps(context, env, { products: [] });
    await page.goto(`${env.webUrl}/unlock`);
    await expect(page.getByTestId("unlock-challenge")).toBeVisible();
    await expect(page.getByRole("navigation")).toHaveCount(0);
  });

  test("a wrong word stays in the field, selected, and the screen says the question is new", async ({ page, context }) => {
    await signInWithMaps(context, env, { products: [] });
    await page.goto(`${env.webUrl}/unlock`);
    await answer(page, WRONG_WORD);
    await expect(page.getByText(t("unlock.answer.wrong"))).toBeVisible();
    const field = page.getByLabel(t("unlock.answer.label"));
    await expect(field).toHaveValue(WRONG_WORD);
    await expect(field).toBeFocused();
  });

  test("the primary action stays at the bottom of the screen", async ({ page, context }) => {
    await signInWithMaps(context, env, { products: [] });
    await page.goto(`${env.webUrl}/unlock`);
    await expect(page.getByTestId("unlock-challenge")).toBeVisible();
    const check = button(page, "unlock.answer.submit");
    const box = await check.boundingBox();
    const view = page.viewportSize()!;
    // Above the tab bar, in the lower part of the screen.
    expect(box!.y).toBeGreaterThan(view.height * 0.6);
  });

  test("one thing scrolls, and the buttons are outside it", async ({ page, context }) => {
    // Short enough that the question is taller than the room above the buttons.
    await page.setViewportSize({ width: 390, height: 480 });
    await signInWithMaps(context, env, { products: [] });
    await page.goto(`${env.webUrl}/unlock`);
    await expect(page.getByTestId("unlock-prompt")).toBeVisible();

    // The screen's body is the only scroll container with something to scroll:
    // not the page, not the panel, not a box around the content.
    const found = await scrollersIn(page.locator("html"));
    expect(found.map((s) => s.name)).toEqual(["div[stack-body]"]);
    expect(found[0]!.scrollHeight).toBeGreaterThan(found[0]!.clientHeight);

    // The buttons are under it, never in it.
    const body = page.locator("[data-stack-body]");
    const check = button(page, "unlock.answer.submit");
    expect(
      await body.evaluate(
        (el, b) => el.contains(b),
        await check.elementHandle(),
      ),
    )
      .toBe(false);
    const bodyBox = (await body.boundingBox())!;
    const before = (await check.boundingBox())!;
    expect(before.y).toBeGreaterThanOrEqual(bodyBox.y + bodyBox.height - 1);
    expect(before.y + before.height).toBeLessThanOrEqual(480);

    // Scrolling the content leaves them where they are, and the page stays put.
    await body.evaluate((el) => (el.scrollTop = el.scrollHeight));
    const after = (await check.boundingBox())!;
    expect(after.y).toBeCloseTo(before.y, 0);
    expect(await page.evaluate(() => document.scrollingElement!.scrollTop))
      .toBe(0);
    // The field is reachable above the buttons.
    const field =
      (await page.getByLabel(t("unlock.answer.label")).boundingBox())!;
    expect(field.y + field.height).toBeLessThanOrEqual(after.y);
  });

  test("with the keyboard open the field and the buttons sit above it", async ({ page, context }) => {
    // What the shells report: the web view keeps its size, the page pads.
    await page.addInitScript(() =>
      document.documentElement.style.setProperty("--wp-keyboard-inset", "0px")
    );
    await signInWithMaps(context, env, { products: [] });
    await page.goto(`${env.webUrl}/unlock`);
    await expect(page.getByTestId("unlock-prompt")).toBeVisible();
    const field = page.getByLabel(t("unlock.answer.label"));
    await field.focus();
    await page.evaluate(() => {
      document.documentElement.style.setProperty(
        "--wp-keyboard-inset",
        "336px",
      );
      globalThis.dispatchEvent(
        new CustomEvent("keyboardinset", {
          detail: { bottom: 336, duration: 0 },
        }),
      );
    });
    await field.evaluate((el) => el.scrollIntoView({ block: "nearest" }));

    const found = await scrollersIn(page.locator("html"));
    expect(found.map((s) => s.name)).toEqual(["div[stack-body]"]);
    const view = page.viewportSize()!;
    const check = (await button(page, "unlock.answer.submit").boundingBox())!;
    expect(check.y + check.height).toBeLessThanOrEqual(view.height - 336 + 1);
    // Not under the buttons.
    const box = (await field.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(check.y);
    expect(await page.evaluate(() => document.scrollingElement!.scrollTop))
      .toBe(0);
  });

  test("a different question costs a swap, and the swaps run out", async ({ page, context }) => {
    await signInWithMaps(context, env, { products: [] });
    await page.goto(`${env.webUrl}/unlock`);
    // The label carries the swaps left, so it is found by its first words.
    const swap = page.getByRole("button", {
      name: /^(Get a different question|No swaps)/,
    });
    const prompt = page.getByTestId("unlock-prompt");
    const position = async () =>
      `${await prompt.getAttribute("data-component")}:${await prompt
        .getAttribute("data-page")}`;
    await expect(swap).toBeEnabled();
    // Three swaps a day, each one a question the person has not had.
    for (let used = 0; used < 3; used++) {
      const before = await position();
      await swap.click();
      await expect.poll(position).not.toBe(before);
    }
    await expect(swap).toBeDisabled();
  });

  test("three wrong words start a cooldown, and it ends with the server's clock", async ({ page, context }) => {
    await signInWithMaps(context, env, { products: [] });
    await page.goto(`${env.webUrl}/unlock`);
    for (let tries = 0; tries < 3; tries++) {
      await expect(page.getByTestId("unlock-prompt")).toBeVisible();
      await answer(page, WRONG_WORD);
      if (tries < 2) {
        await expect(page.getByText(t("unlock.answer.wrong"))).toBeVisible();
      }
    }
    await expect(lockedOut(page)).toBeVisible();
    await expect(button(page, "unlock.answer.submit")).toHaveCount(0);

    await expect(button(page, "unlock.challenge.leave")).toBeVisible();

    // Still blocked after a reload: the server says so.
    await page.reload();
    await expect(lockedOut(page)).toBeVisible();

    // Fifteen minutes later, on the server's clock, a new question comes.
    await clock.advance("PT16M");
    await page.reload();
    await expect(page.getByTestId("unlock-prompt")).toBeVisible();
    await expect(button(page, "unlock.answer.submit")).toBeVisible();
  });

  test("the expansion is a second challenge after the first", async ({ page, context }) => {
    const host = await signInWithMaps(context, env, { products: [] });
    await page.goto(`${env.webUrl}/unlock`);
    await answer(page, await rightWord(page));
    await expect(page.getByTestId("unlock-success")).toBeVisible();
    await button(page, "unlock.success.expansion.yes").click();

    await expect(page).toHaveURL(`${env.webUrl}/unlock/expansion`);
    await answer(page, await rightWord(page, "exp1"));
    await expect(page.getByTestId("unlock-success")).toBeVisible();
    // Nothing more to offer.
    await expect(button(page, "unlock.success.expansion.yes")).toHaveCount(0);
    expect(await entitlements(page, host.account.email)).toEqual([
      "base",
      "exp1",
    ]);
    await button(page, "unlock.success.continue").click();
    await expect(page).toHaveURL(`${env.webUrl}/`);
  });

  test("an unlocked account is told so", async ({ page, context }) => {
    await signInWithMaps(context, env);
    await page.goto(`${env.webUrl}/unlock`);
    await expect(page.getByTestId("unlock-already")).toBeVisible();
    await button(page, "unlock.success.continue").click();
    await expect(page).toHaveURL(`${env.webUrl}/`);
  });
});

/** Signs in without a name, as a new account is, and fills the name step. */
async function newAccountThroughName(page: Page): Promise<string> {
  const email = newEmail();
  await signIn(page, email, { name: null });
  await page.goto(`${env.webUrl}/`);
  await expect(page.getByTestId("sign-in-profile")).toBeVisible();
  await page.getByLabel(t("onboarding.profile.label")).fill("Mia");
  await button(page, "onboarding.profile.continue").click();
  return email;
}

test.describe("onboarding", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("an owner is asked after the name, unlocks, and lands on the games", async ({ page }) => {
    const email = await newAccountThroughName(page);
    await expect(page.getByTestId("unlock-own")).toBeVisible();
    await button(page, "unlock.own.yes").click();
    await expect(page).toHaveURL(`${env.webUrl}/unlock`);
    await answer(page, await rightWord(page));
    await expect(page.getByTestId("unlock-success")).toBeVisible();
    // "No" to the expansion: carry on.
    await button(page, "unlock.success.continue").click();
    await expect(page).toHaveURL(`${env.webUrl}/`);
    expect(await entitlements(page, email)).toEqual(["base"]);
  });

  test("someone without the game is told what stays locked", async ({ page }) => {
    const email = await newAccountThroughName(page);
    await button(page, "unlock.own.no").click();
    await expect(page.getByTestId("unlock-skipped")).toBeVisible();
    await button(page, "unlock.skipped.done").click();
    await expect(page).toHaveURL(`${env.webUrl}/`);
    expect(await entitlements(page, email)).toEqual([]);
  });

  test("the explanation leads back to the challenge", async ({ page }) => {
    await newAccountThroughName(page);
    await button(page, "unlock.own.no").click();
    await button(page, "unlock.skipped.unlock").click();
    await expect(page).toHaveURL(`${env.webUrl}/unlock`);
    await expect(page.getByTestId("unlock-prompt")).toBeVisible();
  });
});

test.describe("on a desktop", () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test("the question sits in a card beside the reason for asking", async ({ page, context }) => {
    await signInWithMaps(context, env, { products: [] });
    await page.goto(`${env.webUrl}/unlock`);
    const frame = page.getByTestId("unlock");
    await expect(frame).toHaveAttribute("data-layout", "wide");
    await expect(page.getByText(t("unlock.why.body"))).toBeVisible();
    // The actions follow the content in the card: no bar along the bottom.
    const check = await button(page, "unlock.answer.submit").boundingBox();
    const view = page.viewportSize()!;
    expect(check!.y + check!.height).toBeLessThan(view.height * 0.8);
    // The page and the card do not scroll as well: at most one scroller, and
    // on a window this short it is the screen's body.
    await page.setViewportSize({ width: 1280, height: 420 });
    const found = await scrollersIn(page.locator("html"));
    expect(found.map((s) => s.name)).toEqual(["div[stack-body]"]);
    await page.setViewportSize({ width: 1280, height: 900 });
    await answer(page, await rightWord(page));
    await expect(page.getByTestId("unlock-success")).toBeVisible();
  });
});
