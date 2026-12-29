import { expect, type Locator, type Page, test } from "@playwright/test";
import type { GalleryGlobals } from "../src/globals.ts";
import { openStory } from "./stories.ts";

// Interaction tests for handling a cast curse (SCR-13): what the seekers do to
// clear it, the hider's verdict, and the new kinds of casting cost. Every
// story is a pretend server: nothing waits on a real timer.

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

// Messages isolate their parameters for bidirectional text, so a text that
// holds a parameter has invisible marks around it. These patterns skip them.
const ISOLATES = "[\\u2066-\\u2069]*";
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const rx = (text: string, anchored = true): RegExp =>
  new RegExp(
    `${anchored ? `^${ISOLATES}` : ""}${[...text].map(escape).join(ISOLATES)}${
      anchored ? `${ISOLATES}$` : ""
    }`,
  );

/** The text a story harness shows for the test. */
const readout = (page: Page, id: string): Locator => page.getByTestId(id);

/** A button that is disabled with a reason, which keeps it focusable. */
const off = (button: Locator) =>
  expect(button).toHaveAttribute("aria-disabled", "true");
const on = (button: Locator) =>
  expect(button).not.toHaveAttribute("aria-disabled", "true");

const button = (page: Page | Locator, name: string | RegExp, exact = true) =>
  page.getByRole("button", { name, exact: typeof name === "string" && exact });

/** The claim button; its accessible name carries the reason it is off. */
const claim = (page: Page) => button(page, /^Mark curse cleared/);

async function addPhoto(page: Page): Promise<void> {
  await button(page, "Take photo").click();
}

test.describe("CurseHandling", () => {
  test("the claim stays off until a photo is added and its upload is done", async ({ page }) => {
    await open(page, "curses-cursehandling--gate-with-photo");
    const send = claim(page);
    await off(send);
    await expect(send).toHaveAccessibleName(/Add a photo or video first\./);
    await expect(readout(page, "handling")).toHaveText(rx("none"));

    await addPhoto(page);
    await expect(page.getByText("Uploading", { exact: true })).toBeVisible();
    await off(send);
    await expect(send).toHaveAccessibleName(/Wait for the uploads to finish\./);

    // A failed upload keeps it off as well, until it is tried again and sent.
    await button(page, "Connection fails").click();
    await off(send);
    await button(page, "Try again").click();
    await button(page, "Server accepts").click();
    await expect(page.getByText("Sent", { exact: true })).toBeVisible();
    await on(send);

    await send.click();
    await expect(readout(page, "handling")).toHaveText(rx("claim"));
    await expect(page.getByText("Sent. The hider confirms or disputes."))
      .toBeVisible();
    await expect(claim(page)).toHaveCount(0);
  });

  test("a stay has to start and end before the claim can go", async ({ page }) => {
    await open(page, "curses-cursehandling--dwell");
    const send = claim(page);
    await off(send);
    await expect(send).toHaveAccessibleName(/Start the stay first\./);

    await button(page, "Start the stay").click();
    await expect(readout(page, "handling")).toHaveText(rx("dwell"));
    await expect(button(page, "Start the stay")).toHaveCount(0);
    await expect(page.getByText("Stay for", { exact: true })).toBeVisible();
    await expect(send).toHaveAccessibleName(/Stay for the full time first\./);

    // The server says the stay is met: only the photo is missing now.
    await button(page, "Server answers").click();
    await expect(page.getByText("Stay for", { exact: true })).toHaveCount(0);
    await expect(send).toHaveAccessibleName(/Add a photo or video first\./);
    await addPhoto(page);
    await button(page, "Server accepts").click();
    await on(send);
  });

  test("hangman: each loss is logged, and the last one starts the final wait", async ({ page }) => {
    await open(page, "curses-cursehandling--hangman");
    await expect(page.getByText("Games lost: 1 of 3")).toBeVisible();
    const lost = button(page, "We lost a game");
    await lost.click();
    await expect(page.getByText("Games lost: 2 of 3")).toBeVisible();
    await lost.click();
    await expect(page.getByText("Games lost: 3 of 3")).toBeVisible();
    await expect(readout(page, "handling")).toHaveText(rx("lost,lost"));
    await expect(
      page.getByText(
        "That was the last loss. The curse clears when the wait ends.",
      ),
    ).toBeVisible();
    await expect(page.getByText("Clears in", { exact: true })).toBeVisible();
    await expect(lost).toHaveCount(0);
    await expect(claim(page)).toHaveCount(0);
  });

  test("a constraint with a photo is declared done only after the photo is sent", async ({ page }) => {
    await open(page, "curses-cursehandling--constraint-with-photo");
    const declare = button(page, /^Declare it done/);
    await off(declare);
    await expect(declare).toHaveAccessibleName(/Add a photo or video first\./);
    await addPhoto(page);
    await off(declare);
    await button(page, "Server accepts").click();
    await on(declare);
    await declare.click();
    await expect(readout(page, "handling")).toHaveText(rx("satisfy"));
    await expect(page.getByText("Done for the next question.")).toBeVisible();
  });

  test("a constraint with no evidence can be declared at once", async ({ page }) => {
    await open(page, "curses-cursehandling--constraint");
    const declare = button(page, "Declare it done");
    await on(declare);
    await declare.click();
    await expect(readout(page, "handling")).toHaveText(rx("satisfy"));
  });

  test("the watch report is a hold: one press does not send it", async ({ page }) => {
    await open(page, "curses-cursehandling--watch-report");
    await expect(
      page.getByText(rx("A lemon fell. The hider gains 10 minutes.", false)),
    )
      .toBeVisible();
    const report = button(page, "Report it");
    await report.focus();
    // A press sends nothing; the keyboard holds, and the hold confirms.
    await page.keyboard.press("Enter");
    await expect(readout(page, "handling")).toHaveText(rx("none"));
    await page.keyboard.down("Enter");
    await expect(readout(page, "handling")).toHaveText(rx("watch"));
    await page.keyboard.up("Enter");
  });

  test("a doorway needs a name before its wait can start", async ({ page }) => {
    await open(page, "curses-cursehandling--doorways");
    const start = button(page, /^Start this doorway's wait/);
    await off(start);
    await expect(start).toHaveAccessibleName(/Name the doorway first\./);
    await page.getByLabel("Doorway").fill("Pret entrance");
    await on(start);
    await start.click();
    await expect(readout(page, "handling")).toHaveText(
      rx("doorway:Pret entrance"),
    );
    await expect(page.getByLabel("Doorway")).toHaveValue("");
    await off(start);
  });

  test("Spotty Memory: the mapping needs one category on each face, and rolls are owed", async ({ page }) => {
    await open(page, "curses-cursehandling--spotty-memory");
    await expect(page.getByText("No category is disabled yet.")).toBeVisible();
    await expect(page.getByText("Roll the die 2 times before you ask."))
      .toBeVisible();
    await page.getByText("Which face disables which category").click();

    const save = button(page, /^Save/);
    await on(save);
    // A category on two faces cannot be saved.
    await page.getByLabel("Face 2").selectOption("matching");
    await off(save);
    await expect(save).toHaveAccessibleName(/Each category goes on one face\./);
    // Swapping the first two puts each category on one face again.
    await page.getByLabel("Face 1").selectOption("measuring");
    await on(save);
    await save.click();
    await expect(readout(page, "handling")).toHaveText(
      rx("mapping:measuring/matching/radar/thermometer/photo/tentacle"),
    );

    // A roll disables the category of its face, and one roll is left.
    await button(page, "Roll for me").click();
    await expect(readout(page, "handling")).toHaveText(
      rx(
        "mapping:measuring/matching/radar/thermometer/photo/tentacle,roll:app",
      ),
    );
    await expect(page.getByText(rx("Radar is disabled.", false))).toBeVisible();
    await expect(page.getByText("Roll the die before you ask.")).toBeVisible();
    // The mapping is fixed once the die was rolled.
    await expect(page.getByText("Which face disables which category"))
      .toHaveCount(0);
  });

  test("a forced action is reported once", async ({ page }) => {
    await open(page, "curses-cursehandling--forced-action");
    await expect(page.getByText("Take the next train back the way you came."))
      .toBeVisible();
    await button(page, "We did it").click();
    await expect(readout(page, "handling")).toHaveText(rx("forced"));
    await expect(button(page, "We did it")).toHaveCount(0);
  });

  test("a refused action is said once, and an action in flight says it is not delivered", async ({ page }) => {
    await open(page, "curses-cursehandling--refused");
    await expect(page.getByText("Not accepted", { exact: true })).toBeVisible();
    await expect(page.getByText("A claim is already open.")).toBeVisible();
    await open(page, "curses-cursehandling--not-delivered");
    await expect(
      page.getByText("Not delivered yet. It goes when you have a connection."),
    ).toBeVisible();
  });

  test("offline: a photo waits in the queue", async ({ page }) => {
    await open(page, "curses-cursehandling--offline");
    await expect(page.getByText("Uploads wait until you are back online."))
      .toBeVisible();
    await addPhoto(page);
    await expect(page.getByText("Waiting for a connection")).toBeVisible();
    await off(claim(page));
  });

  test("a claim that was sent shows no evidence form", async ({ page }) => {
    await open(page, "curses-cursehandling--claimed");
    await expect(page.getByText("Sent. The hider confirms or disputes."))
      .toBeVisible();
    await expect(button(page, "Take photo")).toHaveCount(0);
  });
});

test.describe("CurseReview", () => {
  test("the hider sees the photos and confirms", async ({ page }) => {
    await open(page, "curses-cursereview--with-photos");
    await expect(page.getByText("The seekers say it is cleared")).toBeVisible();
    await expect(
      page.getByRole("img", { name: "A parked car with a price tag" }),
    )
      .toHaveCount(2);
    await button(page, "Looks good").click();
    await expect(readout(page, "review")).toHaveText(rx("confirm"));
  });

  test("the hider can dispute", async ({ page }) => {
    await open(page, "curses-cursereview--with-photos");
    await button(page, "Dispute").click();
    await expect(readout(page, "review")).toHaveText(rx("dispute"));
  });

  test("the claim stands by itself when the timer runs out, and the timer is shown", async ({ page }) => {
    await open(page, "curses-cursereview--auto-confirm-timer");
    await expect(page.getByText("Hider confirms in", { exact: true }))
      .toBeVisible();
    await expect(page.getByText(/20:00/)).toBeVisible();
  });

  test("a claim with nothing attached says so", async ({ page }) => {
    await open(page, "curses-cursereview--no-evidence");
    await expect(page.getByText("No evidence came with it.")).toBeVisible();
  });

  test("while the verdict is on its way both buttons are off", async ({ page }) => {
    await open(page, "curses-cursereview--sending");
    await expect(button(page, "Looks good")).toBeDisabled();
    await expect(button(page, "Dispute")).toBeDisabled();
    await expect(
      page.getByText("Not delivered yet. It goes when you have a connection."),
    ).toBeVisible();
  });
});

test.describe("CurseCastFlow, costs", () => {
  const dialog = (page: Page) => page.getByRole("dialog");
  const next = (flow: Locator) =>
    flow.getByRole("button", { name: /^Next( |$)/ });

  test("a note cost can move on at once and says what the app checks", async ({ page }) => {
    await open(page, "curses-cursecastflow--note-cost");
    const flow = dialog(page);
    await expect(
      flow.getByText("The app checks where the seekers are when you cast."),
    )
      .toBeVisible();
    await expect(
      flow.getByText("The seekers' next question gives you no cards."),
    )
      .toBeVisible();
    await on(next(flow));
  });

  test("a die the app rolls at the cast needs no result; rolling another way does", async ({ page }) => {
    await open(page, "curses-cursecastflow--dice-rolled-at-the-cast");
    const flow = dialog(page);
    await expect(flow.getByText("The app rolls the die when you cast."))
      .toBeVisible();
    await expect(
      flow.getByText(
        rx("On 1 the curse has no effect and the card is gone.", false),
      ),
    )
      .toBeVisible();
    await on(next(flow));
    await flow.getByRole("button", { name: "Roll another way" }).click();
    await expect(flow.getByText("The app rolls the die when you cast."))
      .toHaveCount(0);
    await off(next(flow));
    await flow.getByRole("button", { name: "Roll for me" }).click();
    await on(next(flow));
  });

  test("a timed cost has to be started, then needs its photo", async ({ page }) => {
    await open(page, "curses-cursecastflow--timed-physical-cost");
    const flow = dialog(page);
    await expect(
      flow.getByText(
        "You have 15 minutes once you start. The clock stops with a pause.",
      ),
    ).toBeVisible();
    await expect(flow.locator("input[type=file]")).toHaveCount(0);
    await off(next(flow));
    await expect(next(flow)).toHaveAccessibleName(/Start the clock first\./);

    await flow.getByRole("button", { name: "Start", exact: true }).click();
    await expect(flow.getByText("Time to build", { exact: true }))
      .toBeVisible();
    await expect(flow.getByText(/15:00/)).toBeVisible();
    await expect(flow.getByRole("button", { name: "Start", exact: true }))
      .toHaveCount(0);
    await off(next(flow));

    await flow.locator("input[type=file]").first().setInputFiles({
      name: "photo.png",
      mimeType: "image/png",
      buffer: Buffer.from("not an image"),
    });
    await expect(flow.getByText("Sent", { exact: true })).toBeVisible();
    await on(next(flow));
  });

  test("a timed cost that casts at once says that it cannot be undone", async ({ page }) => {
    await open(page, "curses-cursecastflow--timed-cost-cast-at-once");
    await expect(
      dialog(page).getByText(
        "Once you start, you cast as soon as you are done. You cannot go back.",
      ),
    ).toBeVisible();
  });

  test("a cast the server turned down says why and nothing was spent", async ({ page }) => {
    await open(page, "curses-cursecastflow--cast-refused");
    const flow = dialog(page);
    await expect(flow.getByText("Not cast", { exact: true })).toBeVisible();
    await expect(flow.getByText("Another curse is blocking questions."))
      .toBeVisible();
  });
});
