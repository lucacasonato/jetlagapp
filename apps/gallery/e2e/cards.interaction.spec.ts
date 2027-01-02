import { expect, type Locator, type Page, test } from "@playwright/test";
import type { GalleryGlobals } from "../src/globals.ts";
import { openStory } from "./stories.ts";

// Interaction tests for the card, curse, dice and pause components (DS-09).
// Every story here is a pretend server: nothing waits on a real timer, and
// each test waits on the state it expects.

const DESKTOP = [800, 900] as const;

async function open(
  page: Page,
  id: string,
  globals: Partial<GalleryGlobals> = {},
): Promise<void> {
  await openStory(
    page,
    { id, title: id, name: id },
    { name: id, globals: { look: "web", ...globals }, viewport: DESKTOP },
  );
}

// Messages isolate their parameters for bidirectional text, so a name that
// holds a parameter has invisible marks around it. These patterns skip them.
const ISOLATES = "[\\u2066-\\u2069]*";
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const rx = (text: string, anchored = true): RegExp =>
  new RegExp(
    `${anchored ? `^${ISOLATES}` : ""}${[...text].map(escape).join(ISOLATES)}${
      anchored ? `${ISOLATES}$` : ""
    }`,
  );

/**
 * A pattern for an accessible name or a text that may hold isolation marks.
 * `*` stands for any text. Anchored at both ends unless it ends with `*`.
 */
const named = (text: string): RegExp =>
  new RegExp(
    `^${ISOLATES}${
      text.split("*").map((part) => [...part].map(escape).join(ISOLATES)).join(
        "[\\s\\S]*",
      )
    }${text.endsWith("*") ? "" : `${ISOLATES}$`}`,
  );

/** The text a story harness shows for the test. */
const readout = (page: Page, id: string): Locator => page.getByTestId(id);

/** A button that is disabled with a reason, which keeps it focusable. */
const off = (button: Locator) =>
  expect(button).toHaveAttribute("aria-disabled", "true");
const on = (button: Locator) =>
  expect(button).not.toHaveAttribute("aria-disabled", "true");

/** Presses a button with the keyboard, which works in every engine. */
async function press(button: Locator): Promise<void> {
  await button.focus();
  await button.press("Enter");
}

const card = (page: Page, name: RegExp) => page.getByRole("button", { name });

test.describe("HiderCard", () => {
  test("is one element with a summary; a face-down card says nothing of its face", async ({ page }) => {
    await open(page, "cards-hidercard--states");
    await expect(page.getByRole("group", { name: "Face-down card" }))
      .toHaveCount(1);
    await expect(
      page.getByRole("group", {
        name: named(
          "Curse of the Jammed Door. Curse. *Not playable: Needs two other cards to discard.*",
        ),
      }),
    ).toHaveCount(1);
    // The reason is also visible text, not only a name.
    await expect(
      page.getByText("Needs two other cards to discard.", { exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: named("Veto Question*") }))
      .toHaveAttribute("aria-pressed", "true");
  });

  test("a time bonus shows the three S/M/L tiles, with the size of the game filled", async ({ page }) => {
    await open(page, "cards-hidercard--sizes");
    // The catalog's 12, 18 and 30 minutes are the S, M and L values of one card.
    for (const value of ["12 min", "18 min", "30 min"]) {
      await expect(
        page.getByRole("group", {
          name: named(`Time Bonus. Time bonus. ${value}`),
        }),
      ).toHaveCount(1);
    }
    const faces = page.locator(".face[data-kind='time_bonus']");
    // Each face reads out the value of its size, and shows all three tiles.
    await expect(faces.nth(0)).toContainText("+12 min");
    await expect(faces.nth(1)).toContainText("+18 min");
    await expect(faces.nth(2)).toContainText("+30 min");
    for (
      const [index, size, value] of [
        [0, "small", "12 min"],
        [1, "medium", "18 min"],
        [2, "large", "30 min"],
      ] as const
    ) {
      const tiles = faces.nth(index).locator(".tile");
      await expect(tiles).toHaveCount(3);
      const current = faces.nth(index).locator(".tile[data-current]");
      await expect(current).toHaveCount(1);
      await expect(current).toHaveAttribute("data-size", size);
      await expect(current).toContainText(value);
    }
  });

  test("an action runs and is counted", async ({ page }) => {
    await open(page, "cards-hidercard--actions");
    await page.getByRole("button", { name: "Play it" }).click();
    await expect(readout(page, "count")).toHaveText(rx("Waiting for 1 player"));
  });

  test("the expansion tag is a word", async ({ page }) => {
    await open(page, "cards-hidercard--expansion");
    await expect(page.getByText("EXP")).toHaveCount(2);
  });
});

test.describe("DrawKeepPicker", () => {
  test("confirm waits for exactly the cards to keep, and sends them", async ({ page }) => {
    await open(page, "cards-drawkeeppicker--keep-one");
    const confirm = page.getByRole("button", { name: "Keep card" });
    await off(confirm);
    await expect(page.locator(".counter[role=status]")).toHaveText(
      "0 of 1 kept",
    );

    const veto = card(page, named("Veto Question*"));
    const zoologist = card(page, named("Curse of the Zoologist*"));
    await veto.click();
    await expect(veto).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(".counter[role=status]")).toHaveText(
      "1 of 1 kept",
    );
    await on(confirm);

    // With one to keep, another card takes its place.
    await zoologist.click();
    await expect(veto).toHaveAttribute("aria-pressed", "false");
    await expect(zoologist).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(".counter[role=status]")).toHaveText(
      "1 of 1 kept",
    );

    await confirm.click();
    await expect(readout(page, "kept")).toHaveText(rx("1:done"));
  });

  test("keep two: a third is not taken, and deselecting frees a place", async ({ page }) => {
    await open(page, "cards-drawkeeppicker--keep-two");
    const confirm = page.getByRole("button", { name: "Keep cards" });
    const a = card(page, named("Time Bonus*"));
    const b = card(page, named("Veto Question*"));
    const c = card(page, named("Curse of the Zoologist*"));
    await a.click();
    await off(confirm);
    await expect(page.locator(".counter[role=status]")).toHaveText(
      "1 of 2 kept",
    );
    await b.click();
    await c.click();
    await expect(c).toHaveAttribute("aria-pressed", "false");
    await expect(page.locator(".counter[role=status]")).toHaveText(
      "2 of 2 kept",
    );
    await on(confirm);
    await a.click();
    await off(confirm);
    await c.click();
    await expect(c).toHaveAttribute("aria-pressed", "true");
    await confirm.click();
    await expect(readout(page, "kept")).toHaveText(rx("2:done"));
  });

  test("keeping into a full hand leads into discarding", async ({ page }) => {
    await open(page, "cards-drawkeeppicker--hand-full");
    await card(page, named("Veto Question*")).click();
    await page.getByRole("button", { name: "Keep card" }).click();
    await expect(readout(page, "kept")).toHaveText(rx("1:overflow"));
    await expect(
      page.getByText("Hand full. Play or discard 1 card.", { exact: true })
        .first(),
    ).toBeVisible();
    // Discard any card: back at the limit.
    await page.getByRole("button", { name: "Discard" }).first().click();
    await expect(readout(page, "kept")).toHaveText(rx("1:done"));
  });

  test("keep all has nothing to choose", async ({ page }) => {
    await open(page, "cards-drawkeeppicker--keep-all");
    await expect(page.getByRole("heading", { name: "Draw 3, keep all" }))
      .toBeVisible();
    await expect(page.locator(".counter[role=status]")).toHaveText(
      "3 of 3 kept",
    );
    await page.getByRole("button", { name: "Keep cards" }).click();
    await expect(readout(page, "kept")).toHaveText(rx("3:overflow"));
  });

  test("dealing shows face-down cards and sends nothing", async ({ page }) => {
    await open(page, "cards-drawkeeppicker--stages");
    await expect(page.getByRole("group", { name: "Face-down card" }))
      .toHaveCount(3);
  });
});

test.describe("HandTray", () => {
  test("over the limit: says how many, offers Discard, and clears when back at the limit", async ({ page }) => {
    await open(page, "cards-handtray--overflow");
    await expect(page.getByText("Discard 2 cards to continue")).toBeVisible();
    await expect(
      page.getByRole("region", { name: named("Hand, 8 of 6 cards.*") }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Discard" }).first().click();
    await expect(page.getByText("Discard 1 card to continue")).toBeVisible();
    await page.getByRole("button", { name: "Discard" }).first().click();
    await expect(page.getByText(/to continue$/)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Discard" })).toHaveCount(0);
    await expect(readout(page, "played")).toHaveText(rx("6:0"));
  });

  test("playing a card removes it", async ({ page }) => {
    await open(page, "cards-handtray--overflow");
    await page.getByRole("button", { name: "Play" }).first().click();
    await expect(readout(page, "played")).toHaveText(rx("7:1"));
  });

  test("a card that cannot be played says why and its button is off", async ({ page }) => {
    await open(page, "cards-handtray--hider");
    const cast = page.getByRole("button", { name: "Cast" }).nth(0);
    await off(cast);
    await expect(page.getByText("Another curse is blocking questions.").first())
      .toBeVisible();
  });

  test("a seeker's tray is a count: no card, name or value in the page", async ({ page }) => {
    await open(page, "cards-handtray--seeker");
    await expect(page.getByRole("group", { name: "Hider holds 4 cards" }))
      .toBeVisible();
    await expect(page.getByRole("group", { name: "Hider holds 1 card of 6" }))
      .toBeVisible();
    await expect(
      page.getByRole("group", { name: "Hider holds 9 cards, no limit" }),
    ).toBeVisible();
    await expect(page.locator(".face")).toHaveCount(0);
    await expect(page.getByText(/Veto|Curse|Time Bonus/)).toHaveCount(0);
  });

  test("the limit is announced in the region's name", async ({ page }) => {
    await open(page, "cards-handtray--limits");
    await expect(
      page.getByRole("region", { name: named("Hand, 7 of 8 cards.*") }),
    ).toBeVisible();
    await expect(
      page.getByRole("region", { name: named("Hand, 9 cards, no limit.*") }),
    ).toBeVisible();
  });

  test("docked is a strip with the count and the time in hand", async ({ page }) => {
    await open(page, "cards-handtray--docked");
    await expect(
      page.getByRole("button", {
        name: named("*Open hand. Hand, 6 of 6 cards.*"),
      }),
    ).toBeVisible();
    await expect(page.getByText("21 min in hand")).toBeVisible();
  });
});

test.describe("Deck and discard", () => {
  test("the deck is counts; the discard pile is cards for the hider and a count for a seeker", async ({ page }) => {
    await open(page, "cards-deck-and-discard--deck");
    await expect(
      page.getByRole("group", { name: "62 of 100 cards left in the deck" }),
    ).toBeVisible();
    await expect(page.getByText("The discard pile was shuffled back in."))
      .toBeVisible();
    await open(page, "cards-deck-and-discard--discard");
    await expect(page.getByRole("group", { name: "Discard pile, 7 cards" }))
      .toBeVisible();
    await expect(page.getByText("Discard pile is empty.").first())
      .toBeVisible();
  });

  test("a cost of two cards: the running count meets and a third is not taken", async ({ page }) => {
    await open(page, "cards-deck-and-discard--pay-two-cards");
    const status = page.locator(".status[role=status]");
    await expect(status).toContainText("0 of 2 chosen");
    await card(page, named("Time Bonus +3 min*")).click();
    await card(page, named("Veto Question*")).click();
    await expect(status).toContainText("2 of 2 chosen");
    await expect(status).toContainText("Enough");
    await card(page, named("EXP Time Bonus +10%*")).click();
    await expect(status).toContainText("2 of 2 chosen");
    await expect(readout(page, "chosen")).toHaveText(rx("c-0,c-2"));
  });

  test("a cost in minutes: a card that is no bonus cannot be chosen, and the total counts", async ({ page }) => {
    await open(page, "cards-deck-and-discard--pay-minutes");
    const status = page.locator(".status[role=status]");
    await expect(status).toContainText("0m of 20m chosen");
    await expect(
      page.getByRole("group", {
        name: named("Veto Question.*Not playable: Not a powerup.*"),
      }),
    ).toHaveCount(1);
    await card(page, named("Time Bonus +3 min*")).click();
    await expect(status).toContainText("3m of 20m chosen");
    await expect(status).not.toContainText("Enough");
    await card(page, named("Time Bonus +18 min*")).click();
    await expect(status).toContainText("21m of 20m chosen");
    await expect(status).toContainText("Enough");
  });

  test("Discard Me pays a discard cost whole", async ({ page }) => {
    await open(page, "cards-deck-and-discard--discard-me");
    await page.getByRole("button", { name: "Use Discard Me" }).click();
    await expect(readout(page, "chosen")).toHaveText(rx("c-me"));
  });
});

test.describe("CurseCard", () => {
  test("every state has a word, and a blocking curse says what it blocks", async ({ page }) => {
    await open(page, "curses-cursecard--seeker-states");
    const articles = page.getByRole("article");
    await expect(articles).toHaveCount(10);
    for (
      const word of [
        "Being cast",
        "Not delivered yet",
        "Active",
        "Active, blocking",
        "Waiting for the hider to confirm",
        "Cleared",
        "Ended",
        "Cleared by time",
        "Penalty awarded",
        "Cancelled",
      ]
    ) {
      await expect(page.getByText(word, { exact: true })).toHaveCount(1);
    }
    await expect(page.getByText("Blocks questions", { exact: true }))
      .toHaveCount(1);
  });

  test("an ended curse stops its timers", async ({ page }) => {
    await open(page, "curses-cursecard--seeker-states");
    const timers = page.getByRole("timer");
    // Five states are not over (casting, queued, active, blocking, awaiting), two timers each.
    await expect(timers).toHaveCount(10);
  });

  test("the hider's card says so, and shows the cards that paid", async ({ page }) => {
    await open(page, "curses-cursecard--hider");
    await expect(page.getByText("You cast this")).toBeVisible();
    await expect(
      page.getByRole("group", { name: named("Veto Question. Powerup.*") }),
    ).toBeVisible();
  });

  test("a seeker's card has the count of discards and no card", async ({ page }) => {
    await open(page, "curses-cursecard--seeker-states");
    await expect(page.getByText("2 cards discarded").first()).toBeVisible();
    await expect(page.getByRole("group", { name: /Veto Question/ }))
      .toHaveCount(0);
  });

  test("a paused timer shows the frozen value", async ({ page }) => {
    await open(page, "curses-cursecard--paused");
    await expect(page.getByRole("timer")).toHaveAttribute(
      "data-state",
      "paused",
    );
    await expect(page.getByRole("timer")).toContainText("30:00");
  });

  test("actions run; the compact variant is a button that names the state", async ({ page }) => {
    await open(page, "curses-cursecard--actions");
    await page.getByRole("button", { name: "Play it" }).click();
    await expect(readout(page, "count")).toHaveText(rx("Waiting for 1 player"));
    await open(page, "curses-cursecard--variants");
    await expect(
      page.getByRole("button", {
        name: named("Curse of the Endless Tumble, Active, blocking"),
      }),
    ).toBeVisible();
  });
});

test.describe("EvidenceCapture", () => {
  test("a pick goes up, is sent when the server says so, and can fail and retry", async ({ page }) => {
    await open(page, "curses-evidencecapture--interactive");
    const log = readout(page, "evidence");
    await expect(page.getByText("Nothing added yet.")).toBeVisible();
    await page.locator("input[type=file]").first().setInputFiles({
      name: "photo.png",
      mimeType: "image/png",
      buffer: Buffer.from("not an image"),
    });
    await expect(log).toHaveText(rx("uploading|0"));
    await expect(page.getByText("Uploading", { exact: true })).toBeVisible();
    await expect(page.getByRole("progressbar", { name: "Upload progress" }))
      .toHaveAttribute("aria-valuenow", "40");
    await page.getByRole("button", { name: "Connection fails" }).click();
    await expect(log).toHaveText(rx("failed|0"));
    // A failed upload blocks sending and says why.
    const send = page.getByRole("button", { name: "Send evidence" });
    await off(send);
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(log).toHaveText(rx("uploading|0"));
    await page.getByRole("button", { name: "Server accepts" }).click();
    await expect(log).toHaveText(rx("submitted|0"));
    await expect(page.getByText("Sent", { exact: true })).toBeVisible();
  });

  test("offline: the picks wait in the queue and say so", async ({ page }) => {
    await open(page, "curses-evidencecapture--offline");
    await expect(page.getByText("Uploads wait until you are back online."))
      .toBeVisible();
    await page.locator("input[type=file]").first().setInputFiles({
      name: "photo.png",
      mimeType: "image/png",
      buffer: Buffer.from("not an image"),
    });
    await expect(readout(page, "evidence")).toHaveText(rx("queued|0"));
    await expect(page.getByText("Waiting for a connection")).toBeVisible();
  });

  test("the requirements show a computed line with its provenance", async ({ page }) => {
    await open(page, "curses-evidencecapture--interactive");
    await expect(page.getByText("Seekers are near a body of water"))
      .toBeVisible();
  });
});

test.describe("DiceRoller", () => {
  test("a server roll waits, then shows the result and where it came from", async ({ page }) => {
    await open(page, "dice-diceroller--interactive");
    await page.getByRole("button", { name: "Roll for me" }).click();
    await expect(page.getByRole("img", { name: named("Door roll: rolling") }))
      .toBeVisible();
    await page.getByRole("button", { name: "Server answers" }).click();
    await expect(page.getByRole("img", { name: named("Door roll: rolled 4") }))
      .toBeVisible();
    await expect(page.getByText("Rolled by the app")).toBeVisible();
    await expect(readout(page, "roll")).toHaveText(rx("4|server"));
  });

  test("a physical roll is entered by hand and a no-effect face says so", async ({ page }) => {
    await open(page, "dice-diceroller--interactive");
    await page.getByRole("button", { name: "Enter a physical roll" }).click();
    const use = page.getByRole("button", { name: "Use this result" });
    await off(use).catch(() => expect(use).toBeDisabled());
    await page.getByRole("button", { name: "2", exact: true }).click();
    await use.click();
    await expect(page.getByRole("img", { name: named("Door roll: rolled 2") }))
      .toBeVisible();
    await expect(page.getByText("Rolled by a player")).toBeVisible();
    await expect(page.getByText("No effect", { exact: true })).toBeVisible();
    await expect(readout(page, "roll")).toHaveText(rx("2|physical"));
  });

  test("states: no number shows before there is a result", async ({ page }) => {
    await open(page, "dice-diceroller--states");
    await expect(
      page.getByRole("img", { name: named("Door roll: not rolled yet") })
        .first(),
    ).toBeVisible();
    await expect(page.getByRole("img", { name: named("Door roll: rolling") }))
      .toHaveCount(1);
    // The die is drawn in 3D with pips, but no number is said or written
    // until there is a result.
    await expect(page.locator(".dice[data-state='rolling'] .result"))
      .not.toContainText(/\d/);
  });
});

test.describe("CoinFlip", () => {
  test("a server flip shows the side and whether the call was right", async ({ page }) => {
    await open(page, "dice-coinflip--interactive");
    await page.getByRole("button", { name: "Flip for me" }).click();
    await expect(
      page.getByRole("img", { name: named("Oracle call: flipping") }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Server answers" }).click();
    // The pretend server answers heads for an even number.
    await expect(page.getByRole("img", { name: named("Oracle call: Heads") }))
      .toBeVisible();
    await expect(page.getByText("Called right")).toBeVisible();
    await expect(readout(page, "roll")).toHaveText(rx("heads|server"));
  });

  test("a physical flip is entered as a side", async ({ page }) => {
    await open(page, "dice-coinflip--interactive");
    await page.getByRole("button", { name: "Enter a physical flip" }).click();
    await page.getByRole("button", { name: "Tails" }).click();
    await expect(page.getByText("Called wrong")).toBeVisible();
    await expect(page.getByText("Flipped by a player")).toBeVisible();
    await expect(readout(page, "roll")).toHaveText(rx("tails|physical"));
  });
});

test.describe("CurseCastFlow", () => {
  const dialog = (page: Page) => page.getByRole("dialog");

  test("discard cost: choose, pay two cards, review and hold to cast", async ({ page }) => {
    await open(page, "curses-cursecastflow--discard-cost");
    const flow = dialog(page);
    const next = flow.getByRole("button", { name: /^Next( |$)/ });
    await off(next);
    // A curse that cannot be cast says why and cannot be chosen.
    await expect(
      flow.getByRole("group", {
        name: named(
          "Curse of the Zoologist.*Not playable: Another curse is blocking questions.*",
        ),
      }),
    ).toHaveCount(1);
    await flow.getByRole("button", { name: named("Curse of the Jammed Door*") })
      .click();
    await on(next);
    await next.click();

    // Pay: two cards. Next waits.
    await expect(flow.getByText("Pay the cost").first()).toBeVisible();
    await off(next);
    await flow.getByRole("button", { name: named("Time Bonus +18 min*") })
      .click();
    await flow.getByRole("button", { name: named("Veto Question*") }).click();
    await on(next);
    // Back keeps the choices.
    await flow.getByRole("button", { name: "Back" }).click();
    await expect(
      flow.getByRole("button", { name: named("Curse of the Jammed Door*") }),
    ).toHaveAttribute("aria-pressed", "true");
    await next.click();
    await expect(flow.getByRole("button", { name: named("Veto Question*") }))
      .toHaveAttribute("aria-pressed", "true");
    await next.click();

    // Review: the card as the seekers will see it, then the keyboard's held cast.
    await expect(flow.getByText("This is what the seekers will see."))
      .toBeVisible();
    await expect(readout(page, "casts")).toHaveText(rx("0:2"));
    await flow.getByRole("button", { name: "Cast curse" }).focus();
    await page.keyboard.down("Enter");
    await expect(readout(page, "casts")).toHaveText(rx("1:2"));
    await page.keyboard.up("Enter");
    await expect(dialog(page)).toHaveCount(0);
  });

  test("Discard Me pays the discard cost in one tap", async ({ page }) => {
    await open(page, "curses-cursecastflow--discard-cost");
    const flow = dialog(page);
    await flow.getByRole("button", { name: named("Curse of the Jammed Door*") })
      .click();
    await flow.getByRole("button", { name: /^Next( |$)/ }).click();
    await flow.getByRole("button", { name: "Use Discard Me" }).click();
    await on(flow.getByRole("button", { name: /^Next( |$)/ }));
  });

  test("dice cost: Next waits for a result; a roll of one says it has no effect", async ({ page }) => {
    await open(page, "curses-cursecastflow--dice-cost");
    const flow = dialog(page);
    const next = flow.getByRole("button", { name: /^Next( |$)/ });
    await off(next);
    await flow.getByRole("button", { name: "Enter a physical roll" }).click();
    await flow.getByRole("button", { name: "1", exact: true }).click();
    await flow.getByRole("button", { name: "Use this result" }).click();
    await expect(flow.getByText("No effect", { exact: true })).toBeVisible();
    await on(next);
  });

  test("physical cost: Next waits for the photo", async ({ page }) => {
    await open(page, "curses-cursecastflow--physical-cost");
    const flow = dialog(page);
    const next = flow.getByRole("button", { name: /^Next( |$)/ });
    await off(next);
    await flow.locator("input[type=file]").first().setInputFiles({
      name: "photo.png",
      mimeType: "image/png",
      buffer: Buffer.from("not an image"),
    });
    await expect(flow.getByText("Sent", { exact: true })).toBeVisible();
    await on(next);
  });

  test("a condition that fails keeps the hider from going on and says why", async ({ page }) => {
    await open(page, "curses-cursecastflow--condition-cost");
    const flow = dialog(page);
    await expect(flow.getByText("Condition not met")).toBeVisible();
    await off(flow.getByRole("button", { name: /^Next( |$)/ }));
  });

  test("a curse with options adds a step that has to be set", async ({ page }) => {
    await open(page, "curses-cursecastflow--with-options");
    const flow = dialog(page);
    await expect(flow.getByText("Set it up").first()).toBeVisible();
    // Step 2 of 4 (pay) first: roll.
    await flow.getByRole("button", { name: "Roll for me" }).click();
    await flow.getByRole("button", { name: /^Next( |$)/ }).click();
    await expect(flow.getByText("Pick the options for this curse here."))
      .toBeVisible();
    await off(flow.getByRole("button", { name: /^Next( |$)/ }));
    await flow.getByRole("button", { name: "Server accepts" }).click();
    await on(flow.getByRole("button", { name: /^Next( |$)/ }));
  });

  test("offline: Cast is off and says why", async ({ page }) => {
    await open(page, "curses-cursecastflow--offline");
    const flow = dialog(page);
    await expect(
      flow.getByText("Casting needs a connection. Nothing was spent."),
    ).toBeVisible();
    await off(flow.getByRole("button", { name: "Cast curse" }));
  });

  test("closing before the cast sends nothing", async ({ page }) => {
    await open(page, "curses-cursecastflow--discard-cost");
    await dialog(page).getByRole("button", { name: "Close" }).click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(readout(page, "casts")).toHaveText(rx("0:0"));
  });
});

test.describe("PowerupPlayFlow", () => {
  const dialog = (page: Page) => page.getByRole("dialog");

  test("veto names the question and plays once", async ({ page }) => {
    await open(page, "curses-powerupplayflow--veto");
    const flow = dialog(page);
    await expect(
      flow.getByText(named("For: Radar question from the other team")),
    ).toBeVisible();
    await flow.getByRole("button", { name: "Play Veto" }).click();
    await expect(readout(page, "plays")).toHaveText(rx("1:"));
    await expect(dialog(page)).toHaveCount(0);
  });

  test("discard and draw: choose two cards, then confirm", async ({ page }) => {
    await open(page, "curses-powerupplayflow--discard-and-draw");
    const flow = dialog(page);
    const next = flow.getByRole("button", { name: /^Next( |$)/ });
    await off(next);
    await flow.getByRole("button", { name: named("Time Bonus +18 min*") })
      .click();
    await flow.getByRole("button", { name: named("Time Bonus +3 min*") })
      .click();
    await next.click();
    await expect(flow.getByText("Discarding 2 cards")).toBeVisible();
    await flow.getByRole("button", { name: "Discard and draw" }).click();
    await expect(readout(page, "plays")).toHaveText(/1:\S+,\S+/);
  });

  test("duplicate: the confirmation names the card that is copied", async ({ page }) => {
    await open(page, "curses-powerupplayflow--duplicate");
    const flow = dialog(page);
    await off(flow.getByRole("button", { name: /^Next( |$)/ }));
    await flow.getByRole("button", { name: named("Time Bonus +18 min*") })
      .click();
    await flow.getByRole("button", { name: /^Next( |$)/ }).click();
    await expect(
      flow.getByText(named("This card becomes a copy of Time Bonus.")),
    ).toBeVisible();
  });

  test("move: confirm by hold, then the window runs as a timer", async ({ page }) => {
    await open(page, "curses-powerupplayflow--move");
    const flow = dialog(page);
    await expect(flow.getByText("The seekers learn the station you are at now"))
      .toBeVisible();
    await expect(
      flow.getByText(named("You discard your 3 cards, * 20 minutes *")),
    ).toBeVisible();
    await flow.getByRole("button", { name: "Move now" }).focus();
    await page.keyboard.down("Enter");
    await expect(flow.getByRole("heading", { name: "Move window" }))
      .toBeVisible();
    await page.keyboard.up("Enter");
    await expect(flow.getByRole("timer")).toContainText("20:00");
    await expect(flow.getByText("The seekers are frozen")).toBeVisible();
  });

  test("time trap: place it, then confirm", async ({ page }) => {
    await open(page, "curses-powerupplayflow--time-trap");
    const flow = dialog(page);
    // Next waits for a station.
    await off(flow.getByRole("button", { name: /^Next( |$)/ }));
    await flow.getByRole("radio", { name: "Larvotto" }).check();
    await flow.getByRole("button", { name: /^Next( |$)/ }).click();
    // The station is public from then on: placing is a hold.
    const place = flow.getByRole("button", { name: "Place Time Trap" });
    await place.focus();
    await page.keyboard.down("Enter");
    await expect(readout(page, "plays")).toHaveText(rx("1:s-1"));
    await page.keyboard.up("Enter");
  });

  test("offline: playing is off and says why", async ({ page }) => {
    await open(page, "curses-powerupplayflow--offline");
    const flow = dialog(page);
    await expect(flow.getByText("Playing a card needs a connection.").first())
      .toBeVisible();
    await off(flow.getByRole("button", { name: "Play card" }));
  });
});

test.describe("PauseOverlay", () => {
  test("says who paused and why, and what the resume needs", async ({ page }) => {
    await open(page, "pause-pauseoverlay--player");
    const overlay = page.getByRole("dialog", { name: "Game paused" });
    await expect(overlay).toBeVisible();
    await expect(
      overlay.getByText(named("*paused the game at *Reason: *Safety*")),
    ).toBeVisible();
    await expect(overlay.getByText("Resume needs")).toBeVisible();
    await expect(overlay.getByText("No locations are shared", { exact: false }))
      .toHaveCount(0);
    await expect(
      overlay.getByText("Locations are not shared while the game is paused."),
    ).toBeVisible();
    // The clocks that stopped keep their value.
    const timers = overlay.getByRole("timer");
    await expect(timers).toHaveCount(2);
    await expect(timers.nth(0)).toContainText("1:14:00");
    await expect(timers.nth(0)).toHaveAttribute("data-state", "paused");
  });

  test("request resume, then nudge the seekers: the countdown starts", async ({ page }) => {
    await open(page, "pause-pauseoverlay--player");
    const overlay = page.getByRole("dialog", { name: "Game paused" });
    await overlay.getByRole("button", { name: "Request resume" }).click();
    await expect(overlay.getByText("Resume requested.", { exact: false }))
      .toBeVisible();
    await expect(overlay.getByText("In position", { exact: true })).toHaveCount(
      2,
    );
    await expect(overlay.getByText("Waiting", { exact: true })).toHaveCount(1);
    // The pauser can take the request back.
    await overlay.getByRole("button", { name: "Keep paused" }).click();
    await expect(overlay.getByRole("button", { name: "Request resume" }))
      .toBeVisible();
    await overlay.getByRole("button", { name: "Request resume" }).click();
    await overlay.getByRole("button", { name: "Nudge" }).click();
    await expect(overlay.getByRole("timer", { name: named("Resuming in*") }))
      .toBeVisible();
    await expect(readout(page, "pause")).toHaveText(rx("true|1|0|true"));
  });

  test("a player has no force button; the host holds, and is told the consequence", async ({ page }) => {
    await open(page, "pause-pauseoverlay--player");
    await expect(page.getByRole("button", { name: "Resume now" })).toHaveCount(
      0,
    );
    await open(page, "pause-pauseoverlay--host");
    const overlay = page.getByRole("dialog", { name: "Game paused" });
    await expect(
      overlay.getByText(
        "3 people are not in position. Resumes for everyone without waiting.",
      ),
    ).toBeVisible();
    // One control, a hold (a swipe on phones): no button that resumes at once.
    // The keyboard holds Enter on it.
    await overlay.getByRole("button", { name: "Resume now" }).focus();
    await page.keyboard.down("Enter");
    await expect(readout(page, "pause")).toHaveText(rx("false|0|1|true"));
    await page.keyboard.up("Enter");
  });

  test("chat closes the overlay", async ({ page }) => {
    await open(page, "pause-pauseoverlay--player");
    await page.getByRole("button", { name: "Open chat" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });
});

test.describe("RestPeriodScreen", () => {
  test("says the day is over, when the next one starts in both zones, and what stopped", async ({ page }) => {
    await open(page, "pause-restperiodscreen--player");
    const screen = page.getByRole("dialog", { name: "Day 1 is over" });
    await expect(screen).toBeVisible();
    await expect(screen.getByText("Next game day")).toBeVisible();
    await expect(screen.getByRole("timer", { name: named("Starts in*") }))
      .toBeVisible();
    await expect(
      screen.getByText(
        "Be back here when the game resumes. You can leave to rest.",
      ),
    ).toBeVisible();
    const clocks = screen.getByRole("timer");
    await expect(clocks.filter({ hasText: "2:41:05" })).toHaveCount(1);
  });

  test("confirming in position marks the viewer's team", async ({ page }) => {
    await open(page, "pause-restperiodscreen--player");
    const screen = page.getByRole("dialog", { name: "Day 1 is over" });
    await expect(screen.getByText("Waiting")).toHaveCount(2);
    await screen.getByRole("button", { name: "I'm in position" }).click();
    // The row says it, and the button that confirmed is gone.
    await expect(screen.getByText("You confirmed", { exact: true }))
      .toBeVisible();
    await expect(screen.getByRole("button", { name: "I'm in position" }))
      .toHaveCount(0);
    await expect(readout(page, "rest")).toHaveText(rx("true|0|0"));
  });

  test("away from the saved position: says how far and asks to confirm anyway", async ({ page }) => {
    await open(page, "pause-restperiodscreen--away");
    const screen = page.getByRole("dialog", { name: "Day 1 is over" });
    await expect(
      screen.getByText(named("You are 220 m from your saved position.")),
    ).toBeVisible();
    await expect(screen.getByRole("button", { name: "Confirm anyway" }))
      .toBeVisible();
  });

  test("the host starts the day after being told what it skips", async ({ page }) => {
    await open(page, "pause-restperiodscreen--host");
    const screen = page.getByRole("dialog", { name: "Day 1 is over" });
    await expect(screen.getByText("Start the day now?")).toBeVisible();
    // What it skips is inside the warning, with the hold below it.
    const warning = screen.getByRole("status").filter({
      hasText: "Start the day now?",
    });
    await expect(warning.getByText("A team has not confirmed.")).toBeVisible();
    await expect(warning.getByText("The scheduled start is later."))
      .toBeVisible();
    const start = screen.getByRole("button", { name: "Start game day" });
    // A press is not a hold: nothing starts without holding.
    await start.focus();
    await page.keyboard.press("Enter");
    await expect(readout(page, "rest")).toHaveText(rx("false|0|0"));
    await page.keyboard.down("Enter");
    await expect(readout(page, "rest")).toHaveText(rx("false|1|0"));
    await page.keyboard.up("Enter");
  });

  test("a player cannot start the day", async ({ page }) => {
    await open(page, "pause-restperiodscreen--player");
    await expect(page.getByRole("button", { name: "Start game day" }))
      .toHaveCount(0);
  });
});

test.describe("GameDayTimer", () => {
  test("the header is one plain row and the chip says once how long is left; the clock moves it", async ({ page }) => {
    await open(page, "pause-gamedaytimer--scrub");
    const header = page.getByRole("group", { name: named("Day 1 · ends *") });
    await expect(header).toHaveCount(1);
    await expect(header.getByRole("timer")).toContainText("28:00");
    // A plain row: no state word and no caption under the digits.
    await expect(header.getByText("Soon")).toHaveCount(0);
    await expect(header.getByText("Clock time")).toHaveCount(0);
    const chip = page.getByRole("group", { name: "Day 1 ends in" });
    await expect(chip).toHaveCount(1);
    const timer = chip.getByRole("timer");
    await expect(timer).toContainText("28:00");
    await expect(timer).toHaveAttribute("data-state", "attention");
    await press(page.getByRole("button", { name: "Forward 1m" }));
    await expect(timer).toContainText("27:00");
    const hardOut = page.getByRole("group", { name: "Hard out in" });
    await expect(hardOut.getByRole("timer")).toHaveAttribute(
      "data-state",
      "normal",
    );
  });
});
