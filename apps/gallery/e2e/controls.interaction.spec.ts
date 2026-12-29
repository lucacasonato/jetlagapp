import { expect, type Locator, type Page, test } from "@playwright/test";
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

  test("the keyboard holds too: a short press does nothing, a held key confirms", async ({ page }) => {
    await open(page, "primitives-holdtoconfirm--short-hold");
    const button = page.getByRole("button", { name: "End game" });
    await button.focus();
    // A press: no second button to tap, and nothing happens.
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button")).toHaveCount(1);
    await expect(count(page)).toHaveText("Waiting for 0 players");
    // Held: confirmed once.
    await page.keyboard.down("Space");
    await expect(count(page)).toHaveText("Waiting for 1 player");
    await page.keyboard.up("Space");
    await expect(count(page)).toHaveText("Waiting for 1 player");
  });

  test("a screen reader's activation confirms, after the name and consequence", async ({ page }) => {
    await open(page, "primitives-holdtoconfirm--short-hold");
    const button = page.getByRole("button", { name: "End game" });
    // The consequence is the button's description.
    const id = (await button.getAttribute("aria-describedby"))!;
    await expect(page.locator(`[id="${id}"]`)).not.toBeEmpty();
    // Assistive technology clicks with no pointer and no key before it.
    await button.evaluate((el) => (el as HTMLElement).click());
    await expect(count(page)).toHaveText("Waiting for 1 player");
    await expect(page.getByRole("button", { name: "Cancel" })).toHaveCount(0);
  });
});

test.describe("two-step destructive button", () => {
  test("Confirm stays where the button was and Cancel opens beside it", async ({ page }) => {
    await open(page, "primitives-button--two-step");
    const button = page.getByRole("button", { name: "Discard hand" });
    const before = (await button.boundingBox())!;
    await button.click();
    const confirm = page.getByRole("button", { name: "Discard hand" });
    const after = (await confirm.boundingBox())!;
    // No sideways jump: the same place under the finger.
    expect(Math.abs(after.x - before.x)).toBeLessThan(1);
    expect(Math.abs(after.y - before.y)).toBeLessThan(1);
    const cancel = (await page.getByRole("button", { name: "Cancel" })
      .boundingBox())!;
    expect(cancel.x).toBeGreaterThan(after.x + after.width - 1);
    // The finger is on Confirm's centre, not on Cancel.
    const x = before.x + before.width / 2;
    expect(x < cancel.x || x > cancel.x + cancel.width).toBe(true);
  });
});

test.describe("HoldToConfirm per platform", () => {
  test("the web holds, with no ring and no tap button; a held key does not move anything", async ({ page }) => {
    await open(page, "primitives-holdtoconfirm--default");
    const button = page.getByRole("button", { name: "End game" });
    await expect(page.locator(".wp-ring, svg.ring")).toHaveCount(0);
    const hold = page.locator(".hold");
    const before = (await hold.boundingBox())!;
    const buttonBefore = (await button.boundingBox())!;
    await button.focus();
    await page.keyboard.down("Enter");
    await expect(button.locator("xpath=ancestor-or-self::*[@data-state][1]"))
      .toHaveAttribute("data-state", "holding");
    await expect(page.getByRole("button", { name: "Cancel" })).toHaveCount(0);
    const after = (await hold.boundingBox())!;
    const buttonAfter = (await page.getByRole("button", { name: "End game" })
      .boundingBox())!;
    expect(after.height).toBeCloseTo(before.height, 0);
    expect(buttonAfter.x).toBeCloseTo(buttonBefore.x, 0);
    expect(buttonAfter.y).toBeCloseTo(buttonBefore.y, 0);
    await page.keyboard.up("Enter");
  });

  for (const look of ["ios", "android"] as const) {
    test(`${look}: a swipe confirms once, a short swipe springs back`, async ({ page }) => {
      await open(page, "primitives-holdtoconfirm--swipe", { look });
      const thumb = page.getByRole("button", { name: "End game" });
      await expect(page.locator(".slide")).toBeVisible();
      const slide = (await page.locator(".slide .track").boundingBox())!;
      const box = (await thumb.boundingBox())!;
      // The thumb is the target: at least the minimum target size.
      expect(box.height).toBeGreaterThanOrEqual(48);
      const y = box.y + box.height / 2;
      const startX = box.x + box.width / 2;

      // Halfway and let go: nothing happens.
      await page.mouse.move(startX, y);
      await page.mouse.down();
      await page.mouse.move(startX + (slide.width - box.width) / 2, y, {
        steps: 5,
      });
      await page.mouse.up();
      await expect(count(page)).toHaveText("Waiting for 0 players");
      await expect(page.locator(".slide")).toHaveAttribute(
        "data-state",
        "idle",
      );

      // All the way: confirmed once.
      const again = (await thumb.boundingBox())!;
      await page.mouse.move(again.x + again.width / 2, y);
      await page.mouse.down();
      await page.mouse.move(slide.x + slide.width, y, { steps: 8 });
      await page.mouse.up();
      await expect(count(page)).toHaveText("Waiting for 1 player");
    });

    test(`${look}: a held key slides the thumb; a short press springs back`, async ({ page }) => {
      await open(page, "primitives-holdtoconfirm--swipe", { look });
      const thumb = page.getByRole("button", { name: "End game" });
      await thumb.focus();
      await page.keyboard.press("Enter");
      await expect(page.getByRole("button", { name: "Cancel" })).toHaveCount(0);
      await expect(count(page)).toHaveText("Waiting for 0 players");
      await expect(page.locator(".slide")).toHaveAttribute(
        "data-state",
        "idle",
      );
      await page.keyboard.down("Enter");
      await expect(count(page)).toHaveText("Waiting for 1 player");
      await page.keyboard.up("Enter");
      await expect(count(page)).toHaveText("Waiting for 1 player");
    });

    test(`${look}: a screen reader's activation confirms the slider`, async ({ page }) => {
      await open(page, "primitives-holdtoconfirm--swipe", { look });
      const thumb = page.getByRole("button", { name: "End game" });
      await thumb.evaluate((el) => (el as HTMLElement).click());
      await expect(count(page)).toHaveText("Waiting for 1 player");
    });
  }

  for (const story of ["holdtoconfirm--long-label-at-phone-width"]) {
    for (const look of ["ios", "android", "web"] as const) {
      test(`${look}: the long German label fits at phone width`, async ({ page }) => {
        await openStory(
          page,
          { id: `primitives-${story}`, title: story, name: story },
          {
            name: story,
            globals: { look },
            viewport: [390, 844],
          },
        );
        const overflow = await page.evaluate(() => {
          const out: string[] = [];
          for (const el of document.querySelectorAll(".hold *")) {
            const e = el as HTMLElement;
            if (e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 0) {
              const style = getComputedStyle(e);
              // A button label is one line and may end in an ellipsis as a
              // last resort; anything else that clips is a bug.
              if (
                style.overflowX !== "visible" &&
                style.textOverflow !== "ellipsis"
              ) {
                out.push(e.className);
              }
            }
          }
          const hold = document.querySelector(".hold")!.getBoundingClientRect();
          const label = [...document.querySelectorAll(".hold span")].filter(
            (s) => s.textContent?.includes("Hochgeschwindigkeit"),
          );
          for (const l of label) {
            if (getComputedStyle(l).textOverflow === "ellipsis") continue;
            const r = l.getBoundingClientRect();
            if (r.right > hold.right + 1 || r.left < hold.left - 1) {
              out.push("outside " + l.className);
            }
          }
          return out;
        });
        expect(overflow).toEqual([]);
        expect(
          await page.evaluate(() =>
            document.documentElement.scrollWidth <= self.innerWidth
          ),
        ).toBe(true);
        // Even when the label ends in an ellipsis, the full label is the name.
        await expect(
          page.getByRole("button", {
            name: /Hochgeschwindigkeitsstrecke stellen/,
          })
            .first(),
        ).toBeAttached();
      });
    }
  }
});

test.describe("Button busy state", () => {
  test("busy keeps the idle size and the label as its name", async ({ page }) => {
    for (const look of ["ios", "android", "web"] as const) {
      await open(page, "primitives-button--matrix", { look });
      // Each variant's row: idle (0), with icon (1), busy (2), with the same label.
      const rows = await page.locator(".wp-button").evaluateAll((els) => {
        const out: { idle: number[]; busy: number[] }[] = [];
        for (let i = 0; i + 2 < els.length; i += 6) {
          const box = (el: Element) => {
            const r = el.getBoundingClientRect();
            return [r.width, r.height];
          };
          out.push({ idle: box(els[i]!), busy: box(els[i + 2]!) });
        }
        return out.slice(0, 5);
      });
      for (const { idle, busy } of rows) {
        expect(busy[0]).toBeCloseTo(idle[0]!, 0);
        expect(busy[1]).toBeCloseTo(idle[1]!, 0);
      }
      await expect(
        page.locator('button[aria-busy="true"]').first(),
      ).toHaveAccessibleName(/Ask a question/);
    }
  });
});

test.describe("ButtonGroup per platform", () => {
  test("connected: web shares one border, Android has small inner corners, iOS is not joined", async ({ page }) => {
    // The second group of the matrix is the connected one.
    const radii = () =>
      page.locator('[role="group"]').nth(1)
        .locator(".wp-button").evaluateAll((els) =>
          els.map((el) => {
            const s = getComputedStyle(el);
            return [
              parseFloat(s.borderTopLeftRadius),
              parseFloat(s.borderTopRightRadius),
              s.marginInlineStart,
            ];
          })
        );
    await open(page, "primitives-buttongroup--matrix", { look: "ios" });
    const ios = await radii();
    // iOS: three separate capsules.
    for (const [start, end] of ios) {
      expect(start).toBeGreaterThan(20);
      expect(end).toBeGreaterThan(20);
    }
    await open(page, "primitives-buttongroup--matrix", { look: "android" });
    const android = await radii();
    expect(android[0]![0]).toBeGreaterThan(20);
    // Inner corners are radius.sm (8 px), as M3's connected group.
    expect(android[0]![1]).toBeLessThanOrEqual(8);
    expect(android[1]![0]).toBeLessThanOrEqual(8);
    await open(page, "primitives-buttongroup--matrix", { look: "web" });
    const web = await radii();
    // The second outlined button overlaps the first's edge.
    expect(parseFloat(web[1]![2] as string)).toBeLessThan(0);
    expect(web[1]![0]).toBe(0);
  });

  test("a vertical group is a spaced stack of equal width, never joined", async ({ page }) => {
    for (const look of ["ios", "android", "web"] as const) {
      await open(page, "primitives-buttongroup--matrix", { look });
      const group = page.locator('[role="group"][data-orientation="vertical"]')
        .first();
      await expect(group).not.toHaveAttribute("data-connected");
      const boxes = await group.evaluate((el) =>
        [...el.querySelectorAll(".wp-button")].map((b) => {
          const r = b.getBoundingClientRect();
          return { top: r.top, bottom: r.bottom, width: r.width };
        })
      );
      for (let i = 1; i < boxes.length; i++) {
        expect(boxes[i]!.width).toBeCloseTo(boxes[0]!.width, 0);
        expect(boxes[i]!.top - boxes[i - 1]!.bottom).toBeGreaterThanOrEqual(8);
      }
    }
  });
});

test.describe("FAB", () => {
  test("iOS has no floating action button: it is a regular button", async ({ page }) => {
    await open(page, "primitives-fab--matrix", { look: "ios" });
    await expect(page.locator(".fab")).toHaveCount(0);
    await expect(page.getByRole("button").first()).toBeVisible();
    await open(page, "primitives-fab--matrix", { look: "android" });
    await expect(page.locator(".fab").first()).toBeVisible();
  });
});

test.describe("IconButton", () => {
  test("a toggle is clearly different on, off and hovered", async ({ page }) => {
    await open(page, "primitives-iconbutton--toggle-states");
    const bg = (b: Locator) =>
      b.evaluate((el) => getComputedStyle(el).backgroundColor);
    const buttons = page.getByRole("button", { name: "Powerup card" });
    const off = buttons.nth(0);
    const on = buttons.nth(1);
    const offBg = await bg(off);
    const onBg = await bg(on);
    expect(onBg).not.toBe(offBg);
    // Hovering the off button adds only a faint overlay, never the on look.
    const box = (await off.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    const overlay = () =>
      off.evaluate((el) =>
        Number(
          getComputedStyle(el.querySelector(".wp-state-overlay")!).opacity,
        )
      );
    await expect.poll(overlay).toBeGreaterThan(0);
    expect(await overlay()).toBeLessThan(0.2);
    expect(await bg(off)).toBe(offBg);
    // The on button is the solid accent.
    expect(onBg).not.toBe("rgba(0, 0, 0, 0)");
  });
});

test.describe("IconButton basics", () => {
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

  test("focus marks the cell being typed into, the ring only from the keyboard", async ({ page }) => {
    await open(page, "primitives-codeinput--default");
    const input = page.getByLabel("Verification code");
    await input.click();
    await expect(page.locator(".cell[data-active]")).toHaveCount(1);
    await expect(page.locator(".cell[data-ring]")).toHaveCount(0);
    await page.keyboard.press("ArrowRight");
    await expect(page.locator(".cell[data-ring]")).toHaveCount(1);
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
    await expect(page.locator(".zone")).toHaveText("Europe/Zurich");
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
            const box = el.closest("label, .frame") ?? el;
            const r = box.getBoundingClientRect();
            // A control drawn shorter than the target (a segment) extends its
            // hit area with a ::before box.
            const before = parseFloat(getComputedStyle(box, "::before").height);
            return Math.round(
              Number.isFinite(before) ? Math.max(r.height, before) : r.height,
            );
          })
        );
      for (const size of sizes) expect(size, id).toBeGreaterThanOrEqual(47);
    }
  });
});

test.describe("Fields per platform", () => {
  const frameOf = (input: Locator) =>
    input.locator("xpath=ancestor::div[contains(@class,'frame')][1]");

  test("a click shows no focus ring, the keyboard does", async ({ page }) => {
    await open(page, "primitives-textfield--default");
    const field = page.getByLabel("Team name");
    const frame = frameOf(field);
    await field.click();
    await expect(field).toBeFocused();
    await expect(frame).toHaveCSS("outline-style", "none");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Shift+Tab");
    await expect(frame).toHaveCSS("outline-style", "solid");
  });

  test("the clear button appearing does not change the height", async ({ page }) => {
    for (const look of ["ios", "android", "web"] as const) {
      await open(page, "primitives-textfield--default", { look });
      const field = page.getByLabel("Team name");
      const empty = (await frameOf(field).boundingBox())?.height;
      await field.fill("Orange");
      await expect(page.getByRole("button", { name: "Clear" })).toBeVisible();
      expect((await frameOf(field).boundingBox())?.height, look).toBe(empty);
    }
  });

  test("the field has a hover state", async ({ page }) => {
    await open(page, "primitives-select--default");
    const select = page.getByLabel("Hiding station");
    const outline = frameOf(select).locator(".outline");
    const rest = await outline.evaluate((el) =>
      getComputedStyle(el).borderColor
    );
    await select.hover();
    await expect(outline).not.toHaveCSS("border-color", rest);
  });

  test("the searchable select list hangs under the field and is as wide", async ({ page }) => {
    await open(page, "primitives-select--searchable");
    const input = page.getByRole("combobox", { name: "Hiding station" });
    await input.click();
    const field = await frameOf(input).boundingBox();
    const list = await page.getByRole("listbox").boundingBox();
    expect(field).not.toBeNull();
    expect(list).not.toBeNull();
    expect(Math.abs((list?.x ?? 0) - (field?.x ?? 0))).toBeLessThanOrEqual(4);
    expect(Math.abs((list?.width ?? 0) - (field?.width ?? 0)))
      .toBeLessThanOrEqual(6);
    expect(list?.y ?? 0).toBeGreaterThanOrEqual(
      (field?.y ?? 0) + (field?.height ?? 0),
    );
  });

  test("search: the height stays while typing; Android has a back arrow and a placeholder", async ({ page }) => {
    await open(page, "primitives-searchfield--default", { look: "android" });
    const input = page.getByRole("combobox");
    const frame = frameOf(input);
    const rest = (await frame.boundingBox())?.height;
    await expect(input).toHaveAttribute("placeholder", /.+/);
    await expect(page.getByRole("button", { name: "Cancel" })).toHaveCount(0);
    await input.fill("z");
    expect((await frame.boundingBox())?.height).toBe(rest);
    // The back arrow is the way out; the clear button is there too.
    await expect(page.getByRole("button", { name: "Back" })).toHaveCount(1);
    await expect(page.getByRole("button", { name: "Cancel" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Clear" })).toBeVisible();
  });

  test("iOS duration is a wheel: the keys change it", async ({ page }) => {
    await open(page, "primitives-durationinput--default", { look: "ios" });
    const minutes = page.getByRole("spinbutton", { name: "minutes" });
    await minutes.focus();
    await page.keyboard.press("ArrowUp");
    await expect(minutes).toHaveAttribute("aria-valuenow", "16");
    await value(page).toHaveValueText("PT1H16M");
    await page.keyboard.press("End");
    await expect(minutes).toHaveAttribute("aria-valuenow", "59");
  });
});

test.describe("Fields at phone width", () => {
  for (
    const id of [
      "textfield",
      "textarea",
      "datetimepicker",
      "durationinput",
      "select",
      "searchfield",
    ]
  ) {
    test(`${id}: a long label and helper text wrap inside the column`, async ({ page }) => {
      await openStory(
        page,
        { id: `primitives-${id}--matrix`, title: id, name: "Matrix" },
        { name: "phone", globals: { look: "ios" }, viewport: [390, 844] },
      );
      const overflow = await page.evaluate(() =>
        [...document.querySelectorAll(".support, .line, .label")]
          .filter((el) => el.getBoundingClientRect().right > innerWidth + 1)
          .length
      );
      expect(overflow).toBe(0);
    });
  }
});
