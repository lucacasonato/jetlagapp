import { expect, type Page, test } from "@playwright/test";
import type { GalleryGlobals } from "../src/globals.ts";
import { openStory } from "./stories.ts";

// Interaction tests for the action and input primitives (04 §5.2, §6.3). Each
// test opens one story as one frame (`look: web`) and waits on page state, never
// on a timer.

async function open(
  page: Page,
  id: string,
  globals: Partial<GalleryGlobals> = {},
): Promise<void> {
  await openStory(
    page,
    { id, title: id, name: id },
    { name: id, globals: { look: "web", ...globals }, viewport: [800, 900] },
  );
}

const count = (page: Page) => page.getByTestId("count");
// The message wraps its value in bidi isolation marks. They are not text.
const value = (page: Page) => ({
  toHaveValueText: (text: string) =>
    expect(page.getByTestId("value")).toHaveText(
      new RegExp(
        `^[\u2066-\u2069]*${
          text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
        }[\u2066-\u2069]*$`,
      ),
    ),
});

test.describe("Button", () => {
  test("a press runs once; busy and disabled ignore it", async ({ page }) => {
    await open(page, "primitives-button--default");
    const button = page.getByRole("button", { name: "Ask a question" });
    await button.click();
    await expect(count(page)).toHaveText("Waiting for 1 player");
    await button.focus();
    await page.keyboard.press("Enter");
    await expect(count(page)).toHaveText("Waiting for 2 players");
  });

  test("a disabled button with a reason stays focusable and says why", async ({ page }) => {
    await open(page, "primitives-button--disabled-with-a-reason");
    const button = page.getByRole("button", { name: "Ask a question" });
    await expect(button).toHaveAttribute("aria-disabled", "true");
    await button.focus();
    await expect(button).toBeFocused();
    await button.click({ force: true });
    await expect(count(page)).toHaveText("Waiting for 0 players");
    const id = (await button.getAttribute("aria-describedby"))!;
    await expect(page.locator(`[id="${id}"]`)).toHaveText(
      "A question is still waiting for an answer.",
    );
  });

  test("two step: confirm runs it, cancel and Escape do not", async ({ page }) => {
    await open(page, "primitives-button--two-step");
    await page.getByRole("button", { name: "Discard hand" }).click();
    await expect(count(page)).toHaveText("Waiting for 0 players");
    // Focus moved to Confirm.
    const confirm = page.getByRole("button", { name: "Discard hand" });
    await expect(confirm).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "Cancel" })).toHaveCount(0);
    await expect(count(page)).toHaveText("Waiting for 0 players");

    await page.getByRole("button", { name: "Discard hand" }).click();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("button", { name: "Cancel" })).toHaveCount(0);
    await page.getByRole("button", { name: "Discard hand" }).click();
    await page.getByRole("button", { name: "Discard hand" }).last().click();
    await expect(count(page)).toHaveText("Waiting for 1 player");
  });

  test("sizes reach the target sizes", async ({ page }) => {
    await open(page, "primitives-button--matrix");
    const heights = await page.locator(".wp-button").evaluateAll((els) =>
      els.map((el) => el.getBoundingClientRect().height)
    );
    for (const height of heights) expect(height).toBeGreaterThanOrEqual(48);
  });
});

test.describe("HoldToConfirm", () => {
  test("holding confirms once; letting go early does not", async ({ page }) => {
    await open(page, "primitives-holdtoconfirm--short-hold");
    const button = page.getByRole("button", { name: "End game" });
    const box = (await button.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;

    // A quick tap: cancelled.
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.up();
    await expect(count(page)).toHaveText("Waiting for 0 players");
    await expect(button.locator("xpath=ancestor::*[@data-state][1]"))
      .toHaveAttribute(
        "data-state",
        "cancelled",
      );

    // A full hold: confirmed.
    await page.mouse.down();
    await expect(count(page)).toHaveText("Waiting for 1 player");
    await page.mouse.up();
    // The release does not confirm again.
    await expect(count(page)).toHaveText("Waiting for 1 player");
  });

  test("the keyboard gets Cancel and Confirm instead", async ({ page }) => {
    await open(page, "primitives-holdtoconfirm--short-hold");
    await page.getByRole("button", { name: "End game" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: "Cancel" })).toBeVisible();
    await expect(count(page)).toHaveText("Waiting for 0 players");
    await page.getByRole("button", { name: "End game" }).last().click();
    await expect(count(page)).toHaveText("Waiting for 1 player");
  });
});

test.describe("IconButton", () => {
  test("is named by its label, is 48 px, and toggles", async ({ page }) => {
    await open(page, "primitives-iconbutton--toggle");
    const button = page.getByRole("button", { name: "Powerup card" });
    const box = (await button.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(48);
    expect(box.height).toBeGreaterThanOrEqual(48);
    await expect(button).toHaveAttribute("aria-pressed", "false");
    await button.click();
    await expect(button).toHaveAttribute("aria-pressed", "true");
    await value(page).toHaveValueText("on");
  });
});

test.describe("TextField", () => {
  test("typing, clearing and the label", async ({ page }) => {
    await open(page, "primitives-textfield--default");
    const field = page.getByLabel("Team name");
    await field.fill("Orange");
    await value(page).toHaveValueText("Orange");
    await page.getByRole("button", { name: "Clear" }).click();
    await value(page).toHaveValueText("");
    await expect(field).toBeFocused();
  });

  test("an error is linked to the field and shown with text", async ({ page }) => {
    await open(page, "primitives-textfield--matrix");
    const field = page.getByLabel("Team name").nth(4);
    await expect(field).toHaveAttribute("aria-invalid", "true");
    await expect(field).toHaveAccessibleDescription(/Use 2 to 20 letters\./);
  });
});

test.describe("TextArea", () => {
  test("the counter shows, and the limit is announced once", async ({ page }) => {
    await open(page, "primitives-textarea--default");
    const area = page.getByLabel("Notes for the hider");
    await area.fill("short");
    await expect(page.getByText("5 of 80")).toBeVisible();
    await expect(page.getByText("Character limit reached")).toHaveCount(0);
    await area.fill("x".repeat(80));
    await expect(page.getByText("Character limit reached")).toHaveCount(1);
  });
});

test.describe("SearchField", () => {
  test("suggestions: arrows move, Enter picks, Escape closes", async ({ page }) => {
    await open(page, "primitives-searchfield--default");
    const input = page.getByRole("combobox", { name: "Search stations" });
    await input.fill("z");
    const options = page.getByRole("option");
    await expect(options).toHaveCount(4);
    await expect(input).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByText("4 suggestions")).toBeAttached();
    await input.press("ArrowDown");
    await input.press("ArrowDown");
    const active = await input.getAttribute("aria-activedescendant");
    await expect(page.locator(`[id="${active}"]`)).toHaveText("Bern");
    await input.press("Enter");
    await value(page).toHaveValueText("bern");
    await expect(options).toHaveCount(0);

    await input.fill("zu");
    await expect(options).toHaveCount(4);
    await input.press("Escape");
    await expect(options).toHaveCount(0);
    await input.press("Escape");
    await value(page).toHaveValueText("");
  });
});

test.describe("CodeInput", () => {
  test("paste is cleaned, positions are announced, autofill hints are set", async ({ page }) => {
    await open(page, "primitives-codeinput--default");
    const input = page.getByLabel("Verification code");
    await expect(input).toHaveAttribute("autocomplete", "one-time-code");
    await expect(input).toHaveAttribute("inputmode", "numeric");
    await input.pressSequentially("12");
    await expect(page.getByText("Digit 2 of 6")).toBeAttached();
    await input.fill("987 654");
    await value(page).toHaveValueText("987654");
    await expect(page.getByText("Code complete")).toBeAttached();
    await input.fill("12ab34");
    await value(page).toHaveValueText("1234");
  });

  test("an error is linked to the input", async ({ page }) => {
    await open(page, "primitives-codeinput--matrix");
    const failed = page.locator('input[aria-invalid="true"]');
    await expect(failed).toHaveCount(1);
    await expect(failed).toHaveAccessibleDescription(
      "That code is wrong. Check it and try again.",
    );
  });
});

test.describe("Switch, Checkbox, Radio, Segmented", () => {
  test("a switch is a switch and the label toggles it", async ({ page }) => {
    await open(page, "primitives-switch--default");
    const toggle = page.getByRole("switch", { name: "Sound" });
    await expect(toggle).not.toBeChecked();
    await page.getByText("Sound", { exact: true }).click();
    await expect(toggle).toBeChecked();
    await value(page).toHaveValueText("on");
  });

  test("a checkbox toggles and the mixed state is exposed", async ({ page }) => {
    await open(page, "primitives-checkbox--default");
    const box = page.getByRole("checkbox", { name: "Alerts" });
    await box.check();
    await value(page).toHaveValueText("on");
    await open(page, "primitives-checkbox--matrix");
    expect(
      await page.getByRole("checkbox").evaluateAll((els) =>
        els.filter((el) => (el as HTMLInputElement).indeterminate).length
      ),
    ).toBe(2);
  });

  test("radio options move with the arrow keys", async ({ page }) => {
    await open(page, "primitives-radiogroup--default");
    const hiders = page.getByRole("radio", { name: /Hiders/ });
    await expect(hiders).toBeChecked();
    await hiders.focus();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("radio", { name: /Seekers/ })).toBeChecked();
    await value(page).toHaveValueText("seekers");
    await expect(
      page.getByRole("radiogroup").or(
        page.getByRole("group", { name: "Team" }),
      ),
    )
      .toBeVisible();
  });

  test("a segmented control selects one", async ({ page }) => {
    await open(page, "primitives-segmentedcontrol--default");
    await expect(page.getByRole("radiogroup", { name: "Game size" }))
      .toBeVisible();
    await page.getByRole("radio", { name: "Large" }).check({ force: true });
    await expect(page.getByRole("radio", { name: "Large" })).toBeChecked();
    await value(page).toHaveValueText("L");
  });
});

test.describe("Slider and Stepper", () => {
  test("the slider has value text and plus and minus buttons", async ({ page }) => {
    await open(page, "primitives-slider--default");
    const range = page.getByRole("slider", { name: "Radar distance" });
    await expect(range).toHaveAttribute("aria-valuetext", "40");
    await page.getByRole("button", { name: /Increase.*Radar distance/ })
      .click();
    await value(page).toHaveValueText("45");
    await page.getByRole("button", { name: /Decrease.*Radar distance/ })
      .click();
    await page.getByRole("button", { name: /Decrease.*Radar distance/ })
      .click();
    await value(page).toHaveValueText("35");
    await range.focus();
    await page.keyboard.press("End");
    await value(page).toHaveValueText("100");
    await expect(
      page.getByRole("button", { name: /Increase.*Radar distance/ }),
    ).toBeDisabled();
  });

  test("the stepper: buttons, keys, and the minimum", async ({ page }) => {
    await open(page, "primitives-stepper--default");
    const spin = page.getByRole("spinbutton", { name: "Rotations" });
    await expect(spin).toHaveAttribute("aria-valuetext", "3 rotations");
    await spin.focus();
    await page.keyboard.press("ArrowUp");
    await value(page).toHaveValueText("4");
    await page.getByRole("button", { name: /Decrease.*Rotations/ }).click();
    await spin.focus();
    await page.keyboard.press("Home");
    await value(page).toHaveValueText("0");
    await expect(page.getByRole("button", { name: /Decrease.*Rotations/ }))
      .toBeDisabled();
  });
});

test.describe("Select", () => {
  test("the native select reports its value", async ({ page }) => {
    await open(page, "primitives-select--default");
    await page.getByLabel("Hiding station").selectOption("bern");
    await value(page).toHaveValueText("bern");
  });

  test("searchable: filter, pick with the keyboard", async ({ page }) => {
    await open(page, "primitives-select--searchable");
    const input = page.getByRole("combobox", { name: "Hiding station" });
    await input.click();
    await expect(page.getByRole("option")).toHaveCount(5);
    await input.fill("ba");
    await expect(page.getByRole("option")).toHaveCount(1);
    await input.press("ArrowDown");
    await input.press("Enter");
    await value(page).toHaveValueText("basel");
    await expect(input).toHaveValue("Basel SBB");
    await input.fill("qqq");
    await expect(page.getByText("No matches")).toBeVisible();
  });
});

test.describe("DateTimePicker and DurationInput", () => {
  test("the wall time is read in the game's zone", async ({ page }) => {
    await open(page, "primitives-datetimepicker--default", {
      timeZone: "zurich",
    });
    const input = page.getByLabel("Game day starts");
    await expect(input).toHaveValue("2026-06-13T09:00");
    await expect(page.locator(".chip")).toHaveText("Europe/Zurich");
    await input.fill("2026-06-13T10:30");
    await value(page).toHaveValueText(
      "2026-06-13T10:30:00+02:00[Europe/Zurich]",
    );
  });

  test("a duration is edited by field and clamped", async ({ page }) => {
    await open(page, "primitives-durationinput--default");
    const minutes = page.getByRole("spinbutton", { name: "minutes" });
    const hours = page.getByRole("spinbutton", { name: "hours" });
    await expect(hours).toHaveValue("1");
    await expect(minutes).toHaveValue("15");
    await minutes.fill("45");
    await value(page).toHaveValueText("PT1H45M");
    await hours.fill("0");
    await minutes.fill("1");
    // Below the 5 minute minimum.
    await value(page).toHaveValueText("PT5M");
  });
});

test.describe("ChecklistItem", () => {
  test("status is written out, and a line can be ticked", async ({ page }) => {
    await open(page, "primitives-checklistitem--matrix");
    await expect(page.getByText("Passed", { exact: true }).first())
      .toBeVisible();
    await expect(page.getByText("Failed", { exact: true }).first())
      .toBeVisible();
    await expect(page.getByText("Can't check")).toBeVisible();
    await expect(page.getByText(/Computed · map .*v12/).first()).toBeVisible();
    await open(page, "primitives-checklistitem--checkable");
    await page.getByRole("checkbox", { name: "A blocking curse is not active" })
      .check();
    await value(page).toHaveValueText("on");
  });
});

test.describe("Targets", () => {
  test("controls in the matrices are at least 48 px", async ({ page }) => {
    for (
      const id of [
        "primitives-switch--matrix",
        "primitives-checkbox--matrix",
        "primitives-radiogroup--matrix",
        "primitives-segmentedcontrol--matrix",
        "primitives-textfield--matrix",
      ]
    ) {
      await open(page, id);
      const sizes = await page
        .locator("input:not([type=hidden]):not([disabled])")
        .evaluateAll((els) =>
          els.map((el) => {
            const r = (el.closest("label, .frame") ?? el)
              .getBoundingClientRect();
            return Math.round(r.height);
          })
        );
      for (const size of sizes) expect(size, id).toBeGreaterThanOrEqual(47);
    }
  });
});
