import { expect, type Page, test } from "@playwright/test";
import type { GalleryGlobals } from "../src/globals.ts";
import { openStory } from "./stories.ts";

// Interaction tests for the navigation host components (DS-05): tabs, the
// native-chrome placeholder, the stack with swipe-back, the back chain and the
// app shell. The playwright config reduces motion, so springs and entrances
// are instant unless a test asks for motion. Each test waits on the state it
// expects. Where a gesture has to be slow (not a flick), the test rests for
// longer than the gesture's "still" time before it lets go.

const DESKTOP = [800, 900] as const;
const PHONE = [400, 800] as const;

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

/**
 * A readout such as "Selected: cards". Parameters are wrapped in direction
 * isolates, so the match ignores characters that are not letters or digits
 * around the value.
 */
function saying(text: string): RegExp {
  const [label = "", value = ""] = text.split(": ");
  return new RegExp(`^${label}: \\W*${value}\\W*$`);
}

/** Rests the pointer for longer than the swipe's still time. */
const rest = (page: Page) =>
  page.evaluate(() => new Promise((r) => setTimeout(r, 160)));

const screen = (page: Page, id: string) =>
  page.locator(`[data-screen-id="${id}"]`);

test.describe("TabBar", () => {
  test("a tap selects the tab, marks it current and a second tap reselects", async ({ page }) => {
    await open(page, "navigation-tabbar--default");
    const nav = page.getByRole("navigation", { name: "Main navigation" });
    await expect(nav).toBeVisible();
    await expect(nav.getByRole("button", { name: /^Map/ })).toHaveAttribute(
      "aria-current",
      "page",
    );

    await nav.getByRole("button", { name: /^Cards/ }).click();
    await expect(page.getByTestId("selected")).toHaveText(
      saying("Selected: cards"),
    );
    await expect(nav.getByRole("button", { name: /^Cards/ })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(nav.getByRole("button", { name: /^Map/ })).not.toHaveAttribute(
      "aria-current",
      "page",
    );

    await nav.getByRole("button", { name: /^Cards/ }).click();
    await expect(page.getByTestId("reselected")).toHaveText(
      saying("Reselected: cards"),
    );
    await expect(page.getByTestId("selected")).toHaveText(
      saying("Selected: cards"),
    );
  });

  test("a badge is part of the item's name and the keyboard selects", async ({ page }) => {
    await open(page, "navigation-tabbar--default");
    const nav = page.getByRole("navigation", { name: "Main navigation" });
    await expect(nav.getByRole("button", { name: "Chat 3 new" })).toBeVisible();
    await expect(nav.getByRole("button", { name: "Cards New activity" }))
      .toBeVisible();

    await nav.getByRole("button", { name: "Me" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("selected")).toHaveText(
      saying("Selected: me"),
    );
  });

  test("the iOS look floats the bar, the Material bar is flat", async ({ page }) => {
    await open(page, "navigation-tabbar--default", { look: "ios" }, PHONE);
    const bar = page.locator("nav[data-look='ios']");
    await expect(bar).toBeVisible();
    const box = (await bar.boundingBox())!;
    // Floats clear of the edges of the stage.
    expect(box.x).toBeGreaterThan(10);

    await open(
      page,
      "navigation-navigationbar--default",
      { look: "android" },
      PHONE,
    );
    const material = page.getByRole("navigation", { name: "Main navigation" });
    await expect(material.getByRole("button", { name: /^Map/ }))
      .toHaveAttribute("aria-current", "page");
  });

  test("folds away while a shell reports a keyboard, and comes back", async ({ page }) => {
    // What the iOS and Android shells do before the page runs, and as the
    // keyboard opens and closes.
    await page.addInitScript(() => {
      document.addEventListener("readystatechange", () => {
        document.documentElement.style.setProperty(
          "--wp-keyboard-inset",
          "0px",
        );
      }, { once: true });
    });
    await open(
      page,
      "navigation-navigationbar--default",
      { look: "android" },
      PHONE,
    );
    const nav = page.getByRole("navigation", { name: "Main navigation" });
    const keyboard = (bottom: number) =>
      page.evaluate((b) => {
        document.documentElement.style.setProperty(
          "--wp-keyboard-inset",
          `${b}px`,
        );
        globalThis.dispatchEvent(
          new CustomEvent("keyboardinset", {
            detail: { bottom: b, duration: 0 },
          }),
        );
      }, bottom);
    // The fold around the bar: `KeyboardFold`'s outer element.
    const fold = nav.locator("xpath=../..");
    const height = () =>
      nav.evaluate((el) =>
        el.parentElement?.getBoundingClientRect().height ?? -1
      );

    await expect(nav).toBeVisible();
    const unfolded = await height();
    expect(unfolded).toBeGreaterThan(40);

    await keyboard(300);
    // Still in the page, folded to nothing and out of reach.
    await expect.poll(height).toBe(0);
    await expect(fold).toHaveAttribute("inert", "");

    await keyboard(0);
    await expect.poll(height).toBe(unfolded);
    await expect(fold).not.toHaveAttribute("inert");
  });
});

test.describe("TabBar with native chrome", () => {
  test("draws nothing and reserves the room the native bar covers", async ({ page }) => {
    await open(
      page,
      "navigation-tabbar--native-placeholder",
      { look: "ios" },
      PHONE,
    );
    const placeholder = page.locator("[data-chrome='native']");
    await expect(placeholder).toHaveAttribute("aria-hidden", "true");
    // The web side has no navigation landmark of its own.
    await expect(page.getByRole("navigation", { name: "Main navigation" }))
      .toHaveCount(0);
    await expect.poll(async () => (await placeholder.boundingBox())?.height)
      .toBe(83);
  });

  test("follows the inset the shell publishes when the bar hides and shows", async ({ page }) => {
    await open(
      page,
      "navigation-tabbar--native-placeholder",
      { look: "ios" },
      PHONE,
    );
    const placeholder = page.locator("[data-chrome='native']");
    await page.getByRole("button", { name: "Hide tab bar" }).click();
    await expect.poll(async () => (await placeholder.boundingBox())?.height)
      .toBe(34);
    await page.getByRole("button", { name: "Show tab bar" }).click();
    await expect.poll(async () => (await placeholder.boundingBox())?.height)
      .toBe(83);
  });

  test("a tap on the native bar goes to the router", async ({ page }) => {
    await open(
      page,
      "navigation-tabbar--native-placeholder",
      { look: "ios" },
      PHONE,
    );
    await page.locator("[data-native-simulation] .native").getByRole("button", {
      name: "Chat",
    }).click();
    await expect(page.getByTestId("selected")).toHaveText(
      saying("Selected: chat"),
    );
  });
});

test.describe("StackScreen swipe-back (iOS look)", () => {
  async function push(page: Page): Promise<void> {
    await page.getByRole("button", { name: "Open next screen" }).click();
    await expect(screen(page, "screen-2")).toBeVisible();
  }

  test("the screen below shows behind the dragged screen, and a flick goes back", async ({ page }) => {
    await open(page, "navigation-stackscreen--default", { look: "ios" }, PHONE);
    await expect(screen(page, "screen-1")).toBeVisible();
    await push(page);
    // Covered: hidden from the page and from assistive technology.
    await expect(screen(page, "screen-1")).toBeHidden();

    const box = (await screen(page, "screen-2").boundingBox())!;
    await page.mouse.move(box.x + 5, box.y + 300);
    await page.mouse.down();
    await page.mouse.move(box.x + 120, box.y + 300, { steps: 4 });
    await expect(screen(page, "screen-1")).toBeVisible();
    await page.mouse.move(box.x + 300, box.y + 300, { steps: 4 });
    await page.mouse.up();

    await expect(screen(page, "screen-2")).toHaveCount(0);
    await expect(screen(page, "screen-1")).toBeVisible();
  });

  test("a slow release before 40% springs back", async ({ page }) => {
    await open(page, "navigation-stackscreen--default", { look: "ios" }, PHONE);
    await push(page);
    const box = (await screen(page, "screen-2").boundingBox())!;
    await page.mouse.move(box.x + 5, box.y + 300);
    await page.mouse.down();
    await page.mouse.move(box.x + 80, box.y + 300, { steps: 4 });
    await rest(page);
    await page.mouse.up();

    await expect(screen(page, "screen-2")).toBeVisible();
    await expect.poll(async () =>
      (await screen(page, "screen-2").boundingBox())?.x
    ).toBe(box.x);
    await expect(screen(page, "screen-2")).not.toHaveAttribute(
      "data-moving",
      /^(|true)$/,
    );
    await expect(screen(page, "screen-1")).toBeHidden();
  });

  test("a slow release past 40% goes back", async ({ page }) => {
    await open(page, "navigation-stackscreen--default", { look: "ios" }, PHONE);
    await push(page);
    const box = (await screen(page, "screen-2").boundingBox())!;
    await page.mouse.move(box.x + 5, box.y + 300);
    await page.mouse.down();
    await page.mouse.move(box.x + 220, box.y + 300, { steps: 4 });
    await rest(page);
    await page.mouse.up();
    await expect(screen(page, "screen-2")).toHaveCount(0);
  });

  test("a press away from the edge does not start a swipe", async ({ page }) => {
    await open(page, "navigation-stackscreen--default", { look: "ios" }, PHONE);
    await push(page);
    const box = (await screen(page, "screen-2").boundingBox())!;
    await page.mouse.move(box.x + 120, box.y + 300);
    await page.mouse.down();
    await page.mouse.move(box.x + 330, box.y + 300, { steps: 4 });
    await page.mouse.up();
    await expect(screen(page, "screen-2")).toBeVisible();
    await expect.poll(async () =>
      (await screen(page, "screen-2").boundingBox())?.x
    ).toBe(box.x);
  });

  test("a swipe can be taken again while the screen settles", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await open(page, "navigation-stackscreen--default", { look: "ios" }, PHONE);
    await push(page);
    await page.evaluate(() =>
      // A press feedback animation may be cancelled; that is not a failure.
      Promise.allSettled(document.getAnimations().map((a) => a.finished))
    );
    const box = (await screen(page, "screen-2").boundingBox())!;

    await page.mouse.move(box.x + 5, box.y + 300);
    await page.mouse.down();
    await page.mouse.move(box.x + 70, box.y + 300, { steps: 4 });
    await rest(page);
    await page.mouse.up();
    // It is springing back: any press takes it, even away from the edge.
    await expect(page.locator("[data-catcher]")).toBeVisible();
    await page.mouse.move(box.x + 200, box.y + 400);
    await page.mouse.down();
    await page.mouse.move(box.x + 360, box.y + 400, { steps: 4 });
    await page.mouse.up();

    await expect(screen(page, "screen-2")).toHaveCount(0);
  });

  test("the back button goes back without a gesture", async ({ page }) => {
    await open(page, "navigation-stackscreen--default", { look: "ios" }, PHONE);
    await push(page);
    await page.getByRole("button", { name: /Back to \W*Questions/ }).click();
    await expect(screen(page, "screen-2")).toHaveCount(0);
    await expect(screen(page, "screen-1")).toBeVisible();
  });

  test("it swipes from the right edge in right-to-left text", async ({ page }) => {
    await open(page, "navigation-stackscreen--default", {
      look: "ios",
      locale: "ar",
    }, PHONE);
    await page.getByRole("button", { name: "Open next screen" }).click();
    await expect(screen(page, "screen-2")).toBeVisible();
    const box = (await screen(page, "screen-2").boundingBox())!;
    await page.mouse.move(box.x + box.width - 5, box.y + 300);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width - 300, box.y + 300, { steps: 4 });
    await page.mouse.up();
    await expect(screen(page, "screen-2")).toHaveCount(0);
  });

  test("other looks have no edge swipe", async ({ page }) => {
    await open(
      page,
      "navigation-stackscreen--default",
      { look: "android" },
      PHONE,
    );
    await push(page);
    await expect(page.locator("[data-edge]")).toHaveCount(0);
    await page.getByRole("button", { name: "Back" }).click();
    await expect(screen(page, "screen-2")).toHaveCount(0);
  });
});

// The router mounts one screen at a time. A push leaves a copy (a ghost) of the
// screen it covers, and the host shows it below the screen that goes away.
test.describe("StackScreen swipe-back with one screen mounted (iOS look)", () => {
  const ghost = (page: Page) => page.locator("[data-stack-ghost]");

  async function pushTwice(page: Page): Promise<void> {
    await open(page, "navigation-stackscreen--routed", { look: "ios" }, PHONE);
    for (const next of ["screen-2", "screen-3"]) {
      await page.getByRole("button", { name: "Open next screen" }).click();
      await expect(screen(page, next)).toBeVisible();
    }
    // Only the top screen is in the page.
    await expect(screen(page, "screen-2")).toHaveCount(0);
  }

  /** How far the ghost is left of its resting place, and the page width. */
  const ghostShift = (page: Page) =>
    page.evaluate(() => {
      const copy = document.querySelector("[data-stack-ghost]")!;
      const host = document.querySelector("[data-stack-host]")!;
      return {
        shift: host.getBoundingClientRect().x - copy.getBoundingClientRect().x,
        width: host.getBoundingClientRect().width,
      };
    });

  test("the screen below is under the dragged one and follows it", async ({ page }) => {
    await pushTwice(page);
    await expect(ghost(page)).toHaveCount(0);
    const box = (await screen(page, "screen-3").boundingBox())!;
    await page.mouse.move(box.x + 5, box.y + 300);
    await page.mouse.down();
    await page.mouse.move(box.x + 120, box.y + 300, { steps: 4 });

    // Settings (screen 2), not Questions: the one the swipe goes back to.
    await expect(ghost(page)).toBeVisible();
    await expect(ghost(page)).toContainText("Settings");
    await expect(ghost(page)).toHaveAttribute("aria-hidden", "true");
    await expect(page.getByRole("heading", { name: "Settings" })).toHaveCount(
      0,
    );
    const near = await ghostShift(page);
    // 120 of 400 px dragged: the ghost is 70% of the way home, 30% of the
    // width to the start side at rest.
    expect(near.shift).toBeGreaterThan(near.width * 0.15);
    expect(near.shift).toBeLessThan(near.width * 0.3);

    await page.mouse.move(box.x + 300, box.y + 300, { steps: 4 });
    const far = await ghostShift(page);
    expect(far.shift).toBeLessThan(near.shift);
    await page.mouse.up();

    await expect(screen(page, "screen-3")).toHaveCount(0);
    await expect(screen(page, "screen-2")).toBeVisible();
    await expect(ghost(page)).toHaveCount(0);
    // The screen it returned to was already in place: it does not enter again.
    await expect(screen(page, "screen-2")).not.toHaveAttribute(
      "data-enter",
      /^(|true)$/,
    );
  });

  test("a release before 40% takes the screen below away again", async ({ page }) => {
    await pushTwice(page);
    const box = (await screen(page, "screen-3").boundingBox())!;
    await page.mouse.move(box.x + 5, box.y + 300);
    await page.mouse.down();
    await page.mouse.move(box.x + 80, box.y + 300, { steps: 4 });
    await expect(ghost(page)).toBeVisible();
    await rest(page);
    await page.mouse.up();

    await expect(screen(page, "screen-3")).toBeVisible();
    await expect(ghost(page)).toHaveCount(0);
    await expect.poll(async () =>
      (await screen(page, "screen-3").boundingBox())?.x
    ).toBe(box.x);
  });

  test("the back button slides the screen out over the screen below", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await pushTwice(page);
    await page.evaluate(() =>
      Promise.allSettled(document.getAnimations().map((a) => a.finished))
    );
    // The slide is short: watch for the ghost instead of polling for it.
    await page.evaluate(() => {
      const seen = { ghost: false };
      Object.assign(globalThis, { seen });
      new MutationObserver(() => {
        if (document.querySelector("[data-stack-ghost]") !== null) {
          seen.ghost = true;
        }
      }).observe(document.body, { childList: true, subtree: true });
    });
    await page.getByRole("button", { name: /Back to/ }).click();

    await expect(screen(page, "screen-3")).toHaveCount(0);
    await expect(screen(page, "screen-2")).toBeVisible();
    expect(
      await page.evaluate(() =>
        (globalThis as unknown as { seen: { ghost: boolean } }).seen.ghost
      ),
    ).toBe(true);
    await expect(ghost(page)).toHaveCount(0);
    await expect(screen(page, "screen-2")).not.toHaveAttribute(
      "data-enter",
      /^(|true)$/,
    );
  });

  test("with reduced motion the drag still shows it and the pop is instant", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await pushTwice(page);
    const box = (await screen(page, "screen-3").boundingBox())!;
    await page.mouse.move(box.x + 5, box.y + 300);
    await page.mouse.down();
    await page.mouse.move(box.x + 150, box.y + 300, { steps: 4 });
    await expect(ghost(page)).toBeVisible();
    await page.mouse.move(box.x + 300, box.y + 300, { steps: 4 });
    await rest(page);
    await page.mouse.up();
    await expect(screen(page, "screen-2")).toBeVisible();
    await expect(ghost(page)).toHaveCount(0);
  });

  test("other looks show no ghost", async ({ page }) => {
    await open(
      page,
      "navigation-stackscreen--routed",
      { look: "android" },
      PHONE,
    );
    await page.getByRole("button", { name: "Open next screen" }).click();
    await expect(screen(page, "screen-2")).toBeVisible();
    await expect(ghost(page)).toHaveCount(0);
    await page.getByRole("button", { name: "Back" }).click();
    await expect(screen(page, "screen-1")).toBeVisible();
    await expect(ghost(page)).toHaveCount(0);
  });

  /** Drags the top screen from its start edge and stops part of the way. */
  async function dragTop(page: Page, id: string): Promise<void> {
    const box = (await screen(page, id).boundingBox())!;
    await page.mouse.move(box.x + 5, box.y + 300);
    await page.mouse.down();
    await page.mouse.move(box.x + 120, box.y + 300, { steps: 4 });
  }

  test("across a layout change the ghost is still the entry before", async ({ page }) => {
    await open(page, "navigation-stackscreen--routed-across-layouts", {
      look: "ios",
    }, PHONE);
    for (const next of ["screen-2", "screen-3"]) {
      await page.getByRole("button", { name: "Open next screen" }).click();
      await expect(screen(page, next)).toBeVisible();
    }
    // The third screen is in its own host: the ghost is in that one.
    await expect(page.locator("[data-stack-host]")).toHaveCount(1);
    await dragTop(page, "screen-3");
    await expect(ghost(page)).toBeVisible();
    await expect(ghost(page)).toContainText("Settings");
    await page.mouse.move(400, 300, { steps: 4 });
    await page.mouse.up();
    await expect(screen(page, "screen-2")).toBeVisible();
    await expect(ghost(page)).toHaveCount(0);

    // Going back again shows the first screen, not the one just left.
    await dragTop(page, "screen-2");
    await expect(ghost(page)).toContainText("Questions");
    await expect(ghost(page)).not.toContainText("Settings");
    await page.mouse.up();
    await rest(page);
  });

  test("after going back and forward the ghost follows the history", async ({ page }) => {
    await pushTwice(page);
    await page.getByRole("button", { name: /Back to/ }).click();
    await expect(screen(page, "screen-2")).toBeVisible();
    await dragTop(page, "screen-2");
    await expect(ghost(page)).toContainText("Questions");
    await expect(ghost(page)).not.toContainText("Settings");
    await rest(page);
    await page.mouse.up();
    await expect(screen(page, "screen-2")).toBeVisible();
    await page.getByRole("button", { name: "Open next screen" }).click();
    await expect(screen(page, "screen-3")).toBeVisible();
    await dragTop(page, "screen-3");
    await expect(ghost(page)).toContainText("Settings");
    await rest(page);
    await page.mouse.up();
  });

  test("a screen opened by a link has no ghost, so no wrong screen shows", async ({ page }) => {
    await open(page, "navigation-stackscreen--routed-deep-link", {
      look: "ios",
    }, PHONE);
    await expect(screen(page, "screen-2")).toBeVisible();
    await dragTop(page, "screen-2");
    await expect(page.locator("[data-stack-screen]")).toHaveCount(1);
    await expect(ghost(page)).toHaveCount(0);
    await page.mouse.move(400, 300, { steps: 4 });
    await page.mouse.up();
    await expect(screen(page, "screen-1")).toBeVisible();
  });
});

test.describe("StackScreen", () => {
  test("a large title collapses into the bar as the body scrolls", async ({ page }) => {
    await open(page, "navigation-stackscreen--default", { look: "ios" }, PHONE);
    // The inline copy is hidden from assistive technology: one heading.
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    await expect(page.locator("[data-screen-id='screen-1'] header")).not
      .toHaveAttribute("data-collapsed", /^(|true)$/);
    await page.locator("[data-screen-id='screen-1'] .body").evaluate((el) => {
      el.scrollTop = 200;
    });
    await expect(page.locator("[data-screen-id='screen-1'] header"))
      .toHaveAttribute("data-collapsed", /^(|true)$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  });

  test("a screen that confirms asks before it lets go", async ({ page }) => {
    await open(
      page,
      "navigation-stackscreen--confirm-back",
      { look: "ios" },
      PHONE,
    );
    await page.getByRole("button", { name: "Open next screen" }).click();
    await expect(screen(page, "screen-2")).toBeVisible();

    // A swipe asks, and the screen comes back to rest under the dialog.
    const box = (await screen(page, "screen-2").boundingBox())!;
    await page.mouse.move(box.x + 5, box.y + 300);
    await page.mouse.down();
    await page.mouse.move(box.x + 300, box.y + 300, { steps: 4 });
    await page.mouse.up();
    const dialog = page.getByRole("dialog", { name: "Leave this form?" });
    await expect(dialog).toBeVisible();
    await expect(page.getByRole("button", { name: "Keep editing" }))
      .toBeFocused();
    await expect.poll(async () =>
      (await screen(page, "screen-2").boundingBox())?.x
    ).toBe(box.x);

    await page.getByRole("button", { name: "Keep editing" }).click();
    await expect(dialog).toBeHidden();
    await expect(screen(page, "screen-2")).toBeVisible();

    await page.getByRole("button", { name: /Back to \W*Questions/ }).click();
    await expect(dialog).toBeVisible();
    await page.getByRole("button", { name: "Leave", exact: true }).click();
    await expect(screen(page, "screen-2")).toHaveCount(0);
  });
});

test.describe("Predictive back (Android look)", () => {
  async function push(page: Page): Promise<void> {
    await page.getByRole("button", { name: "Open next screen" }).click();
    await expect(screen(page, "screen-2")).toBeVisible();
  }

  test("progress shows a preview, cancel restores it and commit goes back", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await open(page, "navigation-stackscreen--predictive-back", {
      look: "android",
    }, PHONE);
    await push(page);

    await page.getByRole("button", { name: "Preview back (60%)" }).click();
    await expect(screen(page, "screen-2")).toHaveAttribute(
      "data-previewing",
      /^(|true)$/,
    );

    await page.getByRole("button", { name: "Cancel back" }).click();
    await expect(screen(page, "screen-2")).not.toHaveAttribute(
      "data-previewing",
      /^(|true)$/,
    );
    await expect(screen(page, "screen-2")).toBeVisible();

    await page.getByRole("button", { name: "Preview back (60%)" }).click();
    await page.getByRole("button", { name: "Commit back" }).click();
    await expect(screen(page, "screen-2")).toHaveCount(0);
    await expect(screen(page, "screen-1")).toBeVisible();
  });

  test("with reduced motion there is no preview and a commit goes back at once", async ({ page }) => {
    await open(page, "navigation-stackscreen--predictive-back", {
      look: "android",
    }, PHONE);
    await push(page);
    await page.getByRole("button", { name: "Preview back (60%)" }).click();
    await expect(screen(page, "screen-2")).not.toHaveAttribute(
      "data-previewing",
      /^(|true)$/,
    );
    await page.getByRole("button", { name: "Commit back" }).click();
    await expect(screen(page, "screen-2")).toHaveCount(0);
  });

  test("a commit on the first screen leaves the system to handle it", async ({ page }) => {
    await open(page, "navigation-stackscreen--predictive-back", {
      look: "android",
    }, PHONE);
    await page.getByRole("button", { name: "Commit back" }).click();
    await expect(screen(page, "screen-1")).toBeVisible();
  });
});

test.describe("BackHandler", () => {
  test("nobody takes a back request: the system default", async ({ page }) => {
    await open(page, "navigation-backhandler--default");
    await page.getByRole("button", { name: "Send a back request" }).click();
    await expect(page.getByTestId("result")).toHaveText(
      saying("Back: default"),
    );
  });

  test("a handler with unsent changes vetoes the back", async ({ page }) => {
    await open(page, "navigation-backhandler--default");
    await page.getByRole("button", { name: "Unsent changes" }).click();
    await expect(page.getByTestId("dirty")).toHaveText(
      saying("Unsent changes: on"),
    );
    await page.getByRole("button", { name: "Send a back request" }).click();
    await expect(page.getByTestId("result")).toHaveText(
      saying("Back: handled"),
    );
    await expect(page.getByTestId("vetoes")).toHaveText(saying("Vetoes: 1"));

    await page.getByRole("button", { name: "Unsent changes" }).click();
    await page.getByRole("button", { name: "Send a back request" }).click();
    await expect(page.getByTestId("result")).toHaveText(
      saying("Back: default"),
    );
    await expect(page.getByTestId("vetoes")).toHaveText(saying("Vetoes: 1"));
  });

  test("an open layer closes first and the handler is not asked", async ({ page }) => {
    await open(page, "navigation-backhandler--default");
    await page.getByRole("button", { name: "Unsent changes" }).click();
    await page.getByRole("button", { name: "Open dialog" }).focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "A dialog" });
    await expect(dialog).toBeVisible();

    // The dialog makes the page inert, so the request comes from the back key.
    await page.evaluate(() =>
      globalThis.dispatchEvent(
        new KeyboardEvent("keydown", { key: "BrowserBack" }),
      )
    );
    await expect(dialog).toBeHidden();
    await expect(page.getByTestId("result")).toHaveText(
      saying("Back: handled"),
    );
    await expect(page.getByTestId("vetoes")).toHaveText(saying("Vetoes: 0"));
  });
});

test.describe("AppShell", () => {
  test("a bottom bar when compact, a rail when medium, the sidebar when expanded", async ({ page }) => {
    await open(page, "navigation-appshell--default", { look: "web" }, PHONE);
    const shell = page.locator(".shell");
    await expect(shell).toHaveAttribute("data-window", "compact");
    await expect(page.locator("nav[data-chrome='web']")).toBeVisible();

    await page.setViewportSize({ width: 700, height: 800 });
    await expect(shell).toHaveAttribute("data-window", "medium");
    await expect(page.locator("nav[data-variant='rail']")).toBeVisible();
    await expect(page.locator("nav[data-chrome='web']")).toHaveCount(0);

    await page.setViewportSize({ width: 1100, height: 800 });
    await expect(shell).toHaveAttribute("data-window", "expanded");
    await expect(page.locator("nav[data-variant='full']")).toBeVisible();
  });

  test("the Android look uses the Material bar, and the rail when wide", async ({ page }) => {
    await open(
      page,
      "navigation-appshell--compact",
      { look: "android" },
      PHONE,
    );
    await expect(page.getByRole("navigation", { name: "Main navigation" }))
      .toBeVisible();
    await expect(page.locator("nav[data-look='android']")).toBeVisible();
    await open(page, "navigation-appshell--expanded", { look: "android" }, [
      1100,
      800,
    ]);
    await expect(page.locator("nav[data-variant='rail']")).toBeVisible();
  });

  test("one navigation and one main landmark; a tab changes the content", async ({ page }) => {
    await open(page, "navigation-appshell--compact", { look: "web" }, PHONE);
    await expect(page.getByRole("navigation")).toHaveCount(1);
    await expect(page.getByRole("main")).toHaveCount(1);
    await page.getByRole("navigation").getByRole("button", { name: "Me" })
      .click();
    await expect(page.getByTestId("selected")).toHaveText(
      saying("Selected: me"),
    );
    await expect(page.getByRole("heading", { level: 1, name: "Me" }))
      .toBeVisible();
  });

  test("the second pane shows only when expanded", async ({ page }) => {
    await open(page, "navigation-appshell--expanded", { look: "web" }, [
      1100,
      800,
    ]);
    await expect(page.locator("[data-pane='secondary']")).toBeVisible();
    await open(page, "navigation-appshell--medium", { look: "web" }, [
      1100,
      800,
    ]);
    await expect(page.locator("[data-pane='secondary']")).toHaveCount(0);
  });

  test("game slots sit above the content and above the bar", async ({ page }) => {
    await open(page, "navigation-appshell--game-slots", { look: "web" }, PHONE);
    const strip = (await page.getByText("Question pending: answer due soon")
      .boundingBox())!;
    const main = (await page.getByRole("main").boundingBox())!;
    const back = (await page.getByText("Return to the game").boundingBox())!;
    const bar = (await page.getByRole("navigation").boundingBox())!;
    expect(strip.y + strip.height).toBeLessThanOrEqual(main.y + 1);
    expect(main.y + main.height).toBeLessThanOrEqual(back.y + 1);
    expect(back.y + back.height).toBeLessThanOrEqual(bar.y + 1);
  });

  // The status bar is 54px on the phone of the story. Whoever is at the top of
  // the game takes it once: the role strip, with the map screen below it
  // padding for nothing. A second pad would show as empty colour above the
  // role in the strip (product owner bug, NAT-10: "double top inset right
  // after the game starts").
  test("the role strip takes the top inset once, at the start and after a tab switch", async ({ page }) => {
    await open(page, "navigation-appshell--game-start", { look: "ios" }, [
      390,
      844,
    ]);
    const banner = page.getByRole("region", { name: /hiding/i });
    await expect(banner).toHaveCount(0);

    const measure = () =>
      page.evaluate(() => {
        const phone = document.querySelector(".phone")!;
        const top = phone.getBoundingClientRect().top + phone.clientTop;
        const banner = document.querySelector<HTMLElement>(".banner")!;
        const inner = banner.querySelector<HTMLElement>(".inner")!;
        const screen = document.querySelector<HTMLElement>(
          "[data-stack-screen]",
        )!;
        const probe = document.createElement("div");
        probe.style.paddingBlockStart = "var(--wp-space-300)";
        banner.append(probe);
        const space = parseFloat(getComputedStyle(probe).paddingBlockStart);
        probe.remove();
        return {
          space,
          bannerPadding: parseFloat(getComputedStyle(banner).paddingBlockStart),
          screenPadding: parseFloat(getComputedStyle(screen).paddingBlockStart),
          roleOffset: inner.getBoundingClientRect().top - top,
          bannerTop: banner.getBoundingClientRect().top - top,
        };
      });

    await page.getByRole("button", { name: "Start the game" }).click();
    await expect(banner).toBeVisible();
    await expect(page.locator("[data-stack-screen]")).toHaveCount(1);
    const started = await measure();
    expect(started.bannerTop).toBe(0);
    expect(started.bannerPadding).toBe(54 + started.space);
    expect(started.screenPadding).toBe(0);
    expect(started.roleOffset).toBe(54 + started.space);

    await page.getByRole("button", { name: /^Cards/ }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Cards" }))
      .toBeVisible();
    const switched = await measure();
    expect(switched).toEqual(started);
  });

  test("in a short window the strip folds away while a shell reports a keyboard", async ({ page }) => {
    await page.addInitScript(() => {
      document.addEventListener("readystatechange", () => {
        document.documentElement.style.setProperty(
          "--wp-keyboard-inset",
          "0px",
        );
      }, { once: true });
    });
    const keyboard = (bottom: number) =>
      page.evaluate((b) => {
        document.documentElement.style.setProperty(
          "--wp-keyboard-inset",
          `${b}px`,
        );
        globalThis.dispatchEvent(
          new CustomEvent("keyboardinset", {
            detail: { bottom: b, duration: 0 },
          }),
        );
      }, bottom);
    const strip = page.getByText("Question pending: answer due soon");
    // The fold around the strip's content.
    const fold = page.locator(".strip > .fold");
    const height = () =>
      fold.evaluate((el) => el.getBoundingClientRect().height);

    // A phone in landscape.
    await open(page, "navigation-appshell--game-slots", { look: "android" }, [
      800,
      400,
    ]);
    await expect(strip).toBeVisible();
    const unfolded = await height();
    expect(unfolded).toBeGreaterThan(0);
    await keyboard(250);
    await expect.poll(height).toBe(0);
    await keyboard(0);
    await expect.poll(height).toBe(unfolded);

    // A phone upright keeps the strip.
    const frames = () =>
      page.evaluate(() =>
        new Promise((r) =>
          requestAnimationFrame(() => requestAnimationFrame(r))
        )
      );
    await page.setViewportSize({ width: 400, height: 800 });
    // The media query's change event comes after the resize.
    await frames();
    await keyboard(300);
    await frames();
    await expect(fold).not.toHaveAttribute("data-folded");
    expect(await height()).toBe(unfolded);
  });

  test("with the native chrome the bottom bar is a placeholder at every size", async ({ page }) => {
    await open(
      page,
      "navigation-appshell--native-chrome",
      { look: "ios" },
      PHONE,
    );
    await expect(page.locator("[aria-hidden='true'][data-chrome='native']"))
      .toBeAttached();
    await expect(page.getByRole("navigation", { name: "Main navigation" }))
      .toHaveCount(0);
    await page.locator("[data-native-simulation] .native").getByRole("button", {
      name: "Cards",
    }).click();
    await expect(page.getByTestId("selected")).toHaveText(
      saying("Selected: cards"),
    );
  });
});
