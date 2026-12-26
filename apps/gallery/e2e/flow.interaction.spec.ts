import { expect, type Locator, type Page, test } from "@playwright/test";
import type { GalleryGlobals } from "../src/globals.ts";
import { openStory } from "./stories.ts";

// Interaction tests for the flow, reference, media and session components
// (DS-04c): FlowStepper, FullScreenTakeover, CoachMark, RulesSnippet,
// MediaViewer, QrScanner, ReturnToGameBar and LocationSharingPill. Each test
// opens one story as one frame and waits on page state, never on a timer.

const DESKTOP = [800, 900] as const;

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

/** Opens something from the keyboard, so focus has a trigger to return to in every engine. */
async function activate(page: Page, trigger: Locator): Promise<void> {
  await trigger.focus();
  await page.keyboard.press("Enter");
}

const screen = (page: Page) => page.locator("[data-frame-screen]");
// A message wraps its value in bidi isolation marks. They are not text.
const text = (page: Page, id: string) => page.getByTestId(id);

test.describe("FlowStepper", () => {
  test("shows the step, marks the steps and moves with back and next", async ({ page }) => {
    await open(page, "flow-flowstepper--default");
    await expect(page.getByText("Step 1 of 4")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Choose map" }))
      .toBeVisible();
    // The first step has nothing to go back to.
    await expect(page.getByRole("button", { name: "Back" })).toHaveCount(0);

    const steps = page.getByRole("list", { name: "Steps" }).getByRole(
      "listitem",
    );
    await expect(steps).toHaveCount(4);
    await expect(steps.nth(0)).toHaveAttribute("aria-current", "step");
    await expect(steps.nth(0)).toContainText(
      /Choose map[\u2066-\u2069]*, current step/,
    );
    await expect(steps.nth(1)).toContainText("Set size");

    await page.getByRole("button", { name: "Next step" }).click();
    await expect(page.getByText("Step 2 of 4")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Set size" })).toBeVisible();
    await expect(steps.nth(0)).toContainText(
      /Choose map[\u2066-\u2069]*, done/,
    );
    await expect(steps.nth(1)).toHaveAttribute("aria-current", "step");

    await page.getByRole("button", { name: "Back" }).click();
    await expect(page.getByText("Step 1 of 4")).toBeVisible();
  });

  test("a step that needs attention is named so, and is not only a colour", async ({ page }) => {
    await open(page, "flow-flowstepper--last-step-with-an-error");
    const steps = page.getByRole("list", { name: "Steps" }).getByRole(
      "listitem",
    );
    await expect(steps.nth(1)).toContainText(
      /Set size[\u2066-\u2069]*, needs attention/,
    );
    await expect(steps.nth(3)).toHaveAttribute("aria-current", "step");
    await expect(page.getByText("Step 4 of 4")).toBeVisible();
  });

  test("the title does not move when the back button appears", async ({ page }) => {
    for (const look of ["ios", "android", "web"] as const) {
      await open(page, "flow-flowstepper--default", { look });
      const first = await page.getByRole("heading", { name: "Choose map" })
        .boundingBox();
      await page.getByRole("button", { name: "Next step" }).click();
      await expect(page.getByText("Step 2 of 4")).toBeVisible();
      const heading = page.getByRole("heading", { name: "Set size" });
      await expect(heading).toBeVisible();
      const second = await heading.boundingBox();
      expect(second!.y).toBeCloseTo(first!.y, 0);
      expect(second!.x).toBeCloseTo(first!.x, 0);
    }
  });

  test("a marker of an earlier step goes to that step; later markers are not buttons", async ({ page }) => {
    await open(page, "flow-flowstepper--second-step");
    await expect(page.getByText("Step 2 of 4")).toBeVisible();
    // The current and the later steps are not buttons.
    await expect(
      page.getByRole("button", {
        name: /^Go to step: [\u2066-\u2069]*Set size/,
      }),
    )
      .toHaveCount(0);
    await expect(
      page.getByRole("button", { name: /^Go to step: [\u2066-\u2069]*Invite/ }),
    )
      .toHaveCount(0);
    const earlier = page.getByRole("button", {
      name: /^Go to step: [\u2066-\u2069]*Choose map/,
    });
    await earlier.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByText("Step 1 of 4")).toBeVisible();
    await expect(page.getByRole("button", { name: /^Go to step/ })).toHaveCount(
      0,
    );
  });

  test("back works from the keyboard", async ({ page }) => {
    await open(page, "flow-flowstepper--second-step");
    const back = page.getByRole("button", { name: "Back" });
    await back.focus();
    await page.keyboard.press("Enter");
    await expect(text(page, "current")).toHaveText(/0/);
  });
});

test.describe("FullScreenTakeover", () => {
  test("it moves focus to the title, announces it once and makes the app inert", async ({ page }) => {
    await open(page, "flow-fullscreentakeover--role-change");
    const dialog = page.getByRole("dialog", { name: "You are hiding" });
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute("aria-modal", "true");
    await expect(dialog.locator("[data-initial-focus]")).toBeFocused();
    await expect(screen(page)).toHaveAttribute("inert", "");
    // One assertive announcement, in the live region that stays active.
    const alert = page.locator("[data-wp-live]").getByRole("alert");
    await expect(alert).toHaveText("You are hiding");
    await expect(alert.locator("span")).toHaveCount(1);
  });

  test("a takeover that is not dismissible ignores Escape; its action closes it", async ({ page }) => {
    await open(page, "flow-fullscreentakeover--role-change");
    const dialog = page.getByRole("dialog");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeVisible();
    await expect(page.getByRole("button", { name: "Close" })).toHaveCount(0);
    await page.getByRole("button", { name: "Start hiding" }).click();
    await expect(dialog).toBeHidden();
    await expect(text(page, "acted")).toHaveText(/1/);
    await expect(screen(page)).not.toHaveAttribute("inert", "");
  });

  test("a dismissible one closes with Escape and returns focus to the opener", async ({ page }) => {
    await open(page, "flow-fullscreentakeover--trigger");
    const trigger = page.getByRole("button", { name: "Open", exact: true });
    await activate(page, trigger);
    const dialog = page.getByRole("dialog", { name: "You are hiding" });
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(text(page, "dismissed")).toHaveText(/1/);
    await expect(trigger).toBeFocused();
  });

  test("a dismissible one has a close button, and Tab stays inside", async ({ page }) => {
    await open(page, "flow-fullscreentakeover--paused");
    const dialog = page.getByRole("dialog", { name: "Game paused" });
    await expect(dialog).toBeVisible();
    const close = page.getByRole("button", { name: "Close" });
    await close.focus();
    await page.keyboard.press("Tab");
    await expect(close).toBeFocused();
    await close.click();
    await expect(dialog).toBeHidden();
  });
});

test.describe("CoachMark", () => {
  test("it opens next to its anchor, takes focus and does not block the page", async ({ page }) => {
    await open(page, "flow-coachmark--open");
    const mark = page.getByRole("dialog", { name: "Status sheet" });
    await expect(mark).toBeVisible();
    await expect(page.getByRole("button", { name: "Got it" })).toBeFocused();
    // Nothing behind it is inert: another control still works.
    await expect(screen(page)).not.toHaveAttribute("inert", "");
    await page.getByRole("button", { name: "Share" }).click();
    await expect(text(page, "others")).toHaveText(/1/);
  });

  test("the element it points at still does its own action", async ({ page }) => {
    await open(page, "flow-coachmark--trigger");
    await page.getByRole("button", { name: "Open status" }).click();
    await expect(text(page, "status")).toHaveText(/1/);
  });

  test("Got it dismisses it once and Escape returns focus to the opener", async ({ page }) => {
    await open(page, "flow-coachmark--trigger");
    const trigger = page.getByRole("button", { name: "Open", exact: true });
    await activate(page, trigger);
    const mark = page.getByRole("dialog", { name: "Status sheet" });
    await expect(mark).toBeVisible();
    await page.getByRole("button", { name: "Got it" }).click();
    await expect(mark).toBeHidden();
    await expect(text(page, "dismissed")).toHaveText(/^\D*1\D*$/);

    await activate(page, trigger);
    await expect(mark).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(mark).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  test("a tour shows the position and moves on with Next", async ({ page }) => {
    await open(page, "flow-coachmark--tour");
    const mark = page.getByRole("dialog");
    await expect(mark).toContainText("1 of 2");
    await expect(mark).toContainText("Pull it up for the clock");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(text(page, "step")).toHaveText(/2/);
    await expect(mark).toContainText("2 of 2");
    await expect(mark).toContainText("Ask from here");
    // The last step ends the tour.
    await expect(page.getByRole("button", { name: "Got it" })).toBeVisible();
  });

  test("it stays a popover on a narrow screen", async ({ page }) => {
    await open(page, "flow-coachmark--open", {}, [400, 800]);
    const mark = page.getByRole("dialog", { name: "Status sheet" });
    await expect(mark).toBeVisible();
    await expect(mark).not.toHaveAttribute("aria-modal", "true");
  });
});

test.describe("RulesSnippet", () => {
  test("it keeps the headings and lists, and draws the markup", async ({ page }) => {
    await open(page, "reference-rulessnippet--metric");
    await expect(page.getByRole("heading", { level: 2, name: "Radar" }))
      .toBeVisible();
    await expect(page.getByRole("heading", { level: 3, name: "Asking" }))
      .toBeVisible();
    await expect(page.getByRole("listitem")).toHaveCount(3);
    await expect(page.locator("ol.list")).toBeVisible();
    await expect(page.locator("strong", { hasText: "yes" })).toBeVisible();
  });

  test("units follow the prop, whatever the game uses", async ({ page }) => {
    await open(page, "reference-rulessnippet--metric", { units: "imperial" });
    await expect(page.getByText(/The radius is .*500\s?m/)).toBeVisible();
    await open(page, "reference-rulessnippet--imperial", { units: "metric" });
    await expect(page.getByText(/The radius is .*mi/)).toBeVisible();
  });

  test("without a prop, the game's units apply", async ({ page }) => {
    await open(page, "reference-rulessnippet--default", { units: "metric" });
    await expect(page.getByText(/The radius is .*500\s?m/)).toBeVisible();
    await open(page, "reference-rulessnippet--default", { units: "imperial" });
    await expect(page.getByText(/The radius is .*mi/)).toBeVisible();
  });
});

test.describe("MediaViewer", () => {
  test("opens as a modal on the first item, and Escape returns focus", async ({ page }) => {
    await open(page, "media-mediaviewer--trigger");
    const trigger = page.getByRole("button", { name: "Open media" });
    await activate(page, trigger);
    const viewer = page.getByRole("dialog", { name: "Media viewer" });
    await expect(viewer).toBeVisible();
    await expect(
      viewer.getByRole("img", { name: "A platform sign at a station" }),
    ).toBeVisible();
    await expect(viewer).toContainText("Platform 4");
    await expect(viewer).toContainText("1 of 4");
    await expect(screen(page)).toHaveAttribute("inert", "");
    await page.keyboard.press("Escape");
    await expect(viewer).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  test("previous and next, and the arrow keys, move between items", async ({ page }) => {
    await open(page, "media-mediaviewer--open");
    const viewer = page.getByRole("dialog", { name: "Media viewer" });
    await expect(page.getByRole("button", { name: "Previous" })).toBeDisabled();
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(
      viewer.getByRole("img", { name: "A tram stop with a shelter" }),
    ).toBeVisible();
    await expect(viewer).toContainText("2 of 4");
    await page.keyboard.press("ArrowLeft");
    await expect(
      viewer.getByRole("img", { name: "A platform sign at a station" }),
    ).toBeVisible();
    await page.keyboard.press("ArrowRight");
    await expect(viewer).toContainText("2 of 4");
  });

  test("the arrow keys mirror in right-to-left text", async ({ page }) => {
    await open(page, "media-mediaviewer--open", { locale: "ar" });
    const viewer = page.getByRole("dialog");
    await page.keyboard.press("ArrowLeft");
    await expect(viewer.getByRole("img")).toHaveAccessibleName(/tram/i);
  });

  test("the zoom buttons zoom, and plus and minus do the same from the keyboard", async ({ page }) => {
    await open(page, "media-mediaviewer--open");
    const image = page.getByRole("img", {
      name: "A platform sign at a station",
    });
    const zoomOut = page.getByRole("button", { name: "Zoom out" });
    await expect(zoomOut).toBeDisabled();
    await page.getByRole("button", { name: "Zoom in" }).click();
    await expect(image).toHaveAttribute("style", /--wp-zoom-scale:\s*2/);
    await expect(zoomOut).toBeEnabled();
    await page.keyboard.press("+");
    await expect(image).toHaveAttribute("style", /--wp-zoom-scale:\s*4/);
    await page.keyboard.press("-");
    await expect(image).toHaveAttribute("style", /--wp-zoom-scale:\s*2/);
    await zoomOut.click();
    await expect(image).toHaveAttribute("style", /--wp-zoom-scale:\s*1/);
  });

  test("a double press zooms, and another one fits again", async ({ page }) => {
    await open(page, "media-mediaviewer--open");
    const image = page.getByRole("img");
    await image.dblclick();
    await expect(image).toHaveAttribute("style", /--wp-zoom-scale:\s*2/);
    await image.dblclick();
    await expect(image).toHaveAttribute("style", /--wp-zoom-scale:\s*1/);
  });

  test("a new item starts fitted", async ({ page }) => {
    await open(page, "media-mediaviewer--open");
    await page.getByRole("button", { name: "Zoom in" }).click();
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByRole("img", { name: "A tram stop with a shelter" }))
      .toHaveAttribute(
        "style",
        /--wp-zoom-scale:\s*1/,
      );
  });

  test("share and save report the item, not its address", async ({ page }) => {
    await open(page, "media-mediaviewer--open");
    await page.getByRole("button", { name: "Share" }).click();
    await expect(text(page, "shared")).toHaveText(/platform/);
    await page.getByRole("button", { name: "Save" }).click();
    await expect(text(page, "saved")).toHaveText(/platform/);
  });

  test("it shows no metadata: no title, file name or download name", async ({ page }) => {
    await open(page, "media-mediaviewer--open");
    const viewer = page.getByRole("dialog");
    const image = viewer.locator("img");
    await expect(image).toBeVisible();
    await expect(viewer.locator("[title]")).toHaveCount(0);
    await expect(viewer.locator("[download]")).toHaveCount(0);
    await expect(image).toHaveAttribute("referrerpolicy", "no-referrer");
    await expect(image).toHaveAttribute("draggable", "false");
  });

  test("a withheld item is not drawn: no picture, no caption, no share, no save", async ({ page }) => {
    await open(page, "media-mediaviewer--withheld");
    const viewer = page.getByRole("dialog", { name: "Media viewer" });
    await expect(viewer).toContainText("Not available");
    await expect(viewer.locator("img, video")).toHaveCount(0);
    await expect(page.getByText("Taken at the hiding spot")).toHaveCount(0);
    await expect(page.getByLabel("The hider's photo")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Share" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Save" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Zoom in" })).toHaveCount(0);
    // Nothing of it is in the page, not even its address.
    expect(await page.content()).not.toContain("data:image/svg+xml");
  });

  test("a video uses the platform player and has no zoom", async ({ page }) => {
    await open(page, "media-mediaviewer--video");
    const video = page.getByRole("dialog").locator("video");
    await expect(video).toHaveAttribute("controls", "");
    await expect(video).toHaveAccessibleName("A short clip of a tram arriving");
    await expect(page.getByRole("button", { name: "Zoom in" })).toHaveCount(0);
  });

  test("a single item has no position or previous and next", async ({ page }) => {
    await open(page, "media-mediaviewer--single");
    const viewer = page.getByRole("dialog");
    await expect(viewer).not.toContainText(/\d of \d/);
    await expect(page.getByRole("button", { name: "Previous" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Next", exact: true }))
      .toHaveCount(0);
  });
});

test.describe("QrScanner", () => {
  test("it explains the camera first, then scans and reports the code once", async ({ page }) => {
    await open(page, "media-qrscanner--permission-needed");
    await expect(page.getByRole("heading", { name: "Camera needed" }))
      .toBeVisible();
    await page.getByRole("button", { name: "Allow camera" }).click();
    await expect(text(page, "result")).toHaveText(/JL-4821/);
    await expect(page.locator(".scanner .status")).toHaveText("Code found");
  });

  test("while scanning it shows the hint and a torch that toggles", async ({ page }) => {
    await open(page, "media-qrscanner--scanning");
    await expect(page.locator(".scanner .status")).toHaveText(
      "Point the camera at the invite code.",
    );
    await expect(page.locator("video")).toHaveCount(1);
    const torch = page.getByRole("button", { name: "Torch" });
    await expect(torch).toHaveAttribute("aria-pressed", "false");
    await torch.click();
    await expect(torch).toHaveAttribute("aria-pressed", "true");
    await expect(text(page, "torch")).toHaveText(/on/);
  });

  test("entering the code by hand is offered in every state", async ({ page }) => {
    for (
      const id of [
        "media-qrscanner--permission-needed",
        "media-qrscanner--scanning",
        "media-qrscanner--camera-blocked",
        "media-qrscanner--not-supported",
        "media-qrscanner--native",
      ]
    ) {
      await open(page, id);
      await expect(page.getByRole("button", { name: "Enter code" }))
        .toBeVisible();
    }
    await open(page, "media-qrscanner--scanning");
    await page.getByRole("button", { name: "Enter code" }).click();
    await expect(text(page, "manual")).toHaveText(/1/);
  });

  test("a blocked camera says so and can be tried again", async ({ page }) => {
    await open(page, "media-qrscanner--camera-blocked");
    await expect(page.getByRole("heading", { name: "Camera blocked" }))
      .toBeVisible();
    await expect(page.getByRole("button", { name: "Allow camera" }))
      .toBeVisible();
  });

  test("a device that cannot scan offers only the manual entry", async ({ page }) => {
    await open(page, "media-qrscanner--not-supported");
    await expect(page.getByRole("heading", { name: "Can't scan here" }))
      .toBeVisible();
    await expect(page.getByRole("button", { name: "Allow camera" }))
      .toHaveCount(0);
    await expect(page.getByRole("button", { name: "Enter code" }))
      .toBeVisible();
  });

  test("a native scanner has no preview of its own", async ({ page }) => {
    await open(page, "media-qrscanner--native");
    await page.getByRole("button", { name: "Allow camera" }).click();
    await expect(text(page, "result")).toHaveText(/JL-4821/);
    await expect(page.locator("video")).toHaveCount(0);
  });
});

test.describe("ReturnToGameBar", () => {
  test("the bar is one button that reads as a full summary and reports a press", async ({ page }) => {
    await open(page, "session-returntogamebar--pending");
    const bar = page.getByRole("button", { name: /Return to game/ });
    await expect(bar).toHaveAccessibleName(
      /Return to game.*Testhaven S-Bahn.*Live.*Question waiting.*Not delivered/,
    );
    await bar.focus();
    await page.keyboard.press("Enter");
    await expect(text(page, "presses")).toHaveText(/1/);
  });

  test("each state is named in words, and flags only show when set", async ({ page }) => {
    await open(page, "session-returntogamebar--live");
    const live = page.getByRole("button", { name: /Return to game/ });
    await expect(live).toHaveAccessibleName(/Live/);
    await expect(live).not.toHaveAccessibleName(/Question waiting/);
    await expect(live).not.toHaveAccessibleName(/Not delivered/);
    await open(page, "session-returntogamebar--paused");
    await expect(page.getByRole("button", { name: /Return to game/ }))
      .toHaveAccessibleName(
        /Paused/,
      );
    await open(page, "session-returntogamebar--resting");
    await expect(page.getByRole("button", { name: /Return to game/ }))
      .toHaveAccessibleName(
        /Resting/,
      );
  });
});

test.describe("LocationSharingPill", () => {
  test("it is a button named by its state text, and a press is reported", async ({ page }) => {
    await open(page, "session-locationsharingpill--default");
    const pill = page.getByRole("button", { name: "Sharing" });
    await expect(pill).toBeVisible();
    await pill.click();
    await expect(text(page, "presses")).toHaveText(/1/);
  });

  test("a stale pill says how stale", async ({ page }) => {
    await open(page, "session-locationsharingpill--stale");
    await expect(page.getByRole("button", { name: /^Stale 4/ })).toBeVisible();
  });

  test("every state has a text label", async ({ page }) => {
    await open(page, "session-locationsharingpill--all-states");
    for (
      const label of [
        /^Sharing$/,
        /^Stale 4/,
        /^Not sharing$/,
        /^Private$/,
        /^Paused$/,
        /^Buffering offline$/,
      ]
    ) {
      await expect(page.getByText(label)).toBeVisible();
    }
  });
});
