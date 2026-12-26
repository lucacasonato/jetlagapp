import { expect, type Page, test } from "@playwright/test";
import type { GalleryGlobals } from "../src/globals.ts";
import { openStory } from "./stories.ts";

// Interaction tests for the card carousel and the draw flip (DS-14): the hand
// and the draw/keep picker on a phone, and the same cards on a wide screen.

const PHONE = [390, 844] as const;
const WIDE = [1000, 900] as const;
// Wide enough for the mouse buttons: under 26rem the carousel has none.
const ROOMY = [700, 900] as const;

async function open(
  page: Page,
  id: string,
  viewport: readonly [number, number] = PHONE,
  globals: Partial<GalleryGlobals> = {},
): Promise<void> {
  await openStory(
    page,
    { id, title: id, name: id },
    { name: id, globals: { look: "ios", ...globals }, viewport },
  );
}

const active = (page: Page) => page.locator(".slide[data-active]");
const slide = (page: Page, index: number) => page.locator(".slide").nth(index);
const readout = (page: Page, id: string) => page.getByTestId(id);

test.describe("hand carousel on a phone", () => {
  test("is one card at a time with a pager, and the arrow keys move between cards", async ({ page }) => {
    await open(page, "cards-handtray--phone-carousel");
    const group = page.getByRole("group", { name: "Cards in hand" });
    await expect(group).toHaveAttribute("aria-roledescription", "carousel");
    await expect(page.locator(".slide")).toHaveCount(5);
    await expect(slide(page, 1)).toHaveAttribute("aria-label", "Card 2 of 5");
    await expect(page.locator(".carousel[data-mode=carousel]")).toHaveCount(1);
    // With dots there is no count text: the current dot says where you are.
    await expect(page.locator(".pager .position")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Show card 1 of 5" }))
      .toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("button", { name: /^Show card \d of 5$/ }))
      .toHaveCount(5);

    // One card is the full width of a readable card, not a quarter of the row.
    const box = await slide(page, 0).locator(".face").boundingBox();
    expect(box!.width).toBeGreaterThan(240);
    expect(box!.height / box!.width).toBeGreaterThan(1.3);

    // The cards hold no buttons: what acts on the card in the middle is
    // under the pager, so nothing peeks in with a neighbour.
    await expect(page.locator(".slide button")).toHaveCount(0);
    await expect(
      page.locator(".footer").getByRole("button", { name: "Details" }),
    )
      .toBeVisible();

    await page.locator(".track").focus();
    await page.keyboard.press("ArrowRight");
    await expect(active(page)).toHaveAttribute("aria-label", "Card 2 of 5");
    await expect(page.getByRole("button", { name: "Show card 2 of 5" }))
      .toHaveAttribute("aria-current", "page");
    await page.keyboard.press("End");
    await expect(active(page)).toHaveAttribute("aria-label", "Card 5 of 5");
    await page.keyboard.press("Home");
    await expect(active(page)).toHaveAttribute("aria-label", "Card 1 of 5");
  });

  test("the dots go to a card", async ({ page }) => {
    await open(page, "cards-handtray--phone-carousel");
    await page.getByRole("button", { name: "Show card 4 of 5" }).click();
    await expect(active(page)).toHaveAttribute("aria-label", "Card 4 of 5");
    await expect(page.getByRole("button", { name: "Show card 4 of 5" }))
      .toHaveAttribute("aria-current", "page");
  });

  test("a tap on a card at the side brings it to the middle; the next tap acts on it", async ({ page }) => {
    await open(page, "cards-handtray--phone-overflow");
    await expect(readout(page, "played")).toHaveText(/8:0/);
    // A tap on the second card, at the side, only brings it to the middle.
    await slide(page, 1).locator(".face").dispatchEvent("click", { detail: 1 });
    await expect(active(page)).toHaveAttribute("aria-label", "Card 2 of 8");
    await expect(readout(page, "played")).toHaveText(/8:0/);
    // The action bar under the pager now acts on that card.
    await page.locator(".footer").getByRole("button", { name: "Discard" })
      .click();
    await expect(readout(page, "played")).toHaveText(/7:0/);
  });

  test("a hand of many cards shows the count only, no dots", async ({ page }) => {
    await open(page, "cards-handtray--phone-overflow");
    await expect(page.locator(".pager .position")).toHaveText("1 of 8");
    await expect(page.locator(".pager .dot")).toHaveCount(0);
  });

  test("wide, the cards are a wrapping row with no pager", async ({ page }) => {
    await open(page, "cards-handtray--hider", WIDE, { look: "web" });
    await expect(page.locator(".carousel[data-mode=row]").first())
      .toBeVisible();
    await expect(page.locator(".pager")).toHaveCount(0);
  });
});

test.describe("previous and next buttons for a mouse", () => {
  const previous = (page: Page) =>
    page.getByRole("button", { name: "Previous card" });
  const next = (page: Page) => page.getByRole("button", { name: "Next card" });
  const middle = (page: Page) => readout(page, "active").first();

  test("move one card at a time and hide at the ends", async ({ page }) => {
    await open(page, "cards-cardcarousel--mouse-buttons", ROOMY);
    await expect(middle(page)).toHaveText("2");
    await expect(previous(page)).toBeVisible();
    await expect(next(page)).toBeVisible();

    await next(page).click();
    await expect(middle(page)).toHaveText("3");
    await expect(active(page)).toHaveAttribute("aria-label", "Card 4 of 5");
    await previous(page).click();
    await previous(page).click();
    await expect(middle(page)).toHaveText("1");
    await expect(active(page)).toHaveAttribute("aria-label", "Card 2 of 5");

    // At the first card there is no previous button, and the next one stays.
    await previous(page).click();
    await expect(middle(page)).toHaveText("0");
    await expect(previous(page)).toHaveCount(0);
    await expect(next(page)).toBeVisible();

    // At the last card the other way round.
    for (let i = 0; i < 4; i++) await next(page).click();
    await expect(middle(page)).toHaveText("4");
    await expect(next(page)).toHaveCount(0);
    await expect(previous(page)).toBeVisible();
  });

  test("hiding a button moves nothing, and keeps keyboard focus on one that is left", async ({ page }) => {
    await open(page, "cards-cardcarousel--mouse-buttons", ROOMY);
    const nextBox = await next(page).boundingBox();
    const trackBox = await page.locator(".track").boundingBox();
    await next(page).focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await expect(middle(page)).toHaveText("4");
    await expect(next(page)).toHaveCount(0);
    // Focus went to the previous button, not to the page.
    await expect(previous(page)).toBeFocused();
    expect(await page.locator(".track").boundingBox()).toEqual(trackBox);
    await page.keyboard.press("Space");
    await expect(middle(page)).toHaveText("3");
    await expect(next(page)).toBeVisible();
    expect(await next(page).boundingBox()).toEqual(nextBox);
  });

  test("sit beside the card in the middle and do not cover it", async ({ page }) => {
    await open(page, "cards-cardcarousel--mouse-buttons", ROOMY);
    const card = (await active(page).locator(".face").boundingBox())!;
    const before = (await previous(page).boundingBox())!;
    const after = (await next(page).boundingBox())!;
    // Level with the middle of the card, one on each side of it.
    for (const box of [before, after]) {
      expect(Math.abs(box.y + box.height / 2 - (card.y + card.height / 2)))
        .toBeLessThan(2);
      expect(box.width).toBeLessThan(48);
    }
    expect(before.x + before.width).toBeLessThanOrEqual(card.x + 1);
    expect(after.x).toBeGreaterThanOrEqual(card.x + card.width - 1);
  });

  test("in right-to-left text previous is on the right and points right", async ({ page }) => {
    await open(page, "cards-cardcarousel--mouse-buttons", ROOMY, {
      locale: "ar",
    });
    const card = (await active(page).locator(".face").boundingBox())!;
    const before =
      (await page.locator(".arrow[data-dir=previous]").boundingBox())!;
    const after = (await page.locator(".arrow[data-dir=next]").boundingBox())!;
    expect(before.x).toBeGreaterThan(card.x + card.width - 1);
    expect(after.x + after.width).toBeLessThan(card.x + 1);
    // One chevron for both: the previous one is turned round, the RTL mirror and the turn cancel.
    const flip = (dir: string) =>
      page.locator(`.arrow[data-dir=${dir}] .icon`).evaluate((icon) => {
        const glyph = getComputedStyle(icon.querySelector(".glyph")!).transform;
        return `${getComputedStyle(icon).scale}|${glyph}`;
      });
    expect(await flip("previous")).toBe("-1 1|matrix(-1, 0, 0, 1, 0, 0)");
    expect(await flip("next")).toBe("none|matrix(-1, 0, 0, 1, 0, 0)");
  });

  test("a mouse that does not hover, or a coarse pointer, gets none", async ({ browser, browserName }) => {
    // Firefox cannot emulate a touch device (no isMobile), so the media query
    // stays hover and fine there and the page hangs on a mobile context.
    test.skip(
      browserName === "firefox",
      "Firefox cannot emulate a coarse pointer",
    );
    const context = await browser.newContext({
      hasTouch: true,
      isMobile: true,
      viewport: { width: ROOMY[0], height: ROOMY[1] },
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    await open(page, "cards-cardcarousel--mouse-buttons", ROOMY);
    expect(
      await page.evaluate(() =>
        matchMedia("(hover: hover) and (pointer: fine)").matches
      ),
    ).toBe(false);
    await expect(page.locator(".carousel[data-mode=carousel]")).toHaveCount(1);
    await expect(previous(page)).toHaveCount(0);
    await expect(next(page)).toHaveCount(0);
    await expect(page.locator(".arrows")).toBeHidden();
    // The dots still work.
    await page.getByRole("button", { name: "Show card 5 of 5" }).click();
    await expect(middle(page)).toHaveText("4");
    await context.close();
  });

  test("a wrapping row on a wide screen has none", async ({ page }) => {
    await open(page, "cards-handtray--hider", WIDE, { look: "web" });
    await expect(page.locator(".arrows")).toHaveCount(0);
  });
});

test.describe("draw and keep picker on a phone", () => {
  test("keeps the card in the middle; a card at the side has to be brought in first", async ({ page }) => {
    await open(page, "cards-drawkeeppicker--phone-carousel");
    await expect(page.locator(".counter[role=status]")).toHaveText(
      "0 of 1 kept",
    );
    const middle = slide(page, 0).getByRole("button", { name: /^Time Bonus/ });
    await middle.click();
    await expect(middle).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(".counter[role=status]")).toHaveText(
      "1 of 1 kept",
    );

    const next = slide(page, 1).getByRole("button", { name: /^Veto Question/ });
    await next.dispatchEvent("click", { detail: 1 });
    await expect(active(page)).toHaveAttribute("aria-label", "Card 2 of 3");
    // The tap only moved the row: the first card is still the one kept.
    await expect(middle).toHaveAttribute("aria-pressed", "true");
    await expect(next).toHaveAttribute("aria-pressed", "false");
    await next.click();
    await expect(next).toHaveAttribute("aria-pressed", "true");
    await expect(middle).toHaveAttribute("aria-pressed", "false");
    await page.getByRole("button", { name: "Keep card" }).click();
    await expect(readout(page, "kept")).toHaveText(/1:done/);
  });

  test("the keyboard works the same: arrows to a card, Enter keeps it", async ({ page }) => {
    await open(page, "cards-drawkeeppicker--phone-carousel");
    await slide(page, 0).getByRole("button", { name: /^Time Bonus/ }).focus();
    await page.keyboard.press("ArrowRight");
    const veto = slide(page, 1).getByRole("button", { name: /^Veto Question/ });
    await expect(veto).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(veto).toHaveAttribute("aria-pressed", "true");
  });
});

test.describe("draw flip", () => {
  test("the cards come face-down, then turn, and the draw is announced", async ({ browser }) => {
    const context = await browser.newContext({
      reducedMotion: "no-preference",
      viewport: { width: PHONE[0], height: PHONE[1] },
    });
    const page = await context.newPage();
    await open(page, "cards-drawkeeppicker--flip");
    // The turn is a 3D rotation of the card, on transform only.
    const turn = page.locator(".turn").first();
    await expect(page.locator(".flip[data-up]")).toHaveCount(3);
    await expect(turn).toHaveCSS("transition-property", "transform");
    await expect(page.locator(".flip[data-calm]")).toHaveCount(0);
    // Only the face is reachable once it shows: the back is inert and hidden.
    await expect(page.locator(".side.back[inert][aria-hidden=true]"))
      .toHaveCount(3);
    await expect(page.locator(".side.front:not([inert])")).toHaveCount(3);
    await expect(
      page.getByText(
        /You drew 3 cards: .*Time Bonus.*Veto Question.*Curse of the Zoologist/,
      ).first(),
    ).toBeAttached();

    // Dealing again plays it again.
    await page.getByRole("button", { name: "Start again" }).click();
    await expect(page.locator(".flip[data-up]")).toHaveCount(3);
    await context.close();
  });

  test("with reduced motion the back fades into the face: nothing rotates", async ({ page }) => {
    await open(page, "cards-drawkeeppicker--reduced-motion");
    await expect(page.locator(".flip[data-calm]")).toHaveCount(3);
    await expect(page.locator(".flip[data-up]")).toHaveCount(3);
    const turn = page.locator(".turn").first();
    await expect(turn).toHaveCSS("transform", "none");
    await expect(page.locator(".side.front").first()).toHaveCSS("opacity", "1");
    await expect(page.locator(".side.back").first()).toHaveCSS("opacity", "0");
  });

  test("while dealing the cards stay face-down and say nothing of their face", async ({ page }) => {
    await open(page, "cards-drawkeeppicker--stages");
    await expect(page.getByRole("group", { name: "Face-down card" }))
      .toHaveCount(3);
  });
});

test.describe("German at phone width", () => {
  for (
    const id of [
      "cards-hidercard--phone-german",
      "cards-drawkeeppicker--phone-german",
      "cards-handtray--phone-german",
    ]
  ) {
    test(`${id}: nothing spills out of a card or off the screen`, async ({ page }) => {
      await open(page, id, PHONE, { locale: "de" });
      const spills = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>(".face")].filter((face) =>
          face.scrollWidth > face.clientWidth + 1
        ).length
      );
      expect(spills).toBe(0);
      const phone = await page.evaluate(() => {
        const el = document.querySelector<HTMLElement>("[data-testid=phone]")!;
        return { scroll: el.scrollWidth, client: el.clientWidth };
      });
      expect(phone.scroll).toBeLessThanOrEqual(phone.client);
    });
  }
});

test.describe("carousel height limit", () => {
  test("--carousel-max-height makes every card the same height and fits the limit", async ({ page }) => {
    await open(page, "cards-cardcarousel--fits-a-height");
    const heights = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>(".slide")].map((el) =>
        Math.round(el.getBoundingClientRect().height)
      )
    );
    // 22rem is 352 px, and every card is as tall as the others.
    expect(Math.max(...heights)).toBeLessThanOrEqual(353);
    expect(new Set(heights).size).toBe(1);
    // Each dot is a 24 px target (WCAG 2.5.8), with an 8 px pip.
    const widths = await page.locator(".dots .dot").evaluateAll((els) =>
      els.map((el) => el.getBoundingClientRect().width)
    );
    expect(Math.max(...widths)).toBeLessThanOrEqual(24);
  });

  test("text that cannot fit at the smallest size scrolls inside a card of the limited height", async ({ page }) => {
    await open(page, "cards-cardcarousel--text-scrolls-when-it-cannot-fit");
    await expect(page.locator(".stage[data-capped]")).toHaveCount(1);
    const heights = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>(".slide")].map((el) =>
        Math.round(el.getBoundingClientRect().height)
      )
    );
    // 16rem is 256 px, and every card is the same height.
    expect(Math.max(...heights)).toBeLessThanOrEqual(257);
    expect(new Set(heights).size).toBe(1);
    const scrolls = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>(".slide .face")].some((face) =>
        face.scrollHeight > face.clientHeight + 1
      )
    );
    expect(scrolls).toBe(true);
    // The fade is only on a card whose text overflows, not on all of them.
    await expect(page.locator(".slide[data-scrolls]")).not.toHaveCount(0);
    const faded = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>(".slide")].map((slide) => {
        const face = slide.querySelector<HTMLElement>(".face")!;
        return [
          face.scrollHeight > face.clientHeight + 1,
          getComputedStyle(face).maskImage !== "none",
        ];
      })
    );
    for (const [overflows, fades] of faded) expect(fades).toBe(overflows);
    expect(faded.some(([overflows]) => !overflows)).toBe(true);
  });
});
