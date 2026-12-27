import { expect, type Locator, type Page, test } from "@playwright/test";
import type { GalleryGlobals } from "../src/globals.ts";
import { openStory } from "./stories.ts";

// Interaction tests for the scoring and results components (DS-12). They check
// the order and the content of the breakdown against the rules' formula, what
// each side may see before the reveal, the correction, and the run-end
// motion in full and in reduced motion. The default project setting is reduced
// motion, so the tests of the full motion switch it on for their page.

const DESKTOP = [800, 1000] as const;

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
/** A pattern for `text` that ignores the isolation marks. */
const rx = (text: string, anchored = false): RegExp =>
  new RegExp(
    `${anchored ? `^${ISOLATES}` : ""}${[...text].map(escape).join(ISOLATES)}${
      anchored ? `${ISOLATES}$` : ""
    }`,
  );

/** Presses a button with the keyboard, which works in every engine. */
async function press(button: Locator): Promise<void> {
  await button.focus();
  await button.press("Enter");
}

const ORDER = [
  "hiderClock",
  "seventhSeal",
  "base",
  "handFixed",
  "handPct",
  "duplicate",
  "tinyMultiplier",
  "handBonus",
  "awards",
  "total",
];

const terms = (page: Page) => page.locator("tr.term");

test.describe("ScoreBreakdown", () => {
  test("shows the terms of the formula in the rules' order, as a table", async ({ page }) => {
    await open(page, "results-scorebreakdown--default");
    const table = page.getByRole("table", { name: "Score breakdown" });
    await expect(table).toBeVisible();
    // Header cells and a row header on every row.
    await expect(table.getByRole("columnheader")).toHaveCount(2);
    await expect(terms(page)).toHaveCount(ORDER.length);
    expect(
      await terms(page).evaluateAll((rows) =>
        rows.map((r) => r.getAttribute("data-term"))
      ),
    ).toEqual(ORDER);
    const rowHeaders = await table.getByRole("rowheader").count();
    expect(rowHeaders).toBeGreaterThanOrEqual(ORDER.length);

    const total = terms(page).last();
    await expect(total).toContainText("4:41:30");
    // A screen reader hears the total in words, not as digits.
    await expect(total).toContainText(/4 hours.*41 minutes.*30 seconds/);
    await expect(terms(page).nth(2)).toContainText("3:10:00");
    await expect(page.locator("tr.term[data-term=tinyMultiplier]"))
      .toContainText("×1.5");
    // The pauses that were not counted are listed under the hiding time.
    await expect(page.locator("tr.line[data-of=hiderClock]").first())
      .toContainText("2 pauses not counted");
  });

  test("a seeker before the reveal gets the public part and no hand", async ({ page }) => {
    await open(page, "results-scorebreakdown--seeker-before-reveal");
    const order = await terms(page).evaluateAll((rows) =>
      rows.map((r) => r.getAttribute("data-term"))
    );
    expect(order).toEqual([
      "hiderClock",
      "seventhSeal",
      "base",
      "handBonus",
      "awards",
      "total",
    ]);
    await expect(page.locator("tr.term[data-term=handBonus]")).toContainText(
      "Hidden until the reveal",
    );
    await expect(page.locator("tr.term[data-term=total] th")).toHaveText(
      "So far",
    );
    await expect(terms(page).last()).toContainText("3:22:00");
    // Nothing of the hand is in the page: no card, no hand total, no final total.
    const text = await page.locator("body").innerText();
    for (
      const secret of [
        "Time Bonus",
        "Duplicate",
        "1:19:30",
        "4:41:30",
        "0:19:00",
        "×1.5",
      ]
    ) {
      expect(text).not.toContain(secret);
    }
    await expect(page.locator("tr.line[data-of=handFixed]")).toHaveCount(0);
  });

  test("after the reveal the seeker sees the whole score", async ({ page }) => {
    await open(page, "results-scorebreakdown--seeker-after-reveal");
    expect(
      await terms(page).evaluateAll((rows) =>
        rows.map((r) => r.getAttribute("data-term"))
      ),
    ).toEqual(ORDER);
    await expect(terms(page).last()).toContainText("4:41:30");
  });

  test("a correction says what each changed term was", async ({ page }) => {
    await open(page, "results-scorebreakdown--corrected");
    const changed = page.locator("tr.term[data-changed]");
    await expect(changed.first()).toContainText(rx("Was 2:10:00"));
    await expect(page.locator("tr.term[data-term=total]")).toContainText(
      "5:02:00",
    );
    await expect(page.locator("tr.term[data-term=total]")).toContainText(
      rx("Was 4:41:30"),
    );
    await expect(page.locator("tr.term[data-term=awards]")).toContainText(
      rx("Was 0:12:00"),
    );
    // Terms that did not change say nothing.
    await expect(page.locator("tr.term[data-term=handFixed]")).not
      .toContainText("Was");
    await expect(page.locator("tr.term[data-term=seventhSeal]")).not
      .toContainText("Was");
  });

  test("every term is listed, zero ones included, when asked for", async ({ page }) => {
    await open(page, "results-scorebreakdown--all-terms");
    expect(
      await terms(page).evaluateAll((rows) =>
        rows.map((r) => r.getAttribute("data-term"))
      ),
    ).toEqual(ORDER);
  });
});

test.describe("RunSummary", () => {
  test("a seeker before the reveal sees a partial total and no spot", async ({ page }) => {
    await open(page, "results-runsummary--seeker-before-reveal");
    const summary = page.getByRole("region", { name: /so far/ });
    await expect(summary).toBeVisible();
    await expect(summary.getByRole("heading", { level: 2 })).toHaveText(
      "Score so far",
    );
    await expect(summary.locator("tr.term[data-term=handBonus]")).toContainText(
      "Hidden until the reveal",
    );
    await expect(summary).toContainText("Hiding team");
  });

  test("a rescored run shows the old and the new total", async ({ page }) => {
    await open(page, "results-runsummary--corrected");
    const banner = page.getByRole("status").filter({
      hasText: "Score corrected",
    });
    await expect(banner).toContainText(
      rx("Was 4:41:30, now 5:02:00. 0:20:30 more."),
    );
    await expect(page.getByText("Corrected", { exact: true })).toBeVisible();
  });

  test("the other endings are named, and a run that did not hide scores nothing", async ({ page }) => {
    await open(page, "results-runsummary--endings");
    await expect(page.locator("section[data-ending=sniped]")).toContainText(
      "The hider clock stopped when the Sniper photo was taken.",
    );
    await expect(page.locator("section[data-ending=hardOut]")).toContainText(
      "scored as found at the hard-out",
    );
    const none = page.locator("section[data-ending=didNotHide]");
    await expect(none).toContainText("This run scored nothing.");
    await expect(none.locator("tr.term")).toHaveCount(2);
    await expect(none.locator("tr.term[data-term=total]")).toContainText(
      "0:00:00",
    );
  });
});

test.describe("The run-end motion", () => {
  test("slams in, cuts the rows in one by one and counts the total up", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await open(page, "results-runsummary--interactive");
    const summary = page.locator("section[data-ending=found]");
    await expect(summary).toHaveAttribute("data-celebration", "playing");
    const band = summary.locator(".band");
    expect(await band.evaluate((el) => getComputedStyle(el).animationName))
      .toMatch(/slam$/);
    // The count has not started: the total is at zero, and says the final value to a screen reader.
    const count = summary.locator(".count");
    await expect(count).toHaveAttribute("data-state", "waiting");
    await expect(count.locator("[aria-hidden=true]")).toContainText("0:00:00");
    await expect(count).toContainText(/4 hours.*41 minutes.*30 seconds/);
    // The rows are hidden until their turn.
    await expect(summary.locator("tr.term[data-term=awards]")).toBeHidden();

    await expect(summary).toHaveAttribute("data-celebration", "done", {
      timeout: 8000,
    });
    await expect(count).toHaveAttribute("data-state", "done");
    await expect(count.locator("[aria-hidden=true]")).toContainText("4:41:30");
    await expect(summary.locator("tr.term[data-term=awards]")).toBeVisible();
    // Every row ends visible (a forwards-filled visibility once left some
    // hidden in Chromium).
    const hidden = await summary.locator("tr").evaluateAll((rows) =>
      rows.filter((r) => getComputedStyle(r).visibility === "hidden").length
    );
    expect(hidden).toBe(0);

    // Again.
    await press(page.getByRole("button", { name: "Play again" }));
    await expect(page.locator("section[data-ending=found]")).toHaveAttribute(
      "data-celebration",
      "playing",
    );
  });

  test("with reduced motion the final state is there at once", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await open(page, "results-runsummary--interactive");
    const summary = page.locator("section[data-ending=found]");
    await expect(summary).toHaveAttribute("data-celebration", "done");
    await expect(summary.locator(".count [aria-hidden=true]")).toContainText(
      "4:41:30",
    );
    await expect(summary.locator("tr.term[data-term=awards]")).toBeVisible();
    const style = await summary.locator(".band").evaluate((el) =>
      getComputedStyle(el).animationName
    );
    expect(style).toBe("none");
    const row = await summary.locator("tr.term").first().evaluate((el) =>
      getComputedStyle(el).animationName
    );
    expect(row).toBe("none");
  });

  test("a total counts up on its own and ends on the exact value", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await open(page, "results-celebration--count-up");
    await expect(page.locator(".count")).toHaveAttribute("data-state", "done", {
      timeout: 4000,
    });
    await expect(page.locator(".count [aria-hidden=true]")).toContainText(
      "4:41:30",
    );
  });

  test("a count held with play off stays at zero", async ({ page }) => {
    await open(page, "results-celebration--count-up-waiting");
    await expect(page.locator(".count")).toHaveAttribute(
      "data-state",
      "waiting",
    );
    await expect(page.locator(".count [aria-hidden=true]")).toContainText(
      "0:00:00",
    );
  });
});

test.describe("RunTimeline", () => {
  const entries = (page: Page) => page.locator("li.entry");

  test("a seeker gets no hider events before the reveal, and the reveal opens them", async ({ page }) => {
    await open(page, "results-runtimeline--interactive");
    const frame = page.getByTestId("timeline");
    await expect(frame).toHaveAttribute("data-viewer", "seeker");
    await expect(entries(page).first()).toContainText("Hiding period started");
    await expect(frame).not.toContainText("Hiding station");
    await expect(frame).not.toContainText("Run scored");
    await expect(frame).toContainText("Hider events show up after the reveal.");
    await expect(frame).toContainText("Paused for 6 minutes");

    await press(page.getByRole("button", { name: "Reveal the run" }));
    await expect(frame).toHaveAttribute("data-revealed", "true");
    const station = entries(page).filter({ hasText: "Hiding station" });
    await expect(station).toHaveCount(1);
    await expect(station).toContainText("Made public at the reveal");
    await expect(frame).toContainText("Run scored");
    await expect(frame).not.toContainText(
      "Hider events show up after the reveal.",
    );
  });

  test("the hider's side sees its own events as they happened", async ({ page }) => {
    await open(page, "results-runtimeline--interactive");
    await press(page.getByRole("button", { name: "Show as the hider" }));
    const frame = page.getByTestId("timeline");
    await expect(frame).toHaveAttribute("data-viewer", "hider");
    const station = entries(page).filter({ hasText: "Hiding station" });
    await expect(station).toHaveCount(1);
    await expect(station).not.toContainText("Made public at the reveal");
    await expect(frame).not.toContainText(
      "Hider events show up after the reveal.",
    );
  });

  test("every kind of entry has a name and one time of day", async ({ page }) => {
    await open(page, "results-runtimeline--kinds");
    await expect(entries(page).nth(2)).toContainText(
      /Radar.*: .*Question asked/,
    );
    await expect(entries(page).nth(2)).toContainText(/9:34/);
    await expect(entries(page).nth(2)).not.toContainText("+0:34:00");
    await expect(entries(page).nth(2)).not.toContainText("into the run");
    await expect(page.locator("li.entry[data-kind=move]")).toContainText(
      "Move window, 10 minutes",
    );
    await expect(page.locator("li.entry[data-kind=paused]").last())
      .toContainText("Still going");
    await expect(page.locator("li.entry[data-kind=rescored]")).toContainText(
      "Score corrected",
    );
  });

  test("an empty run says so", async ({ page }) => {
    await open(page, "results-runtimeline--empty");
    await expect(page.getByText("Nothing has happened in this run yet."))
      .toBeVisible();
  });
});

test.describe("ScoreBoard", () => {
  const rows = (page: Page) => page.locator("li.row");

  test("ranks the teams and crowns the winner at the end of the game", async ({ page }) => {
    await open(page, "results-scoreboard--game-ended");
    await expect(rows(page).first()).toHaveAttribute("data-rank", "1");
    await expect(rows(page).first()).toContainText("Winner");
    await expect(rows(page).first()).toHaveAttribute("data-winner", "true");
    await expect(rows(page).first()).toContainText("4:41");
    await expect(page.getByText("Winner", { exact: true })).toHaveCount(1);
    await expect(rows(page).first()).toContainText("Rank 1");
  });

  test("a run in progress shows its public part, and the hand bonus only to the hider", async ({ page }) => {
    await open(page, "results-scoreboard--mid-game");
    const running = page.locator("li.row[data-running]");
    await expect(running).toContainText("In progress");
    await expect(running).toContainText(rx("1:12:00 so far"));
    await expect(page.getByText("Winner")).toHaveCount(0);
    await expect(page.getByText("in hand")).toHaveCount(0);

    await open(page, "results-scoreboard--hider-side");
    await expect(page.locator("li.row[data-running]")).toContainText(
      rx("0:18:00 in hand"),
    );
  });

  test("a tie is broken by the second run and says so, with seconds", async ({ page }) => {
    await open(page, "results-scoreboard--tie-broken");
    await expect(rows(page).nth(0)).toContainText(
      rx("Tied on best run, second run 2:00:00"),
    );
    await expect(rows(page).nth(1)).toContainText(
      rx("Tied on best run, second run 1:35:00"),
    );
    await expect(rows(page).nth(0)).toContainText("4:41:30");
    await expect(rows(page).nth(0)).toHaveAttribute("data-winner", "true");
    await expect(rows(page).nth(1)).not.toHaveAttribute("data-winner", "true");
  });

  test("equal runs share the win", async ({ page }) => {
    await open(page, "results-scoreboard--shared-win");
    await expect(page.getByText("Shared win", { exact: true })).toHaveCount(2);
    await expect(page.getByText("Tied", { exact: true })).toHaveCount(2);
    await expect(rows(page).nth(0)).toHaveAttribute("data-rank", "1");
    await expect(rows(page).nth(1)).toHaveAttribute("data-rank", "1");
    await expect(rows(page).nth(2)).toHaveAttribute("data-rank", "3");
  });
});
