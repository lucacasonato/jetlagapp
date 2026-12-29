import { expect, type Locator, type Page, test } from "@playwright/test";
import type { GalleryGlobals } from "../src/globals.ts";
import { openStory } from "./stories.ts";

// Interaction tests for corrections, disputes and the audit log (SCR-15): the
// requests and what the viewer can do to each, the sheet that asks for a
// correction, and the log. Every story is a pretend server: nothing waits on a
// real timer.

const DESKTOP = [800, 900] as const;
const PHONE = [390, 844] as const;

async function open(
  page: Page,
  id: string,
  globals: Partial<GalleryGlobals> = {},
  viewport: readonly [number, number] = DESKTOP,
): Promise<void> {
  await openStory(
    page,
    { id, title: id, name: id },
    { name: id, globals: { look: "web", ...globals }, viewport },
  );
}

// Messages isolate their parameters for bidirectional text, so a text that
// holds a parameter has invisible marks around it. These patterns skip them.
const ISOLATES = "[\\u2066-\\u2069]*";
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const rx = (text: string): RegExp =>
  new RegExp(
    `^${ISOLATES}${[...text].map(escape).join(ISOLATES)}${ISOLATES}$`,
  );

/** Text with a parameter in it, as a pattern: it starts with, and may hold, the marks. */
const has = (text: string): RegExp =>
  new RegExp([...text].map(escape).join(ISOLATES));
/** An accessible name that starts with the text. */
const starts = (text: string): RegExp =>
  new RegExp(`^${ISOLATES}${[...text].map(escape).join(ISOLATES)}`);

const readout = (page: Page, id: string): Locator => page.getByTestId(id);
const button = (page: Page | Locator, name: string | RegExp) =>
  page.getByRole("button", { name, exact: typeof name === "string" });
const off = (control: Locator) =>
  expect(control).toHaveAttribute("aria-disabled", "true");
const on = (control: Locator) =>
  expect(control).not.toHaveAttribute("aria-disabled", "true");

/** A hold, the way the keyboard does it. */
async function hold(page: Page, control: Locator): Promise<void> {
  await control.focus();
  await page.keyboard.down("Enter");
  await page.waitForTimeout(900);
  await page.keyboard.up("Enter");
}

const request = (page: Page, id: string) =>
  page.locator(`[data-testid=correction][data-correction=${id}]`);

test.describe("CorrectionsPanel", () => {
  test("a request waits on the viewer: approving applies it and moves it to the decided", async ({ page }) => {
    await open(page, "corrections-correctionspanel--open");
    const card = request(page, "correction-1");
    await expect(card).toHaveAttribute("data-status", "proposed");
    await expect(card.getByText("Hider team 1 of 1")).toBeVisible();
    await expect(card.getByText("Seekers 0 of 1")).toBeVisible();
    await expect(
      card.getByText(has("Reason: Our pause reached the server late.")),
    )
      .toBeVisible();
    await expect(page.getByTestId("corrections")).toHaveAttribute(
      "data-waiting",
      "1",
    );

    await button(card, "Approve").click();
    await expect(readout(page, "corrections-log")).toHaveText(
      rx("approve:correction-1"),
    );
    await expect(card).toHaveAttribute("data-status", "applied");
    await expect(page.getByTestId("corrections-open")).toHaveCount(0);
    await expect(page.getByTestId("corrections-closed").getByText("Applied"))
      .toBeVisible();
    await expect(page.getByTestId("correction-override")).toHaveCount(0);
  });

  test("rejecting closes it as rejected", async ({ page }) => {
    await open(page, "corrections-correctionspanel--open");
    const card = request(page, "correction-1");
    await button(card, "Reject").click();
    await expect(card).toHaveAttribute("data-status", "rejected");
    await expect(readout(page, "corrections-log")).toHaveText(
      rx("reject:correction-1"),
    );
  });

  test("the viewer's own request can only be withdrawn", async ({ page }) => {
    await open(page, "corrections-correctionspanel--mine");
    const card = request(page, "correction-2");
    await expect(button(card, "Approve")).toHaveCount(0);
    await expect(card.getByText("You approved. The others still have to."))
      .toBeVisible();
    await button(card, "Withdraw").click();
    await expect(card).toHaveAttribute("data-status", "rejected");
  });

  test("the host's override is a hold, and the request says the host applied it", async ({ page }) => {
    await open(page, "corrections-correctionspanel--host-override");
    const card = request(page, "correction-3");
    const override = button(card, /^Override as host/);
    await expect(override).toBeVisible();

    // A press decides nothing.
    await override.focus();
    await page.keyboard.press("Enter");
    await expect(readout(page, "corrections-log")).toHaveText(rx("none"));
    await expect(card).toHaveAttribute("data-status", "proposed");

    await hold(page, override);
    await expect(readout(page, "corrections-log")).toHaveText(
      rx("override:correction-3"),
    );
    await expect(card).toHaveAttribute("data-status", "applied");
    await expect(card.getByText("Host override")).toBeVisible();
  });

  test("before the override opens the host sees when it will", async ({ page }) => {
    await open(page, "corrections-correctionspanel--override-later");
    const card = request(page, "correction-3");
    await expect(button(card, /^Override as host/)).toHaveCount(0);
    await expect(card.getByText(/The host can override at/)).toBeVisible();
  });

  test("what was decided stays: applied, applied by the host, rejected and a settled dispute", async ({ page }) => {
    await open(page, "corrections-correctionspanel--closed");
    const closed = page.getByTestId("corrections-closed");
    await expect(closed.getByTestId("correction")).toHaveCount(3);
    await expect(closed.getByText("Host override")).toHaveCount(1);
    await expect(closed.getByText("Rejected")).toBeVisible();
    await expect(closed.getByTestId("dispute")).toHaveAttribute(
      "data-status",
      "overturned",
    );
    // Nothing closed can be decided again.
    await expect(button(closed, "Approve")).toHaveCount(0);
    await expect(page.getByTestId("corrections-open")).toHaveCount(0);
  });

  test("a dispute decides nothing: it leads to a request, or it is withdrawn", async ({ page }) => {
    await open(page, "corrections-correctionspanel--open");
    const dispute = page.getByTestId("dispute");
    await expect(dispute).toHaveAttribute("data-status", "open");
    await button(dispute, "Propose a fix").click();
    await expect(readout(page, "corrections-log")).toHaveText(
      rx("propose:dispute-1"),
    );
    await button(dispute, "Withdraw dispute").click();
    await expect(dispute).toHaveAttribute("data-status", "withdrawn");
    await expect(button(dispute, "Withdraw dispute")).toHaveCount(0);
  });

  test("nothing asked yet, and the audit log is one row away", async ({ page }) => {
    await open(page, "corrections-correctionspanel--empty");
    await expect(page.getByText("No corrections.")).toBeVisible();
    await button(page.getByTestId("audit-link"), /^Audit log/).click();
    await expect(readout(page, "corrections-log")).toHaveText(rx("audit"));
  });

  test("a request on its way says so, and one the rules turned down can be dismissed", async ({ page }) => {
    await open(page, "corrections-correctionspanel--sending");
    await expect(page.getByTestId("correction-sending")).toContainText(
      "Your request is on its way.",
    );

    await open(page, "corrections-correctionspanel--refused");
    const refused = page.getByTestId("correction-refused");
    await expect(refused).toContainText(
      "There is nothing left to change there.",
    );
    await button(refused, /^Dismiss/).click();
    await expect(page.getByTestId("correction-refused")).toHaveCount(0);
    await expect(readout(page, "corrections-log")).toHaveText(rx("dismiss"));
  });

  test("on a phone nothing overflows sideways", async ({ page }) => {
    await open(page, "corrections-correctionspanel--open", {}, PHONE);
    const overflow = await page.evaluate(() =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });
});

test.describe("CorrectionFlow", () => {
  const sheet = (page: Page) => page.getByTestId("correction-sheet");
  const next = (page: Page) => button(sheet(page), /^Next/);
  const send = (page: Page) => button(sheet(page), /^Send request/);

  test("three steps: the kind, which one and the new value, and why", async ({ page }) => {
    await open(page, "corrections-correctionflow--interactive");
    await expect(sheet(page)).toHaveAttribute("data-step", "kind");
    await off(next(page));
    await expect(next(page)).toHaveAccessibleName(/Choose what to change\./);

    await sheet(page).getByRole("radio", { name: /^Change an answer/ }).check();
    await on(next(page));
    await next(page).click();

    // Which question, and what it was changed to.
    await expect(sheet(page)).toHaveAttribute("data-step", "details");
    await off(next(page));
    await expect(next(page)).toHaveAccessibleName(/Choose one\./);
    await sheet(page).getByRole("radio", {
      name: starts("Is your station inside Zone 2?"),
    }).check();
    await off(next(page));
    await expect(next(page)).toHaveAccessibleName(/Choose the new answer\./);
    await sheet(page).getByRole("radio", { name: "No" }).check();
    await on(next(page));
    await next(page).click();

    // Why: nothing is sent without a reason.
    await expect(sheet(page)).toHaveAttribute("data-step", "reason");
    await expect(
      sheet(page).getByText(
        "Most of the hider team and one seeker must agree.",
      ),
    ).toBeVisible();
    await off(send(page));
    await expect(send(page)).toHaveAccessibleName(/Write a reason\./);
    await sheet(page).getByLabel("Reason").fill("  The station is in Zone 3. ");
    await on(send(page));
    await send(page).click();
    await expect(readout(page, "flow-log")).toHaveText(
      rx("fix_answer/q-1/no//credit/5/The station is in Zone 3."),
    );
    await expect(sheet(page)).toHaveCount(0);
  });

  test("a computed answer changes only when the location data was wrong", async ({ page }) => {
    await open(page, "corrections-correctionflow--interactive");
    await sheet(page).getByRole("radio", { name: /^Change an answer/ }).check();
    await next(page).click();
    await sheet(page).getByRole("radio", {
      name: starts("Are you closer to the lake than we are?"),
    }).check();
    await sheet(page).getByRole("radio", { name: "Further" }).check();
    await off(next(page));
    await expect(next(page)).toHaveAccessibleName(
      /A computed answer changes only when the location data was wrong\./,
    );
    await sheet(page).getByRole("checkbox", {
      name: /^The location data was wrong/,
    }).check();
    await on(next(page));
    await next(page).click();
    // Both sides decide a computed answer.
    await expect(sheet(page).getByText("Most of each side must agree."))
      .toBeVisible();
  });

  test("a kind with nothing to change is off, with the reason beside it", async ({ page }) => {
    await open(page, "corrections-correctionflow--interactive");
    const remove = sheet(page).getByRole("radio", {
      name: /^Remove a penalty/,
    });
    await expect(remove).toBeDisabled();
    await expect(sheet(page).getByText("Nothing to change here yet.").first())
      .toBeVisible();
  });

  test("time is added or taken off, by a length", async ({ page }) => {
    await open(page, "corrections-correctionflow--clock");
    await expect(sheet(page)).toHaveAttribute("data-step", "details");
    await sheet(page).getByRole("radio", { name: starts("Run 1, Team Blue") })
      .check();
    await sheet(page).getByText("Take time off").click();
    await expect(sheet(page).getByText("5 minutes")).toBeVisible();
    await sheet(page).getByRole("button", { name: /Increase.*Time/ }).click();
    await next(page).click();
    await sheet(page).getByLabel("Reason").fill("It was a long pause.");
    await send(page).click();
    await expect(readout(page, "flow-log")).toHaveText(
      rx("adjust_clock/run-1///debit/6/It was a long pause."),
    );
  });

  test("going back keeps what was chosen", async ({ page }) => {
    await open(page, "corrections-correctionflow--clock");
    await sheet(page).getByRole("radio", { name: starts("Run 1, Team Blue") })
      .check();
    await next(page).click();
    await expect(sheet(page)).toHaveAttribute("data-step", "reason");
    await button(sheet(page), /^Back/).click();
    await expect(sheet(page)).toHaveAttribute("data-step", "details");
    await expect(
      sheet(page).getByRole("radio", { name: starts("Run 1, Team Blue") }),
    ).toBeChecked();
  });

  test("offline the request waits for a connection, and a refusal is said on the sheet", async ({ page }) => {
    await open(page, "corrections-correctionflow--offline");
    await expect(sheet(page).getByText("No connection")).toBeVisible();
    await expect(
      sheet(page).getByText("The request goes out when you are back online."),
    ).toBeVisible();
    // It can still be sent: it goes out later.
    await on(send(page));

    await open(page, "corrections-correctionflow--refused");
    await expect(sheet(page).getByText("Not accepted")).toBeVisible();
    await expect(
      sheet(page).getByText("There is nothing left to change there."),
    )
      .toBeVisible();
  });
});

test.describe("AuditLog", () => {
  const entries = (page: Page) => page.getByTestId("audit-entry");

  test("every event is there, and a replaced answer stays, marked", async ({ page }) => {
    await open(page, "corrections-auditlog--log");
    await expect(entries(page)).toHaveCount(5);
    // Titles are words; the events' own names are not shown.
    await expect(page.getByText("QuestionAnswered")).toHaveCount(0);
    const answered = page.locator(
      "[data-testid=audit-entry][data-type=QuestionAnswered]",
    );
    await expect(answered).toHaveAttribute("data-superseded", "true");
    await expect(answered.getByText("Replaced", { exact: true })).toBeVisible();
    await expect(
      answered.getByText(has("Replaced by correction 4.")),
    )
      .toBeVisible();
    await expect(answered.getByText(has("Answer: Yes"))).toBeVisible();
  });

  test("a correction the viewer may not read is a notice with no contents", async ({ page }) => {
    await open(page, "corrections-auditlog--log");
    const notice = page.locator(
      "[data-testid=audit-entry][data-type=CorrectionProposed]",
    );
    await expect(notice.getByText("Notice only")).toBeVisible();
    await expect(notice.getByText("Correction proposed")).toBeVisible();
  });

  test("the filter keeps the corrections and the disputes", async ({ page }) => {
    await open(page, "corrections-auditlog--log");
    await page.getByRole("radiogroup").getByText("Corrections").click();
    await expect(entries(page)).toHaveCount(3);
    await expect(
      page.locator("[data-testid=audit-entry][data-group=play]"),
    ).toHaveCount(0);
    await page.getByRole("radiogroup").getByText("Everything").click();
    await expect(entries(page)).toHaveCount(5);
  });

  test("an empty log says so", async ({ page }) => {
    await open(page, "corrections-auditlog--empty");
    await expect(page.getByText("No events yet.")).toBeVisible();
  });
});
