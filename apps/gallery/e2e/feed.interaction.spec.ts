import { expect, type Locator, type Page, test } from "@playwright/test";
import type { GalleryGlobals } from "../src/globals.ts";
import { openStory } from "./stories.ts";

// Interaction tests for the feed components (DS-07). Time is a fake clock or
// a fake recorder source that moves only with the story's buttons, and every
// test waits on the state it expects, never on a fixed delay.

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

const polite = (page: Page) =>
  page.locator("[data-wp-live] [aria-live='polite']");

// A one pixel picture, for attaching.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAHNCq5QAAAABJRU5ErkJggg==",
  "base64",
);

test.describe("DeliveryStatus", () => {
  test("the ladder: queued, urgent with a countdown, late, failed, delivered", async ({ page }) => {
    await open(page, "feed-deliverystatus-and-outboxsheet--ladder");
    await expect(page.getByText("Not sent yet").first()).toBeVisible();
    const urgent = page.getByRole("alert").filter({ hasText: "Not delivered" });
    await expect(urgent).toHaveCount(1);
    await expect(urgent).toContainText("Not delivered");
    await expect(urgent).toContainText(
      "The server counts this when it receives it.",
    );
    await expect(urgent.getByRole("button", { name: "Retry now" }))
      .toBeVisible();
    await expect(page.getByText("Late. It counts when the server receives it."))
      .toHaveCount(2);
    await expect(
      page.getByText("The hider started a Move while you were offline."),
    )
      .not.toHaveCount(0);
    await expect(page.getByText(/Retrying .*10 sec/)).toBeVisible();

    // Five minutes later the deadline has passed: the block is no longer urgent.
    const minute = page.getByRole("button", { name: "Forward 1m" });
    for (let i = 0; i < 5; i++) await press(minute);
    await expect(page.getByRole("alert").filter({ hasText: "Not delivered" }))
      .toHaveCount(0);
    await expect(page.getByText("Late. It counts when the server receives it."))
      .toHaveCount(4);
  });

  test("a delivered check goes quiet after two seconds of clock time", async ({ page }) => {
    await open(page, "feed-deliverystatus-and-outboxsheet--ladder");
    await expect(page.getByText("Delivered", { exact: true })).toHaveCount(2);
    const ten = page.getByRole("button", { name: "Forward 10s" });
    await press(ten);
    await expect(page.getByText("Delivered", { exact: true })).toHaveCount(0);
  });
});

test.describe("OutboxSheet", () => {
  test("pins the deadline item first, then oldest first, and retries and discards", async ({ page }) => {
    await open(page, "feed-deliverystatus-and-outboxsheet--outbox");
    const dialog = page.getByRole("dialog");
    const rows = dialog.getByRole("listitem");
    await expect(rows).toHaveCount(4);
    await expect(rows.nth(0)).toContainText("Answer to the radar question");
    await expect(rows.nth(1)).toContainText("Message to Everyone");
    await expect(rows.nth(2)).toContainText("Reaction");
    await expect(rows.nth(3)).toContainText("Photo for the curse");
    await expect(rows.nth(3)).toContainText(
      "The hider started a Move while you were offline.",
    );
    await expect(rows.nth(0).getByRole("button", { name: "Discard" }))
      .toHaveCount(0);

    await press(rows.nth(1).getByRole("button", { name: "Retry now" }));
    await expect(page.getByText("1 retry")).toBeVisible();
    await expect(rows.nth(1)).toContainText("Sending");

    // Discard is held, with what it does, and a press does nothing.
    const discard = rows.nth(2).getByRole("button", { name: "Discard" });
    await press(discard);
    await expect(rows).toHaveCount(4);
    await expect(page.getByRole("button", { name: "Yes, discard" }))
      .toHaveCount(0);
    await expect(rows.nth(2)).toContainText(
      "Deletes the unsent change from this device.",
    );
    await discard.focus();
    await page.keyboard.down("Enter");
    await expect(rows).toHaveCount(3);
    await page.keyboard.up("Enter");
    await expect(dialog).not.toContainText("Reaction");
  });

  test("an empty outbox says so", async ({ page }) => {
    await open(page, "feed-deliverystatus-and-outboxsheet--outbox-empty");
    await expect(page.getByRole("dialog")).toContainText("Nothing is waiting.");
    await expect(page.getByRole("button", { name: "Retry all" })).toHaveCount(
      0,
    );
  });
});

test.describe("messages", () => {
  test("text is drawn from the tree: marks, lists, safe links only", async ({ page }) => {
    await open(page, "feed-messages--text-bubbles");
    const link = page.getByRole("link", { name: "the rulebook" });
    await expect(link).toHaveAttribute("href", "https://example.test/rules");
    await expect(link).toHaveAttribute("rel", /nofollow/);
    await expect(page.locator("strong", { hasText: "ask radar first" }))
      .toBeVisible();
    await expect(page.locator("em", { hasText: "thermometer" })).toBeVisible();
    await expect(page.locator("s", { hasText: "matching" })).toBeVisible();
    await expect(page.locator("code", { hasText: "tram 4" })).toBeVisible();
    await expect(page.locator(".rich ol > li")).toHaveCount(3);
    // The unsafe link is text, not a link.
    await expect(page.getByText("the unsafe link")).toBeVisible();
    await expect(page.locator("a[href^='javascript']")).toHaveCount(0);
    await expect(page.getByText("Message deleted")).toBeVisible();
    await expect(page.getByText("edited")).toBeVisible();
  });

  test("a message in the outbox is dashed and says why; a failed one has retry", async ({ page }) => {
    await open(page, "feed-messages--delivery-states");
    await expect(page.locator(".bubble[data-waiting]")).toHaveCount(2);
    await expect(page.getByText(/Not sent yet\. Queued .*3 min/)).toBeVisible();
    await expect(page.getByText("Not sent", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "What happened?" }))
      .toBeVisible();
    await expect(page.getByRole("button", { name: "Retry now" })).toHaveCount(
      2,
    );
  });

  test("media: a grid of four with the rest counted, and each upload state in words", async ({ page }) => {
    await open(page, "feed-messages--media-messages");
    await expect(page.getByText("+2")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "A platform with a bench." }).first(),
    ).toBeVisible();
    // A file that waits is a small clock in the corner, named for the reason:
    // its turn, or no connection. It is not an error, and covers nothing.
    await expect(page.getByLabel("Waiting to send")).toBeVisible();
    await expect(page.getByLabel("Sends when you're back online"))
      .toBeVisible();
    await expect(page.getByRole("progressbar", { name: "Paused" }))
      .toBeVisible();
    await expect(page.getByLabel("Upload failed")).toBeVisible();
    await expect(page.getByRole("progressbar", { name: "Uploading" }))
      .toBeVisible();
    await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
    await expect(page.getByText("Processing")).toBeVisible();
    // A file that is still uploading cannot be opened.
    const own = page.getByRole("group", { name: /^You, / }).first();
    await expect(own.getByRole("button", { name: /platform|tram/ }))
      .toHaveCount(0);
  });

  test("a picture shows its small preview blurred, then the sharp one fades in", async ({ page }) => {
    await open(page, "feed-messages--picture-bubble");
    const picture = page.locator("span.picture[data-state]").first();
    // The preview is there at once, blurred: never an empty box.
    await expect(picture).toHaveAttribute("data-state", "placeholder");
    await expect(picture.locator("img").first()).toHaveCSS(
      "filter",
      /blur\(/,
    );
    await press(page.getByRole("button", { name: "Load the sharp picture" }));
    await expect(picture).toHaveAttribute("data-state", "sharp");
    // The sharp picture is shown whole, and the preview is no longer blurred
    // into view: the picture opens like any other.
    const sharp = picture.locator("img.large");
    await expect(sharp).toHaveCSS("opacity", "1");
  });

  test("a picture the worker has not finished stays a blurred preview with a processing badge", async ({ page }) => {
    await open(page, "feed-messages--picture-processing");
    const picture = page.locator("[data-state='preview']");
    await expect(picture).toBeVisible();
    await expect(picture.locator("img").first()).toHaveCSS(
      "filter",
      /blur\(/,
    );
    // Small, in the corner, named: not a spinner on an empty box.
    await expect(page.getByText("Processing")).toBeVisible();
    // It cannot be opened until there is something to open.
    await expect(page.getByRole("button", { name: /platform|tram/ }))
      .toHaveCount(0);
  });

  test("a picture that failed to process says so over the preview, and can be tried again", async ({ page }) => {
    await open(page, "feed-messages--picture-failed");
    await expect(page.locator("[data-state='preview']")).toBeVisible();
    await expect(page.getByLabel("Upload failed")).toBeVisible();
    await press(page.getByRole("button", { name: "Try again" }));
    await expect(page.getByTestId("retried")).toHaveAttribute(
      "data-count",
      "1",
    );
  });

  test("a location pin shows no coordinates and offers the map and directions", async ({ page }) => {
    await open(page, "feed-messages--location-pins");
    await expect(page.getByRole("button", { name: "Show on map" }))
      .toBeVisible();
    await expect(page.getByRole("button", { name: "Directions" }))
      .toBeVisible();
    await expect(page.getByText("Accurate to")).toBeVisible();
    await expect(page.getByText(/\d+\.\d{3,}/)).toHaveCount(0);
  });

  test("system lines: reconciled warns, the catch-up summary opens to jump links", async ({ page }) => {
    await open(page, "feed-messages--system-events");
    await expect(page.getByText("Changed while you were offline"))
      .toBeVisible();
    await expect(page.getByText("Your question was not sent")).toBeVisible();
    const summary = page.getByRole("button", {
      name:
        /While you were offline .*12 min.*2 questions asked, 1 curse cast.*14 messages/,
    });
    await expect(summary).toHaveAttribute("aria-expanded", "false");
    await press(summary);
    await expect(summary).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByRole("button", { name: "Jump to" })).toHaveCount(3);
  });

  test("a rich card has one summary and a way to its detail page", async ({ page }) => {
    await open(page, "feed-messages--rich-cards");
    const card = page.getByRole("region", {
      name: "Radar question. Waiting for the answer.",
    });
    await expect(card).toHaveCount(3);
    await expect(card.first().getByRole("button", { name: /Radar question/ }))
      .toBeVisible();
    await expect(page.getByRole("alert").filter({ hasText: "Not delivered" }))
      .toBeVisible();
  });

  test("reactions: own is pressed and named as yours, others are plain", async ({ page }) => {
    await open(page, "feed-messages--reactions");
    const own = page.getByRole("button", {
      name: /\u{1F44D}\D*3\D*reactions, including yours/u,
    }).first();
    await expect(own).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.getByRole("button", { name: /\u{1F602}\D*1\D*reaction$/u }),
    )
      .toHaveAttribute("aria-pressed", "false");
  });
});

test.describe("VoiceMessage", () => {
  test("plays, scrubs from the keyboard and changes speed", async ({ page }) => {
    await open(page, "feed-messages--voice-playback");
    const play = page.getByRole("button", {
      name: "Play voice message, 42 seconds",
    });
    await expect(page.getByRole("img", { name: "Not played yet" }))
      .toBeVisible();
    await press(play);
    const pause = page.getByRole("button", { name: "Pause voice message" });
    await expect(pause).toBeVisible();
    await expect(page.getByRole("img", { name: "Not played yet" })).toHaveCount(
      0,
    );

    await press(page.getByRole("button", { name: "Advance 5s" }));
    await expect(page.getByText("Playing at 5s")).toBeVisible();
    const slider = page.getByRole("slider", { name: "Position" });
    await expect(slider).toHaveAttribute("aria-valuetext", "00:05 of 00:42");

    await slider.focus();
    await slider.press("ArrowRight");
    await expect(page.getByText("Playing at 6s")).toBeVisible();

    await press(page.getByRole("button", { name: /^Playback speed \D*1\D*×/ }));
    await expect(page.getByRole("button", { name: /^Playback speed \D*1\.5/ }))
      .toBeVisible();

    await press(pause);
    await expect(page.getByRole("button", { name: /^Play voice message/ }))
      .toBeVisible();
  });

  test("before the worker is done: flat bars and Processing, no scrubber", async ({ page }) => {
    await open(page, "feed-messages--voice-processing");
    await expect(page.getByText("Processing")).toBeVisible();
    await expect(page.getByRole("slider")).toHaveCount(1);
  });

  test("the sender sees who played it, and a failed upload can retry", async ({ page }) => {
    await open(page, "feed-messages--voice-states");
    await expect(page.getByText(/^Played by /)).toBeVisible();
    await expect(page.getByText("Upload failed")).toBeVisible();
    await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
    await expect(page.getByRole("progressbar", { name: "Uploading" }))
      .toBeVisible();
  });
});

test.describe("Composer", () => {
  test("the mic shows until there is something to send; sending clears the field", async ({ page }) => {
    await open(page, "feed-composer--interactive");
    const field = page.getByRole("textbox", {
      name: rx("Message to Everyone"),
    });
    const mic = page.getByRole("button", { name: "Record voice message" });
    const send = page.getByRole("button", { name: "Send message" });
    await expect(mic).toBeVisible();
    await expect(send).toHaveCount(0);

    await field.fill("On my way");
    await expect(mic).toHaveCount(0);
    await expect(send).toBeEnabled();
    await press(send);
    await expect(page.getByText("1 message sent")).toBeVisible();
    await expect(field).toHaveValue("");
    await expect(mic).toBeVisible();
  });

  test("Enter sends with a mouse, Shift+Enter makes a line", async ({ page }) => {
    await open(page, "feed-composer--interactive");
    const field = page.getByRole("textbox", {
      name: rx("Message to Everyone"),
    });
    await field.fill("one");
    await field.press("Shift+Enter");
    await field.pressSequentially("two");
    await expect(field).toHaveValue("one\ntwo");
    await field.press("Enter");
    await expect(page.getByText("1 message sent")).toBeVisible();
  });

  test("the soft block is held through and the override goes out with the message", async ({ page }) => {
    await open(page, "feed-composer--soft-block");
    await expect(
      page.getByText(
        "The Curse of the Zipped Lip is active. Seekers may not speak.",
      ),
    ).toBeVisible();
    // The plain send is off, and Enter does not send through it.
    await expect(page.getByRole("button", { name: "Send message" }))
      .toHaveAttribute("aria-disabled", "true");
    const field = page.getByRole("textbox", {
      name: rx("Message to Everyone"),
    });
    await field.press("Enter");
    await expect(page.getByText("1 message sent")).toHaveCount(0);
    // A press of "Send anyway" is no hold. The text is kept.
    const anyway = page.getByRole("button", { name: "Send anyway" });
    await press(anyway);
    await expect(page.getByText("1 message sent")).toHaveCount(0);
    await expect(field).toHaveValue("On my way");
    await expect(page.getByRole("button", { name: "Cancel" })).toHaveCount(0);
    await anyway.focus();
    await page.keyboard.down("Enter");
    await expect(page.getByText("1 message sent")).toBeVisible();
    await page.keyboard.up("Enter");
    await expect(page.getByText("1 sent anyway")).toBeVisible();
  });

  test("offline keeps sending on and says the message goes out later", async ({ page }) => {
    await open(page, "feed-composer--offline");
    await expect(page.getByText("Messages will send when you are back online."))
      .toBeVisible();
    await press(page.getByRole("button", { name: "Send message" }));
    await expect(page.getByText("1 message sent")).toBeVisible();
    await press(page.getByRole("button", { name: "Go online" }));
    await expect(page.getByText("Messages will send when you are back online."))
      .toHaveCount(0);
  });

  test("attachments start uploading and can be removed", async ({ page }) => {
    await open(page, "feed-composer--interactive");
    await page.locator("input[type=file]").first().setInputFiles({
      name: "a.png",
      mimeType: "image/png",
      buffer: PNG,
    });
    const tray = page.getByRole("list", { name: "Attachments" });
    await expect(tray.getByRole("listitem")).toHaveCount(1);
    await expect(tray.getByRole("progressbar", { name: "Uploading" }))
      .toBeVisible();
    await expect(page.getByText("Attachments are still uploading."))
      .toBeVisible();
    // With an attachment the mic gives way to send.
    await expect(page.getByRole("button", { name: "Send message" }))
      .toBeEnabled();
    await press(tray.getByRole("button", { name: rx("Remove Photo") }));
    await expect(tray.getByRole("listitem")).toHaveCount(0);
  });

  test("the attach menu offers camera, library and location", async ({ page }) => {
    await open(page, "feed-composer--interactive");
    await press(page.getByRole("button", { name: "Attach" }));
    const menu = page.getByRole("menu", { name: "Attach" });
    await expect(menu.getByRole("menuitem")).toHaveText([
      "Take a photo",
      "Choose from library",
      "Share my location",
    ]);
    await press(menu.getByRole("menuitem", { name: "Share my location" }));
    await expect(
      page.getByRole("list", { name: "Attachments" }).getByRole("listitem"),
    ).toHaveCount(1);
  });

  test("a reply shows what is answered and can be dropped", async ({ page }) => {
    await open(page, "feed-composer--replying");
    await expect(page.getByText(/^Replying to /)).toBeVisible();
    await press(page.getByRole("button", { name: "Cancel reply" }));
    await expect(page.getByText(/^Replying to /)).toHaveCount(0);
  });

  test("a read-only channel keeps the field off and says why", async ({ page }) => {
    await open(page, "feed-composer--disabled");
    await expect(page.getByRole("textbox", { name: "Message" })).toBeDisabled();
    await expect(
      page.getByText("The hider started a Move while you were offline."),
    ).toBeVisible();
  });

  test("a hider gets the voice hint once", async ({ page }) => {
    await open(page, "feed-composer--hider-voice-hint");
    await expect(page.getByText("Seekers can hear this.")).toBeVisible();
    await press(page.getByRole("button", { name: "Got it" }));
    await expect(page.getByText("Seekers can hear this.")).toHaveCount(0);
  });
});

test.describe("VoiceRecorder", () => {
  const mic = (page: Page) =>
    page.getByRole("button", { name: "Record voice message" });
  const panel = (page: Page) =>
    page.getByRole("group", { name: "Recording voice message" });
  // The harness buttons are pressed without moving the mouse, so a held press stays held.
  const advance = (page: Page, label: string) =>
    page.getByRole("button", { name: label }).dispatchEvent("click");

  test("the keyboard starts a hands-free recording; send hands it over", async ({ page }) => {
    await open(page, "feed-composer--recorder");
    await press(mic(page));
    await expect(panel(page)).toBeVisible();
    await expect(polite(page)).toContainText("Recording locked");
    // Focus follows the recording to Send.
    await expect(page.getByRole("button", { name: "Send voice message" }))
      .toBeFocused();
    await press(page.getByRole("button", { name: "Advance 10s" }));
    await expect(page.getByRole("timer")).toHaveAccessibleName(
      "Recording, 10 seconds",
    );
    // The time left only shows in the last minute.
    await expect(panel(page)).not.toContainText("left");
    await press(page.getByRole("button", { name: "Send voice message" }));
    await expect(page.getByText("1 recording handed over")).toBeVisible();
    await expect(page.getByText("Last recording: 10s")).toBeVisible();
    await expect(panel(page)).toHaveCount(0);
  });

  test("hold, then release: records for as long as it was held", async ({ page }) => {
    await open(page, "feed-composer--recorder");
    const box = (await mic(page).boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await expect(panel(page)).toBeVisible();
    await expect(panel(page)).toContainText("Slide to cancel");
    await advance(page, "Advance 10s");
    await page.mouse.up();
    await expect(page.getByText("1 recording handed over")).toBeVisible();
    await expect(page.getByText("Last recording: 10s")).toBeVisible();
    await expect(page.getByText(rx("Haptics: start"))).toBeVisible();
  });

  test("pause and resume keep one recording; paused time does not count", async ({ page }) => {
    await open(page, "feed-composer--recorder");
    await press(mic(page));
    await expect(page.getByRole("button", { name: "Send voice message" }))
      .toBeFocused();
    await advance(page, "Advance 1s");
    const pause = page.getByRole("button", { name: "Pause recording" });
    await press(pause);
    await expect(polite(page)).toContainText("Recording paused.");
    // The same button now resumes, and keeps the focus.
    const resume = page.getByRole("button", { name: "Resume recording" });
    await expect(resume).toBeFocused();
    await advance(page, "Advance 10s");
    await expect(page.getByRole("timer")).toHaveAccessibleName(
      "Recording, 1 second",
    );
    await press(resume);
    await expect(polite(page)).toContainText("Recording again.");
    await advance(page, "Advance 10s");
    await expect(page.getByRole("timer")).toHaveAccessibleName(
      "Recording, 11 seconds",
    );
    await press(page.getByRole("button", { name: "Send voice message" }));
    await expect(page.getByText("1 recording handed over")).toBeVisible();
    await expect(page.getByText("Last recording: 11s")).toBeVisible();
  });

  test("Escape discards a recording and focus goes back to the mic", async ({ page }) => {
    await open(page, "feed-composer--recorder");
    await press(mic(page));
    await expect(page.getByRole("button", { name: "Send voice message" }))
      .toBeFocused();
    await page.keyboard.press("Escape");
    await expect(panel(page)).toHaveCount(0);
    await expect(page.getByText("1 recording discarded")).toBeVisible();
    await expect(mic(page)).toBeFocused();
    await expect(polite(page)).toContainText("Recording discarded.");
  });

  test("Escape also discards a held recording", async ({ page }) => {
    await open(page, "feed-composer--recorder");
    const box = (await mic(page).boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await expect(panel(page)).toBeVisible();
    await advance(page, "Advance 10s");
    await page.keyboard.press("Escape");
    await page.mouse.up();
    await expect(page.getByText("1 recording discarded")).toBeVisible();
    await expect(page.getByText("0 recordings handed over")).toBeVisible();
  });

  test("a tap with a finger records nothing and says to hold", async ({ page }) => {
    await open(page, "feed-composer--recorder");
    const box = (await mic(page).boundingBox())!;
    const at = {
      pointerId: 7,
      pointerType: "touch",
      isPrimary: true,
      button: 0,
      clientX: box.x + box.width / 2,
      clientY: box.y + box.height / 2,
    };
    await mic(page).dispatchEvent("pointerdown", at);
    await expect(panel(page)).toBeVisible();
    await mic(page).dispatchEvent("pointerup", at);
    // The bubble over the mic; the announcement is its copy for screen readers.
    await expect(
      page.locator("[aria-hidden=true]").getByText(
        "Hold to record, release to send",
      ),
    ).toBeVisible();
    await expect(polite(page)).toContainText(
      "Hold to record, release to send",
    );
    await expect(panel(page)).toHaveCount(0);
    await expect(page.getByText("0 recordings handed over")).toBeVisible();
    await expect(page.getByText("0 recordings discarded")).toBeVisible();
  });

  test("a held finger records like a held mouse", async ({ page }) => {
    await open(page, "feed-composer--recorder");
    const box = (await mic(page).boundingBox())!;
    const at = {
      pointerId: 8,
      pointerType: "touch",
      isPrimary: true,
      button: 0,
      clientX: box.x + box.width / 2,
      clientY: box.y + box.height / 2,
    };
    await mic(page).dispatchEvent("pointerdown", at);
    await expect(panel(page)).toContainText("Slide to cancel");
    await advance(page, "Advance 10s");
    await mic(page).dispatchEvent("pointerup", at);
    await expect(page.getByText("1 recording handed over")).toBeVisible();
  });

  test("a recording with nothing in it is not sent, and says so", async ({ page }) => {
    await open(page, "feed-composer--recorder-silent-input");
    const box = (await mic(page).boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await expect(panel(page)).toBeVisible();
    await advance(page, "Advance 10s");
    await page.mouse.up();
    await expect(
      page.locator("[aria-hidden=true]").getByText(
        "Nothing was recorded. Check the microphone.",
      ),
    ).toBeVisible();
    await expect(polite(page)).toContainText("Nothing was recorded.");
    await expect(page.getByText("0 recordings handed over")).toBeVisible();
  });

  test("a quick click with a mouse locks it, hands free", async ({ page }) => {
    await open(page, "feed-composer--recorder");
    const box = (await mic(page).boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await expect(panel(page)).toBeVisible();
    await page.mouse.up();
    await expect(page.getByRole("button", { name: "Send voice message" }))
      .toBeVisible();
    await expect(page.getByText("0 recordings handed over")).toBeVisible();
  });

  test("a held press under a second is dropped without a message", async ({ page }) => {
    await open(page, "feed-composer--recorder");
    const box = (await mic(page).boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await expect(panel(page)).toBeVisible();
    await advance(page, "Advance 500ms");
    await page.mouse.up();
    // Half a second is held, not tapped, and under a second: not sent, and
    // the bubble says why.
    await expect(panel(page)).toHaveCount(0);
    await expect(polite(page)).toContainText("Too short to send.");
    await expect(page.getByText("1 press too short")).toBeVisible();
    await expect(page.getByText("0 recordings handed over")).toBeVisible();
  });

  test("sliding to the cancel side discards", async ({ page }) => {
    await open(page, "feed-composer--recorder");
    const box = (await mic(page).boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await expect(panel(page)).toBeVisible();
    await advance(page, "Advance 10s");
    await page.mouse.move(x - 150, y, { steps: 5 });
    await page.mouse.up();
    await expect(panel(page)).toHaveCount(0);
    await expect(page.getByText("1 recording discarded")).toBeVisible();
    await expect(page.getByText("0 recordings handed over")).toBeVisible();
    await expect(page.getByText(rx("Haptics: start threshold cancel")))
      .toBeVisible();
    await expect(polite(page)).toContainText("Recording discarded.");
  });

  test("sliding up locks it", async ({ page }) => {
    await open(page, "feed-composer--recorder");
    const box = (await mic(page).boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await expect(panel(page)).toBeVisible();
    await page.mouse.move(x, y - 100, { steps: 5 });
    await page.mouse.up();
    await expect(page.getByRole("button", { name: "Send voice message" }))
      .toBeVisible();
    await expect(page.getByText(rx("Haptics: start threshold lock")))
      .toBeVisible();
    await expect(polite(page)).toContainText("Recording locked");
    await expect(page.getByRole("button", { name: "Discard recording" }))
      .toBeVisible();
    await press(page.getByRole("button", { name: "Discard recording" }));
    await expect(panel(page)).toHaveCount(0);
    await expect(page.getByText("1 recording discarded")).toBeVisible();
  });

  test("the limit stops the recording and hands it over", async ({ page }) => {
    await open(page, "feed-composer--recorder-short-limit");
    await press(mic(page));
    await press(page.getByRole("button", { name: "Advance 10s" }));
    await expect(panel(page)).toBeVisible();
    await expect(panel(page)).toContainText("00:10 left");
    await press(page.getByRole("button", { name: "Advance 10s" }));
    await expect(page.getByText("1 recording handed over")).toBeVisible();
    await expect(polite(page)).toContainText("Time limit reached");
  });

  test("without permission the mic asks the screen to open the primer", async ({ page }) => {
    await open(page, "feed-composer--recorder-needs-permission");
    await press(mic(page));
    await expect(page.getByText("1 permission request")).toBeVisible();
    await expect(panel(page)).toHaveCount(0);
    await press(page.getByRole("button", { name: "Grant the microphone" }));
    await press(mic(page));
    await expect(panel(page)).toBeVisible();
  });
});

test.describe("FeedList", () => {
  const scroller = (page: Page) => page.getByRole("feed");
  const scrollTo = (page: Page, where: "top" | "bottom" | number) =>
    scroller(page).evaluate((el, target) => {
      el.scrollTop = target === "top"
        ? 0
        : target === "bottom"
        ? el.scrollHeight
        : el.scrollHeight - el.clientHeight - target;
    }, where);

  test("opens at the bottom when what follows the unread line fits on screen", async ({ page }) => {
    await open(page, "feed-feedlist--interactive");
    await expect(page.getByRole("separator")).toContainText("2 new messages");
    await expect(page.getByRole("separator")).toBeInViewport();
    await expect(page.getByRole("article").last()).toBeInViewport();
    await expect(page.getByRole("article").last()).toContainText(
      "Anyone near the station?",
    );
    await expect(page.getByRole("button", { name: "Jump to latest" }))
      .toHaveCount(0);
  });

  test("opens with the unread line a quarter of the way down when a screenful follows it", async ({ page }) => {
    await open(page, "feed-feedlist--long-unread");
    const line = page.getByRole("separator");
    await expect(line).toContainText("2 new messages");
    await expect(line).toBeInViewport();
    await expect.poll(() => scroller(page).evaluate((el) => el.scrollTop))
      .toBeGreaterThan(0);
    const [box, area] = await Promise.all([
      line.boundingBox(),
      scroller(page).boundingBox(),
    ]);
    const from = (box!.y - area!.y) / area!.height;
    expect(from).toBeGreaterThan(0.1);
    expect(from).toBeLessThan(0.4);
    // It is not at the bottom: the pill offers the latest.
    await press(page.getByRole("button", { name: "Jump to latest" }));
    await expect(page.getByRole("article").last()).toContainText(
      "Anyone near the station?",
    );
  });

  test("new messages while scrolled up do not move the page; the pill counts them", async ({ page }) => {
    await open(page, "feed-feedlist--interactive");
    await scrollTo(page, 400);
    await expect(page.getByRole("button", { name: "Jump to latest" }))
      .toBeVisible();
    const before = await scroller(page).evaluate((el) => el.scrollTop);

    await press(page.getByRole("button", { name: "Someone writes" }));
    await expect(page.getByRole("button", { name: "1 new message" }))
      .toBeVisible();
    await press(page.getByRole("button", { name: "Someone writes" }));
    await expect(page.getByRole("button", { name: "2 new messages" }))
      .toBeVisible();
    expect(await scroller(page).evaluate((el) => el.scrollTop)).toBe(before);
    await expect(polite(page)).toContainText("2 new messages");

    await press(page.getByRole("button", { name: "2 new messages" }));
    await expect(
      page.getByRole("button", { name: /new message|Jump to latest/ }),
    ).toHaveCount(0);
    await expect(page.getByRole("article").last()).toContainText(/\s2\s/);
  });

  test("the viewer's own message scrolls into view even when scrolled up", async ({ page }) => {
    await open(page, "feed-feedlist--interactive");
    await scrollTo(page, 400);
    await press(page.getByRole("button", { name: "Send a message" }));
    await expect(
      page.getByRole("button", { name: /new message|Jump to latest/ }),
    ).toHaveCount(0);
    await expect(page.getByRole("article").last()).toBeInViewport();
  });

  test("earlier pages load at the top, keep the place, and stop when there are no more", async ({ page }) => {
    await open(page, "feed-feedlist--interactive");
    await scrollTo(page, "top");
    await expect(page.getByText("1 page of earlier messages loaded"))
      .toBeVisible();
    // The list kept its place: the top is no longer at 0.
    await expect.poll(() => scroller(page).evaluate((el) => el.scrollTop))
      .toBeGreaterThan(200);
    await scrollTo(page, "top");
    await expect(page.getByText("2 pages of earlier messages loaded"))
      .toBeVisible();
    await expect.poll(() => scroller(page).evaluate((el) => el.scrollTop))
      .toBeGreaterThan(200);
    await scrollTo(page, "top");
    await expect(page.getByText("2 pages of earlier messages loaded"))
      .toBeVisible();
  });

  test("only the items near the viewport are in the page", async ({ page }) => {
    await open(page, "feed-feedlist--interactive");
    await scrollTo(page, "top");
    await expect(page.getByText("1 page of earlier messages loaded"))
      .toBeVisible();
    await scrollTo(page, "top");
    await expect(page.getByText("2 pages of earlier messages loaded"))
      .toBeVisible();
    await scrollTo(page, "bottom");
    // 13 items and two pages of 12 make 37; only a window of them is drawn.
    await expect(page.getByRole("article").last()).toContainText(
      "Anyone near the station?",
    );
    const drawn = await page.getByRole("article").count();
    expect(drawn).toBeLessThan(37);
    expect(drawn).toBeGreaterThan(3);
    await expect(page.getByRole("article").first()).toHaveAttribute(
      "aria-setsize",
      "37",
    );
  });

  test("a queued message retries from the feed", async ({ page }) => {
    await open(page, "feed-feedlist--interactive");
    const retry = page.getByRole("button", { name: "Retry now" });
    await expect(retry).toBeVisible();
    await press(retry);
    await expect(retry).toHaveCount(0);
  });

  test("a reaction is added from the reaction button's pill", async ({ page }) => {
    await open(page, "feed-feedlist--interactive");
    await press(page.getByRole("button", { name: "Someone writes" }));
    const last = page.getByRole("article").last();
    await press(last.getByRole("button", { name: "Add reaction" }));
    await press(page.getByRole("button", { name: /React with .*\u{1F44D}/u }));
    await expect(
      last.getByRole("button", { name: /\u{1F44D}\D*1\D*reaction, yours/u }),
    )
      .toHaveAttribute("aria-pressed", "true");
    await press(
      last.getByRole("button", { name: /\u{1F44D}\D*1\D*reaction, yours/u }),
    );
    await expect(last.getByRole("button", { name: /\u{1F44D}/u })).toHaveCount(
      0,
    );
  });

  test("the feed is a feed of articles and an empty one says so", async ({ page }) => {
    await open(page, "feed-feedlist--short");
    await expect(page.getByRole("feed", { name: "Messages" })).toBeVisible();
    await expect(page.getByRole("article")).toHaveCount(4);
    await open(page, "feed-feedlist--empty");
    await expect(page.getByText("No messages yet.")).toBeVisible();
  });

  test("a heading for each day, with the year only for last year", async ({ page }) => {
    await open(page, "feed-feedlist--days");
    // The list opens on the unread line: the drawn window is the newer days.
    await scrollTo(page, "top");
    const days = scroller(page).getByRole("heading", { level: 3 });
    await expect(days).toHaveText([
      rx("Wed, Dec 31, 2025"),
      rx("Thu, Jan 1"),
      rx("Wed, Jun 10"),
      "Yesterday",
      "Today",
    ]);
    await expect(days.first().locator("time")).toHaveAttribute(
      "datetime",
      "2025-12-31",
    );
  });

  test("the day pill sits above the new messages line on the same spot", async ({ page }) => {
    await open(page, "feed-feedlist--days");
    const today = scroller(page).getByRole("heading", { name: "Today" });
    const line = scroller(page).getByRole("separator");
    await expect(line).toContainText("3 new messages");
    const before = await today.evaluate((heading) => {
      const separator = document.querySelector("[role='separator']")!;
      return Boolean(
        heading.compareDocumentPosition(separator) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      );
    });
    expect(before).toBe(true);
    const [pill, divider] = await Promise.all([
      today.boundingBox(),
      line.boundingBox(),
    ]);
    expect(pill!.y + pill!.height).toBeLessThanOrEqual(divider!.y);
  });

  test("while scrolling, the day floats at the top and the next day pushes it out", async ({ page }) => {
    await open(page, "feed-feedlist--days");
    const floating = page.locator("[data-floating]");
    await scrollTo(page, "top");
    // At the top the first day's own pill shows, so nothing floats.
    await expect(floating).toBeHidden();
    // Scroll the "Yesterday" pill a little past the top edge.
    await scroller(page).evaluate((el) => {
      const pill = el.querySelector("[data-day-pill='2026-06-12']")!;
      el.scrollTop += pill.getBoundingClientRect().top -
        el.getBoundingClientRect().top + 24;
    });
    await expect(floating).toBeVisible();
    await expect(floating).toHaveText("Yesterday");
    await expect(floating).toHaveAttribute("aria-hidden", "true");

    // The "Today" pill arrives just under the top: it pushes "Yesterday" up.
    await scroller(page).evaluate((el) => {
      const pill = el.querySelector("[data-day-pill='2026-06-13']")!;
      el.scrollTop += pill.getBoundingClientRect().top -
        el.getBoundingClientRect().top - 16;
    });
    const today = page.locator("[data-day-pill='2026-06-13']");
    await expect(floating).toHaveText("Yesterday");
    await expect(async () => {
      const [above, below] = await Promise.all([
        floating.boundingBox(),
        today.boundingBox(),
      ]);
      expect(above!.y + above!.height).toBeLessThanOrEqual(below!.y + 0.5);
    }).toPass();
  });
});
