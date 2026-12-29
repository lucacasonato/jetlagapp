import { expect, type Locator, type Page, test } from "@playwright/test";
import type { GalleryGlobals } from "../src/globals.ts";
import { openStory } from "./stories.ts";

// Interaction tests for the question and computed-answer components (DS-08).
// The time stories run on a fake clock that moves only with its buttons, so
// nothing here waits for a real second. Messages isolate their parameters for
// bidirectional text, so patterns that cross a parameter allow the marks.

const DESKTOP = [900, 900] as const;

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

const ISOLATES = "[\\u2066-\\u2069]*";
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A readout of the harness: its text, without the isolation marks. */
const readout = (page: Page, id: string) => page.getByTestId(id);
const said = (text: string): RegExp =>
  new RegExp(`^${ISOLATES}${[...text].map(escape).join(ISOLATES)}${ISOLATES}$`);

/** A pattern that finds `text` anywhere, ignoring the isolation marks. */
const loose = (text: string): RegExp =>
  new RegExp([...text].map(escape).join(ISOLATES));

/** Presses a button with the keyboard, which works in every engine. */
async function press(button: Locator): Promise<void> {
  await button.focus();
  await button.press("Enter");
}

/** Holds Enter on a hold-to-confirm button until `done` is true, then lets go. */
async function hold(
  page: Page,
  button: Locator,
  done: () => Promise<void>,
): Promise<void> {
  await button.focus();
  await page.keyboard.down("Enter");
  await done();
  await page.keyboard.up("Enter");
}

test.describe("AnswerControls", () => {
  test("computed: the proposal is the one answer that can be sent", async ({ page }) => {
    await open(page, "questions-answercontrols--computed");
    await expect(page.getByRole("button", { name: /^Assert/ })).toHaveCount(0);
    await expect(page.getByText("Close to the boundary")).toHaveCount(0);
    await press(page.getByRole("button", { name: /Send: Yes/ }));
    await expect(readout(page, "sent")).toHaveText(said("yes||"));
    await expect(page.getByText("Sent", { exact: true })).toBeVisible();
  });

  test("veto and randomize only show when the card is in hand", async ({ page }) => {
    await open(page, "questions-answercontrols--computed");
    await expect(page.getByRole("button", { name: "Play Veto" })).toBeVisible();
    await press(page.getByRole("button", { name: "Play Veto" }));
    await expect(readout(page, "vetoed")).toHaveText(said("true"));
    await open(page, "questions-answercontrols--trickster");
    await expect(page.getByRole("button", { name: "Play Veto" })).toHaveCount(
      0,
    );
  });

  test("asserted, location stale: refresh first, assert as the other way out", async ({ page }) => {
    await open(page, "questions-answercontrols--asserted-stale");
    await expect(page.getByText(/Based on your location/)).toBeVisible();
    // The proposal cannot be sent from a stale fix.
    await expect(page.getByRole("button", { name: /Send: Yes/ })).toHaveCount(
      0,
    );
    await press(page.getByRole("button", { name: "Refresh location" }));
    await expect(readout(page, "refreshes")).toHaveText(said("1"));
    await press(page.getByRole("button", { name: /Assert:.*No/ }));
    await expect(readout(page, "sent")).toHaveText(said("no|asserted|"));
  });

  test("asserted, location missing: no proposal", async ({ page }) => {
    await open(page, "questions-answercontrols--asserted-missing");
    await expect(page.getByText("No location", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: /Send:/ })).toHaveCount(0);
    await press(page.getByRole("button", { name: /Assert:.*Yes/ }));
    await expect(readout(page, "sent")).toHaveText(said("yes|asserted|"));
  });

  test("trickster: the override is held to confirm, with what it does", async ({ page }) => {
    await open(page, "questions-answercontrols--trickster");
    await expect(page.getByRole("button", { name: /Use Trickster/ }))
      .toHaveAttribute(
        "aria-expanded",
        "true",
      );
    await press(page.getByRole("button", { name: "No", exact: true }));
    await expect(page.getByText(/instead of the computed answer/))
      .toBeVisible();
    // Nothing is sent until it is held, and a press is not a hold.
    await expect(readout(page, "sent")).toHaveText(said(""));
    const send = page.getByRole("button", { name: "Send the false answer" });
    await press(send);
    await expect(readout(page, "sent")).toHaveText(said(""));
    await expect(page.getByRole("button", { name: "Back" })).toHaveCount(0);
    await hold(
      page,
      send,
      () => expect(readout(page, "sent")).toHaveText(said("no||trickster")),
    );
  });

  test("the matrix: photo, null, queued and error states", async ({ page }) => {
    await open(page, "questions-answercontrols--matrix");
    // A photo question is always a human answer.
    await expect(page.getByRole("button", { name: "Cannot answer" }))
      .toBeVisible();
    // Only the panel in `trickster` mode has the override.
    await expect(page.getByRole("button", { name: /Use Trickster/ }))
      .toHaveCount(1);
    // Queued: the delivery block and the timer say it is not delivered.
    await expect(page.getByRole("timer").filter({ hasText: "Not delivered" }))
      .toBeVisible();
    await expect(page.getByRole("button", { name: "Retry now" })).toBeVisible();
  });
});

test.describe("TricksterOverride", () => {
  test("sending an option reports it", async ({ page }) => {
    await open(page, "questions-tricksteroverride--available");
    await press(page.getByRole("button", { name: "No", exact: true }));
    await hold(
      page,
      page.getByRole("button", { name: "Send the false answer" }),
      () => expect(readout(page, "override")).toHaveText(said("no")),
    );
  });

  test("used and exhausted have no controls", async ({ page }) => {
    await open(page, "questions-tricksteroverride--used-and-exhausted");
    await expect(page.getByText("Trickster used on this question"))
      .toBeVisible();
    await expect(page.getByText("No Trickster uses left")).toBeVisible();
    await expect(page.getByRole("button")).toHaveCount(0);
  });
});

test.describe("Trickster window and privacy", () => {
  test("every answer in the window has the same marker, whichever the hider sent", async ({ page }) => {
    await open(page, "questions-questioncard--trickster-window");
    const cards = page.getByRole("article");
    await expect(cards).toHaveCount(4);
    for (let i = 0; i < 4; i++) {
      await expect(cards.nth(i)).toContainText(
        "Trickster active, may be false",
      );
    }
    // The marker replaces the computed badge.
    for (let i = 0; i < 3; i++) {
      await expect(cards.nth(i)).not.toContainText("Computed from map");
    }
    // The summary says the same on all of them.
    for (let i = 0; i < 4; i++) {
      await expect(cards.nth(i)).toHaveAccessibleName(
        /Trickster active\. May be false\./,
      );
    }
    await expect(page.getByText("Trickster used")).toHaveCount(0);
  });

  test("a seeker's cards have nothing of the hider's side", async ({ page }) => {
    await open(page, "questions-questioncard--seeker-states");
    const text = await page.locator("body").innerText();
    for (
      const secret of [
        "Drew",
        "Trickster used",
        "location 9:",
        "Based on your location",
      ]
    ) {
      expect(text).not.toContain(secret);
    }
  });

  test("the hider's cards carry the reward, the fix and 'Trickster used'", async ({ page }) => {
    await open(page, "questions-questioncard--hider-states");
    await expect(page.getByText("Drew 2, kept 1").first()).toBeVisible();
    await expect(page.getByText("Trickster used", { exact: true }))
      .toBeVisible();
    await expect(page.getByText(/location 9:00:52/).first()).toBeVisible();
  });

  test("a seeker's asserted answer shows only that the location was unavailable", async ({ page }) => {
    await open(page, "questions-questioncard--trickster-window");
    await expect(page.getByText("Location unavailable", { exact: true }))
      .toBeVisible();
    await expect(page.getByText(/6 min/)).toHaveCount(0);
  });
});

test.describe("QuestionCard", () => {
  test("each card has one accessible summary", async ({ page }) => {
    await open(page, "questions-questioncard--seeker-states");
    const first = page.getByRole("article").nth(5);
    await expect(first).toHaveAccessibleName(
      loose("Radar question from Ben, 9:00 AM."),
    );
    await expect(first).toHaveAccessibleName(loose("Answered: Yes."));
    await expect(first).toHaveAccessibleName(
      loose("Computed from map version 12."),
    );
  });

  test("a queued question is dashed and says it is not sent", async ({ page }) => {
    await open(page, "questions-questioncard--seeker-states");
    const queued = page.getByRole("article").nth(2);
    await expect(queued).toHaveAttribute("data-state", "queued");
    await expect(queued).toHaveAttribute("data-frame", "queued");
    await expect(queued).toHaveAccessibleName(/Not sent yet\./);
    // No countdown: the deadline starts when the server receives it.
    await expect(queued.getByRole("timer")).toHaveCount(0);
  });

  test("an answer in the outbox shows 'not delivered' next to the running deadline", async ({ page }) => {
    await open(page, "questions-questioncard--seeker-states");
    const card = page.getByRole("article").nth(4);
    await expect(card).toHaveAttribute("data-state", "answerQueued");
    await expect(card.getByRole("timer")).toContainText("Not delivered");
    await expect(card.getByRole("button", { name: "Retry now" })).toBeVisible();
  });

  test("a randomized question is struck through and links to the new one", async ({ page }) => {
    await open(page, "questions-questioncard--seeker-states");
    const card = page.getByRole("article").nth(7);
    await expect(card).toHaveAttribute("data-state", "randomized");
    await expect(card.getByRole("button", { name: "Go to the new question" }))
      .toBeVisible();
  });

  test("a blocked question is disabled with its reason", async ({ page }) => {
    await open(page, "questions-questioncard--seeker-states");
    await expect(page.getByText("Drained Brain bans this question.").first())
      .toBeVisible();
  });

  test("a card built from the real game shows the pending deadline", async ({ page }) => {
    await open(page, "questions-questioncard--from-game");
    await expect(page.getByRole("timer").first()).toBeVisible();
    await expect(page.getByRole("article").first()).toHaveAccessibleName(
      loose("Radar question"),
    );
  });
});

test.describe("QuestionCatalog", () => {
  test("a category lists its questions; a locked or finished one cannot be picked", async ({ page }) => {
    await open(page, "questions-questioncatalog--default");
    const thermometer = page.getByRole("button", { name: /Thermometer/ });
    await expect(thermometer).toHaveAttribute("aria-disabled", "true");
    await expect(page.getByText("Spotty Memory locks this category").first())
      .toBeVisible();
    await expect(page.getByRole("button", { name: /Photo/ })).toHaveAttribute(
      "aria-disabled",
      "true",
    );

    await press(page.getByRole("button", { name: /Radar\W+Draw/ }));
    await expect(page.getByRole("heading", { name: "Radar" })).toBeVisible();
    // radar.choose was asked before: it costs more.
    await expect(page.getByText(/Asked before\. Costs 2×\./)).toBeVisible();
    await press(page.getByRole("button", { name: /^Ask\b/ }).first());
    await expect(page.getByTestId("asked")).not.toHaveText(said(""));
  });

  test("a question blocked by a curse is disabled with the reason", async ({ page }) => {
    await open(page, "questions-questioncatalog--default");
    await press(page.getByRole("button", { name: /Matching\W+Draw/ }));
    const blocked = page.getByRole("button", { name: /^Ask\b/ }).nth(3);
    await expect(blocked).toHaveAttribute("aria-disabled", "true");
    await expect(page.getByText("Drained Brain bans this question.").first())
      .toBeVisible();
  });
});

test.describe("QuestionComposer", () => {
  test("a thermometer needs its end pin before it can be sent", async ({ page }) => {
    await open(page, "questions-questioncomposer--thermometer");
    const ask = page.getByRole("button", { name: /^Ask\b/ });
    await expect(ask).toHaveAttribute("aria-disabled", "true");
    await expect(page.getByText("No end pin yet").first()).toBeVisible();
    await press(page.getByRole("button", { name: "Place" }));
    await expect(page.getByText("End pin placed by hand")).toBeVisible();
    await press(ask);
    await expect(page.getByTestId("composer-sent")).toHaveText(
      said("thermometer"),
    );
  });

  test("the 'This question uses' block lists the features and what counts", async ({ page }) => {
    await open(page, "questions-questioncomposer--thermometer");
    await expect(page.getByRole("group", { name: "This question uses" }))
      .toBeVisible();
    await expect(page.getByText("42 on this map").first()).toBeVisible();
    await press(page.getByRole("button", { name: "What counts?" }));
    await expect(page.getByText(/Closer to the end pin/)).toBeVisible();
  });

  test("a custom radar distance is a stepper in the game's units", async ({ page }) => {
    await open(page, "questions-questioncomposer--custom-radar");
    const spin = page.getByRole("spinbutton");
    await expect(spin).toHaveAttribute("aria-valuenow", "5");
    await press(page.getByRole("button", { name: /Increase/ }));
    await expect(spin).toHaveAttribute("aria-valuenow", "6");
    await press(page.getByRole("button", { name: /^Ask\b/ }));
    await expect(page.getByTestId("composer-sent")).toHaveText(said("6"));
  });

  test("blocked, queued and sending", async ({ page }) => {
    await open(page, "questions-questioncomposer--states");
    await expect(page.getByText("Drained Brain bans this question.").first())
      .toBeVisible();
    await expect(
      page.getByText(/Not sent yet\. It sends when you are online/).first(),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: /^Ask\b/ }).nth(2))
      .toHaveAttribute("aria-disabled", "true");
  });
});

test.describe("QuestionHistory", () => {
  test("the filter narrows the list and a row opens its card", async ({ page }) => {
    await open(page, "questions-questionhistory--seekers");
    await expect(page.getByRole("article")).toHaveCount(6);
    await press(page.getByRole("button", { name: /Radar\W+\W*2/ }));
    await expect(page.getByRole("article")).toHaveCount(2);
    await press(page.getByRole("button", { name: /All\W+\W*6/ }));
    await expect(page.getByRole("article")).toHaveCount(6);
  });

  test("empty", async ({ page }) => {
    await open(page, "questions-questionhistory--empty");
    await expect(page.getByRole("heading", { name: "No questions yet" }))
      .toBeVisible();
  });
});

test.describe("ActiveStrip", () => {
  test("the question sorts first, the blocking curse next, and the rest are behind +3", async ({ page }) => {
    await open(page, "questions-activestrip--many");
    const strip = page.getByRole("region", { name: "Active items" });
    const items = strip.getByRole("listitem");
    await expect(items).toHaveCount(3);
    await expect(items.nth(0)).toContainText("Radar");
    await expect(items.nth(1)).toContainText("Curse of the Zipped Lip");
    await expect(items.nth(1)).toContainText("Blocks");
    await press(strip.getByRole("button", { name: "Show 3 more items" }));
    const sheet = page.getByRole("dialog");
    await expect(sheet.getByRole("listitem")).toHaveCount(5);
    await expect(sheet).toContainText("2 time traps");
  });

  test("an item opens, and turns urgent as its timer runs down", async ({ page }) => {
    await open(page, "questions-activestrip--many");
    const strip = page.getByRole("region", { name: "Active items" });
    await press(strip.getByRole("button", { name: "Radar" }));
    await expect(page.getByTestId("selected")).toHaveText(
      said("item-question"),
    );
    const first = strip.getByRole("listitem").first();
    await expect(first).not.toHaveAttribute("data-urgent", "true");
    // 3:00 left; the urgent mark comes at one minute.
    const forward = page.getByRole("button", { name: "Forward 1m" });
    await press(forward);
    await press(forward);
    await expect(first).toHaveAttribute("data-urgent", "true");
  });

  test("empty draws nothing; a seeker with nothing pending is told they can ask", async ({ page }) => {
    await open(page, "questions-activestrip--variants");
    await expect(page.getByRole("region", { name: "Active items" }))
      .toHaveCount(3);
    await expect(page.getByText("No question waiting. You can ask."))
      .toBeVisible();
    await expect(page.getByText("Not sent").first()).toBeVisible();
  });
});

test.describe("MapRulesView", () => {
  test("a row opens its definition with the examples and the curator's note", async ({ page }) => {
    await open(page, "questions-maprulesview--ready");
    await expect(page.getByRole("heading", { name: "Matching" })).toBeVisible();
    await press(page.getByRole("button", { name: /Matching/ }).first());
    await expect(page.getByText("Natural history museum")).toBeVisible();
    await expect(page.getByText("Museum shop on its own")).toBeVisible();
    await expect(page.getByText(/Checked against the city/)).toBeVisible();
    await press(page.getByRole("button", { name: "Show on map" }));
    await expect(page.getByTestId("shown")).toHaveText(
      said("definition-matching"),
    );
  });

  test("loading, offline and outdated say so", async ({ page }) => {
    await open(page, "questions-maprulesview--states");
    await expect(page.getByText("Read from this device. You are offline."))
      .toBeVisible();
    await expect(page.getByText("This room uses an older map")).toBeVisible();
    await expect(page.getByText("No rules yet")).toBeVisible();
  });
});

test.describe("Tiles and parts", () => {
  test("a disabled tile keeps its reason; a finished one says so", async ({ page }) => {
    await open(page, "questions-questioncategorytile--states");
    await expect(
      page.getByRole("button", { name: /Thermometer.*Spotty Memory locks/ }),
    ).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await expect(page.getByRole("button", { name: /Photo.*All asked/ }))
      .toHaveAttribute(
        "aria-disabled",
        "true",
      );
    await expect(page.getByRole("button", { name: /Measuring/ }))
      .toHaveAttribute("aria-pressed", "true");
  });
});

test.describe("QuestionCategoryTile", () => {
  test("the press and hover layers are gone after a click", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    for (const look of ["web", "ios", "android"] as const) {
      await open(page, "questions-questioncatalog--default", { look });
      const tile = page.getByRole("button", { name: /Matching\W+Draw/ });
      await tile.click();
      // The tile is selected (frame and aria-pressed), but not grey.
      await expect(tile).toHaveAttribute("aria-pressed", "true");
      await page.mouse.move(2, 2);
      await expect(tile).not.toHaveAttribute("data-held", "true");
      await expect
        .poll(() =>
          tile.evaluate((el) =>
            Number(
              getComputedStyle(el.querySelector(".wp-state-overlay")!).opacity,
            )
          )
        )
        .toBe(0);
    }
  });
});
