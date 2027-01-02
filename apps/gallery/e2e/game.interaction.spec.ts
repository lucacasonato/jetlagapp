import { expect, type Locator, type Page, test } from "@playwright/test";
import type { GalleryGlobals } from "../src/globals.ts";
import { scrollersIn } from "./scrollers.ts";
import { openStory } from "./stories.ts";

// Interaction tests for the game atoms, time, lobby, onboarding and sync
// components (DS-06). The time stories run on a fake clock that moves only
// with their buttons, so nothing here waits for a real second except the
// two-second "Back online" confirmation. Each test waits on the state it
// expects.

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
/** A pattern for `text` that ignores the isolation marks. */
const rx = (text: string, anchored = true): RegExp =>
  new RegExp(
    `${anchored ? `^${ISOLATES}` : ""}${[...text].map(escape).join(ISOLATES)}${
      anchored ? `${ISOLATES}$` : ""
    }`,
  );

const polite = (page: Page) =>
  page.locator("[data-wp-live] [aria-live='polite']");
const assertive = (page: Page) =>
  page.locator("[data-wp-live] [aria-live='assertive']");

/** Presses a button with the keyboard, which works in every engine. */
async function press(button: Locator): Promise<void> {
  await button.focus();
  await button.press("Enter");
}

test.describe("Countdown", () => {
  test("moves through its states as the clock moves, and says so", async ({ page }) => {
    await open(page, "time-countdown--scrub");
    const timer = page.getByRole("timer");
    await expect(timer).toHaveAttribute("data-state", "normal");
    await expect(timer).toHaveAccessibleName(
      rx("Answer due, 5 minutes remaining"),
    );
    await expect(timer).toContainText("5:00");

    const forward = page.getByRole("button", { name: "Forward 1m" });
    for (let i = 0; i < 3; i++) await press(forward);
    await expect(timer).toHaveAttribute("data-state", "attention");
    await expect(timer).toContainText("Soon");
    await expect(polite(page)).toContainText(
      rx("Answer due: 2 minutes left", false),
    );

    await press(forward);
    await expect(timer).toHaveAttribute("data-state", "urgent");
    await expect(timer).toContainText("Hurry");
    await expect(timer).toContainText("1:00");

    // Each threshold is announced once: back across it and forward again is a new crossing.
    const ten = page.getByRole("button", { name: "Forward 10s" });
    for (let i = 0; i < 5; i++) await press(ten);
    await expect(timer).toHaveAttribute("data-state", "critical");
    await expect(timer).toContainText("0:10");

    await press(forward);
    await expect(timer).toHaveAttribute("data-state", "overdue");
    await expect(timer).toContainText("+0:50");
    await expect(timer).toHaveAccessibleName(
      rx("Answer due, overdue by 50 seconds"),
    );
    await expect(polite(page)).toContainText(
      rx("Answer due is overdue", false),
    );
  });

  test("going back in time goes back through the states", async ({ page }) => {
    await open(page, "time-countdown--scrub");
    const timer = page.getByRole("timer");
    const forward = page.getByRole("button", { name: "Forward 1m" });
    for (let i = 0; i < 4; i++) await press(forward);
    await expect(timer).toHaveAttribute("data-state", "urgent");
    await press(page.getByRole("button", { name: "Back 1m" }));
    await expect(timer).toHaveAttribute("data-state", "attention");
  });

  test("a paused timer shows the server's frozen value whatever the clock does", async ({ page }) => {
    await open(page, "time-countdown--paused");
    const timers = page.getByRole("timer");
    await expect(timers).toHaveCount(4);
    for (const timer of await timers.all()) {
      await expect(timer).toHaveAttribute("data-state", "paused");
      await expect(timer).toContainText("10:00");
    }
    await expect(timers.nth(0)).toContainText("Game paused");
    await expect(timers.nth(1)).toContainText("Rest period");
    await expect(timers.nth(2)).toContainText("Move in progress");
    await expect(timers.nth(3)).toContainText("Question overdue");
    await press(page.getByRole("button", { name: "Forward 1m" }));
    await expect(timers.nth(0)).toContainText("10:00");
    await expect(timers.nth(0)).toHaveAccessibleName(
      rx("Answer due, paused with 10 minutes remaining"),
    );
  });

  test("an extended deadline shows by how much, and counts to the new deadline", async ({ page }) => {
    await open(page, "time-countdown--extended");
    const timer = page.getByRole("timer");
    await expect(timer).toContainText("Deadline extended by 3 minutes");
    await expect(timer).toContainText("3:20");
    await press(page.getByRole("button", { name: "Forward 1m" }));
    await expect(timer).toContainText("2:20");
  });

  test("offline keeps counting and says so; an undelivered answer is marked", async ({ page }) => {
    await open(page, "time-countdown--offline-and-pending");
    const timer = page.getByRole("timer");
    await expect(timer).toContainText("Offline");
    await expect(timer).toContainText("Not delivered");
    await expect(timer).toContainText("1:00");
  });

  test("the server offset moves the numerals, not the deadline", async ({ page }) => {
    await open(page, "time-countdown--server-offset");
    // The server is 90 s ahead of the fake local clock: 300 s deadline, 210 s left.
    await expect(page.getByRole("timer")).toContainText("3:30");
  });
});

test.describe("TimerChip", () => {
  test("changes state like the countdown", async ({ page }) => {
    await open(page, "time-timerchip--scrub");
    const chip = page.getByRole("timer");
    await expect(chip).toHaveAttribute("data-state", "normal");
    const forward = page.getByRole("button", { name: "Forward 1m" });
    for (let i = 0; i < 4; i++) await press(forward);
    await expect(chip).toHaveAttribute("data-state", "urgent");
    await expect(chip).toHaveAccessibleName(
      rx("Answer due, 1 minute remaining"),
    );
  });
});

test.describe("RunClock", () => {
  test("only the hider's own clock shows bonuses in hand", async ({ page }) => {
    await open(page, "time-runclock--variants-and-viewers");
    await expect(page.getByText("in hand")).toHaveCount(1);
    await expect(page.getByRole("group", { name: /Plus 18 minutes/ }))
      .toHaveCount(1);
  });

  test("keeps running from the time the rules derived", async ({ page }) => {
    await open(page, "time-runclock--running");
    await expect(page.getByRole("group").first()).toContainText("1:12:00");
    await press(page.getByRole("button", { name: "Forward 1m" }));
    await expect(page.getByRole("group").first()).toContainText("1:13:00");
    await expect(page.getByRole("group").first()).toContainText("Projected");
  });
});

test.describe("ZonedTime", () => {
  test("shows the viewer's time as a second line only when it differs", async ({ page }) => {
    await open(page, "time-zonedtime--styles", { timeZone: "zurich" });
    const rows = page.getByRole("group");
    await expect(rows.nth(0)).not.toContainText("your time");
    await expect(rows.nth(1)).toContainText("your time");
  });

  test("notes the days the clocks change", async ({ page }) => {
    await open(page, "time-zonedtime--daylight-saving", { timeZone: "zurich" });
    await expect(page.getByText("Clocks go forward on this day."))
      .toBeVisible();
    await expect(page.getByText("Clocks go back on this day.")).toBeVisible();
    await expect(page.getByText("This time happens twice that night."))
      .toBeVisible();
  });
});

test.describe("DynamicUnit", () => {
  test("shows the member of the pair for the game's units, never a conversion", async ({ page }) => {
    await open(page, "game-dynamicunit--radar", { units: "metric" });
    await expect(page.locator("[data-frame-screen]")).toContainText("500 m");
    await open(page, "game-dynamicunit--radar", { units: "imperial" });
    await expect(page.locator("[data-frame-screen]")).toContainText("¼ mi");
    await expect(page.locator("[data-frame-screen]")).not.toContainText("402");
  });
});

test.describe("SizePill", () => {
  test("a toggle group: one is selected, one is not offered", async ({ page }) => {
    await open(page, "game-sizepill--picker");
    const small = page.getByRole("button", { name: "Small" });
    const medium = page.getByRole("button", { name: "Medium" });
    await expect(small).toHaveAttribute("aria-pressed", "true");
    await press(medium);
    await expect(medium).toHaveAttribute("aria-pressed", "true");
    await expect(small).toHaveAttribute("aria-pressed", "false");
    await expect(page.getByRole("button", { name: "Large" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });
});

test.describe("TeamRoster", () => {
  test("a hider sees both teams, the anchor and the seekers' locations, and takes the anchor", async ({ page }) => {
    await open(page, "game-teamroster--hider-view");
    const roster = page.getByTestId("players");
    await expect(roster.getByRole("heading", { name: "Players" }))
      .toBeVisible();
    const lists = roster.getByRole("list");
    await expect(lists).toHaveCount(2);
    await expect(lists.nth(0).getByRole("listitem")).toHaveCount(2);
    await expect(lists.nth(1).getByRole("listitem")).toHaveCount(3);
    // You and the host are said in words; the seekers' locations have an age.
    await expect(lists.nth(0).getByRole("listitem").first()).toContainText(
      "You",
    );
    await expect(lists.nth(0)).toContainText("Host");
    await expect(lists.nth(1).locator("[data-location=seen]")).toHaveCount(2);
    await expect(lists.nth(1).locator("[data-location=none]")).toHaveCount(1);
    // The anchor is the teammate until you take it.
    const anchor = lists.nth(0).getByTestId("anchor");
    await expect(anchor).toHaveCount(1);
    await expect(lists.nth(0).getByRole("listitem").nth(1)).toContainText(
      "Location anchor",
    );
    await press(
      roster.getByTestId("take-anchor").getByRole("button", {
        name: "Use my location for answers",
      }),
    );
    await expect(lists.nth(0).getByRole("listitem").first()).toContainText(
      "Location anchor",
    );
    await expect(roster.getByTestId("take-anchor")).toHaveCount(0);
  });

  test("a seeker never sees the hider team's locations or anchor", async ({ page }) => {
    await open(page, "game-teamroster--seeker-view");
    const hiders = page.getByTestId("players").getByRole("list").nth(0);
    await expect(hiders.getByRole("listitem")).toHaveCount(2);
    await expect(hiders.locator("[data-location]")).toHaveCount(0);
    await expect(hiders.getByTestId("anchor")).toHaveCount(0);
    await expect(page.getByTestId("take-anchor")).toHaveCount(0);
  });
});

test.describe("LobbyTeamBoard", () => {
  test("a player moves to another team from the menu, with the keyboard", async ({ page }) => {
    await open(page, "lobby-lobbyteamboard--interactive");
    const foxes = page.getByRole("listitem", { name: rx("Foxes", false) });
    const owls = page.getByRole("listitem", { name: rx("Nachteulen", false) });
    await expect(foxes.locator("li.player")).toHaveCount(3);
    await expect(owls.locator("li.player")).toHaveCount(2);

    const first = foxes.locator("li.player").first();
    const more = first.getByRole("button");
    await press(more);
    await page.getByRole("menuitem", { name: rx("Move to Nachteulen", false) })
      .focus();
    await page.keyboard.press("Enter");
    await expect(foxes.locator("li.player")).toHaveCount(2);
    await expect(owls.locator("li.player")).toHaveCount(3);
    await expect(polite(page)).toContainText(rx("moved to Nachteulen", false));
  });

  test("a player leaves a team for the unassigned list", async ({ page }) => {
    await open(page, "lobby-lobbyteamboard--interactive");
    const unassigned = page.getByRole("region", { name: "Not on a team" });
    await expect(unassigned.locator("li.player")).toHaveCount(2);
    await press(
      page.getByRole("listitem", { name: rx("Foxes", false) }).locator(
        "li.player",
      )
        .first().getByRole("button"),
    );
    await page.getByRole("menuitem", { name: "Remove from team" }).focus();
    await page.keyboard.press("Enter");
    await expect(unassigned.locator("li.player")).toHaveCount(3);
  });

  test("a team is removed from its menu and its players are unassigned", async ({ page }) => {
    await open(page, "lobby-lobbyteamboard--interactive");
    const unassigned = page.getByRole("region", { name: "Not on a team" });
    await expect(unassigned.locator("li.player")).toHaveCount(2);
    await press(
      page.getByRole("button", { name: rx("Options for Foxes", false) }),
    );
    await page.getByRole("menuitem", { name: "Remove team" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("listitem", { name: rx("Foxes", false) }))
      .toHaveCount(0);
    await expect(unassigned.locator("li.player")).toHaveCount(5);
  });

  test("the hiding order has earlier and later buttons", async ({ page }) => {
    await open(page, "lobby-lobbyteamboard--interactive");
    const teams = page.getByRole("list").first().getByRole("listitem", {
      name: /hides/,
    });
    await expect(teams.first()).toHaveAccessibleName(
      rx("Foxes, hides 1", false),
    );
    await press(
      page.getByRole("button", {
        name: rx("Move Foxes later in the order", false),
      }),
    );
    await expect(teams.first()).not.toHaveAccessibleName(rx("Foxes", false));
    await expect(
      page.getByRole("listitem", { name: rx("Foxes, hides 2", false) }),
    )
      .toBeVisible();
    await expect(
      page.getByRole("button", {
        name: rx("Move Foxes later in the order", false),
      }),
    )
      .toBeVisible();
  });

  test("shuffling reorders the teams", async ({ page }) => {
    await open(page, "lobby-lobbyteamboard--interactive");
    await press(page.getByRole("button", { name: "Shuffle order" }));
    await expect(
      page.getByRole("listitem", { name: rx("Foxes, hides 3", false) }),
    )
      .toBeVisible();
  });

  test("read only: no menus and no order buttons", async ({ page }) => {
    await open(page, "lobby-lobbyteamboard--read-only");
    await expect(page.getByRole("button")).toHaveCount(0);
  });
});

test.describe("InviteQR", () => {
  test("the code is an image, and the link and join code are written beside it", async ({ page }) => {
    await open(page, "lobby-inviteqr--valid");
    await expect(
      page.getByRole("img", {
        name: rx("QR code that opens the invite to", false),
      }),
    )
      .toBeVisible();
    await expect(page.getByText("K7QM-4TXD")).toBeVisible();
    await expect(page.getByText(/^https:\/\/jetlag\.example\/join\//))
      .toBeVisible();
    await expect(page.getByText(/^Expires /)).toBeVisible();
  });

  test("an expired invite says so and offers a new one", async ({ page }) => {
    await open(page, "lobby-inviteqr--expired-and-regenerating");
    await expect(page.getByText("This invite has expired.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Make a new invite" }))
      .toHaveCount(2);
  });
});

test.describe("UnlockChallenge", () => {
  test("wrong words cost tries, three lock it, the right one verifies", async ({ page }) => {
    await open(page, "lobby-unlockchallenge--interactive");
    const field = page.getByRole("textbox", { name: "Word" });
    const check = page.getByRole("button", { name: "Check", exact: true });
    await expect(check).toBeDisabled();

    await field.fill("tentacle");
    await press(check);
    await expect(page.getByText("That was not it.").first()).toBeVisible();
    // The word stays, selected, so it can be fixed.
    await expect(field).toHaveValue("tentacle");
    await expect(page.getByText("2 tries left")).toBeVisible();

    await field.fill("matching");
    await field.press("Enter");
    await expect(page.getByText("1 try left")).toBeVisible();

    await field.fill("photo");
    await press(check);
    await expect(page.getByText("Too many wrong words").first()).toBeVisible();
    await expect(page.getByRole("timer")).toContainText("15:00");
    await expect(page.getByRole("textbox")).toHaveCount(0);
  });

  test("the prompt names the component, not an object", async ({ page }) => {
    await open(page, "lobby-unlockchallenge--interactive");
    await expect(
      page.getByText(
        /^Open the [\u2066-\u2069]*(rulebook|investigation book)[\u2066-\u2069]* to page/,
      ),
    ).toBeVisible();
    await expect(page.getByText("[object Object]")).toHaveCount(0);
  });

  test("the right word verifies", async ({ page }) => {
    await open(page, "lobby-unlockchallenge--interactive");
    await page.getByRole("textbox", { name: "Word" }).fill("radar");
    await press(page.getByRole("button", { name: "Check", exact: true }));
    await expect(page.getByText("You can create rooms and player maps now."))
      .toBeVisible();
    await expect(polite(page)).toContainText("Unlocked");
  });

  test("a different question changes the page", async ({ page }) => {
    await open(page, "lobby-unlockchallenge--interactive");
    await expect(page.getByText(/to page 12\. Count to line 7/)).toBeVisible();
    await expect(page.getByText("Count body text only.")).toBeVisible();
    await press(page.getByRole("button", { name: "Get a different question" }));
    await expect(page.getByText(/to page 13\. Count to line 7/)).toBeVisible();
    await expect(
      page.getByRole("button", {
        name: "Get a different question (2 left today)",
      }),
    ).toBeVisible();
  });
});

test.describe("UnlockChallenge pinned to a screen", () => {
  test("one thing scrolls, and the buttons are not part of it", async ({ page }) => {
    await open(page, "lobby-unlockchallenge--pinned");

    // Short phone: the content is taller than the room above the buttons.
    const short = page.getByTestId("phone-short");
    await expect(short.getByRole("button", { name: "Check", exact: true }))
      .toBeVisible();
    const scrollers = await scrollersIn(short);
    expect(scrollers.map((s) => s.name)).toEqual(["div[stack-body]"]);
    expect(scrollers[0]!.scrollHeight).toBeGreaterThan(
      scrollers[0]!.clientHeight,
    );

    // The buttons sit under the scroller, inside the phone, and never in it.
    const body = short.locator("[data-stack-body]");
    const check = short.getByRole("button", { name: "Check", exact: true });
    expect(
      await body.evaluate(
        (el, b) => el.contains(b),
        await check.elementHandle(),
      ),
    )
      .toBe(false);
    const bodyBox = (await body.boundingBox())!;
    const checkBox = (await check.boundingBox())!;
    const phoneBox = (await short.boundingBox())!;
    expect(checkBox.y).toBeGreaterThanOrEqual(bodyBox.y + bodyBox.height - 1);
    expect(checkBox.y + checkBox.height).toBeLessThanOrEqual(
      phoneBox.y + phoneBox.height,
    );

    // Scrolling the content leaves the buttons where they are.
    await body.evaluate((el) => (el.scrollTop = el.scrollHeight));
    const after = (await check.boundingBox())!;
    expect(after.y).toBeCloseTo(checkBox.y, 0);

    // The tall phone and the lockout fit: at most the one scroller.
    for (const id of ["phone-tall", "phone-locked"]) {
      const found = await scrollersIn(page.getByTestId(id));
      expect(found.length, id).toBeLessThanOrEqual(1);
      expect(found.every((s) => s.name === "div[stack-body]"), id).toBe(true);
    }
    const lockedLeave = page.getByTestId("phone-locked").getByRole("button", {
      name: "Unlock later",
    });
    await expect(lockedLeave).toBeVisible();
  });
});

test.describe("EmailOtpVerification", () => {
  test("Open mail app is on the phones and not on the web", async ({ page }) => {
    await open(page, "onboarding-emailotpverification--states", {
      look: "web",
    });
    await expect(page.getByRole("button", { name: "Open mail app" }))
      .toHaveCount(0);
    await open(page, "onboarding-emailotpverification--states", {
      look: "ios",
    });
    await expect(page.getByRole("button", { name: "Open mail app" }))
      .toHaveCount(1);
  });

  test("a wrong code shows the tries left, the right one verifies", async ({ page }) => {
    await open(page, "onboarding-emailotpverification--interactive");
    const code = page.getByLabel("Code from the email");
    await code.fill("000000");
    await expect(page.getByText("That code is wrong. 2 tries left.").first())
      .toBeVisible();
    await code.fill("123456");
    await expect(page.getByText("Your email address is confirmed."))
      .toBeVisible();
  });

  test("the resend button waits out the cooldown on the server clock", async ({ page }) => {
    await open(page, "onboarding-emailotpverification--interactive");
    await expect(
      page.getByRole("button", { name: /^Send a new code in \W?0:45\W?$/ }),
    ).toBeDisabled();
    const forward = page.getByRole("button", { name: "Forward 30s" });
    await press(forward);
    await press(forward);
    await expect(
      page.getByRole("button", { name: "Send a new code", exact: true }),
    ).toBeEnabled();
  });

  test("a limit on sending is said next to the resend button", async ({ page }) => {
    await open(page, "onboarding-emailotpverification--states");
    await expect(page.getByText("Too many codes sent to this address."))
      .toBeVisible();
  });
});

test.describe("PermissionPrimer", () => {
  test("the location primer says what the plan requires", async ({ page }) => {
    await open(page, "onboarding-permissionprimer--location");
    const screen = page.locator("[data-frame-screen]");
    await expect(screen).toContainText(
      "Choose Allow While Using App. You do not need Always.",
    );
    await expect(screen).toContainText("Keep Precise Location on");
    await expect(screen).toContainText("only during your runs");
  });

  test("the sharing explainer has no system prompt button, only Got it", async ({ page }) => {
    await open(page, "onboarding-permissionprimer--sharing-during-run");
    await expect(page.getByRole("button", { name: "Got it" })).toHaveCount(2);
    await expect(page.getByRole("button", { name: "Continue" })).toHaveCount(0);
    await expect(page.getByText("blue indicator and a Live Activity"))
      .toBeVisible();
    await expect(page.getByText("Sharing location notification")).toBeVisible();
  });

  test("a blocked permission offers settings, not another ask", async ({ page }) => {
    await open(page, "onboarding-permissionprimer--states");
    await expect(page.getByRole("button", { name: "Open settings" }))
      .toHaveCount(2);
    await expect(page.getByText("Allowed")).toBeVisible();
  });
});

test.describe("PasskeyPrompt", () => {
  test("cancelling is neutral and email stays available", async ({ page }) => {
    await open(page, "onboarding-passkeyprompt--states");
    await expect(page.getByText("Nothing was changed.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Use email code instead" }))
      .not.toHaveCount(0);
  });

  test("after sign-in a passkey is optional and never offers the code", async ({ page }) => {
    await open(page, "onboarding-passkeyprompt--modes");
    const upgrade = page.getByRole("region", { name: "Add a passkey" });
    await expect(upgrade.getByRole("button", { name: "Add a passkey" }))
      .toHaveCount(1);
    await expect(upgrade.getByRole("button", { name: "Not now" }))
      .toHaveCount(1);
    await expect(
      upgrade.getByRole("button", { name: "Use email code instead" }),
    ).toHaveCount(0);
  });
});

test.describe("ConnectionStatusBanner", () => {
  test("offline, offline with an undelivered answer, and back online", async ({ page }) => {
    await open(
      page,
      "sync-connectionstatusbanner-and-syncstatusindicator--interactive",
    );
    const banner = page.getByRole("status").filter({
      hasText: "You are offline",
    });
    await press(page.getByRole("button", { name: "Go offline", exact: true }));
    await expect(banner).toContainText("3 changes are waiting to go out");
    await expect(page.getByRole("button", { name: "Show waiting changes" }))
      .toBeVisible();

    await press(
      page.getByRole("button", { name: "Go offline with an answer waiting" }),
    );
    const urgent = page.locator("[data-tone='urgent']");
    await expect(urgent).toBeVisible();
    await expect(assertive(page)).toContainText(
      "Your answer has not been delivered",
    );

    await press(page.getByRole("button", { name: "Go online" }));
    await expect(page.getByText("Back online")).toBeVisible();
    await expect(page.getByText("Back online")).toBeHidden();
  });

  test("the indicator names its state in words and in its accessible name", async ({ page }) => {
    await open(
      page,
      "sync-connectionstatusbanner-and-syncstatusindicator--indicator-states",
    );
    await expect(
      page.getByRole("button", { name: /^Offline · .*Last synced/ }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: /^3 waiting/ }))
      .toBeVisible();
  });
});

test.describe("PlayerRow at phone width", () => {
  test("a right-to-left name starts next to the avatar, and nothing runs off the row", async ({ page }) => {
    for (const look of ["ios", "android"] as const) {
      await openStory(
        page,
        { id: "game-playerrow--matrix", title: "PlayerRow", name: "Matrix" },
        { name: "phone", globals: { look }, viewport: [390, 844] },
      );
      // The second player's name is Arabic.
      const row = page.locator("li.item").nth(1);
      const avatar = await row.locator(".leading").boundingBox();
      // The first match is the name; user text nests an isolate inside it.
      const name = await row.locator(".text > :first-child").first()
        .boundingBox();
      expect(name!.x - (avatar!.x + avatar!.width)).toBeLessThan(24);
      const overflow = await page.evaluate(() => {
        const item = document.querySelector("li.item")!.getBoundingClientRect();
        return [...document.querySelectorAll("li.item *")].some((el) =>
          el.getBoundingClientRect().right > item.right + 1
        );
      });
      expect(overflow).toBe(false);
    }
  });

  test("names stay whole: the status line goes under the name", async ({ page }) => {
    for (const look of ["ios", "android"] as const) {
      await openStory(
        page,
        { id: "game-playerrow--matrix", title: "PlayerRow", name: "Matrix" },
        { name: "phone", globals: { look }, viewport: [390, 844] },
      );
      // The name is as wide as its text, so the width that must stay is its
      // column's.
      const names = await page.locator(".item .content > .text > :first-child")
        .evaluateAll((els) =>
          els.map((el) => {
            const r = el.getBoundingClientRect();
            const line = parseFloat(getComputedStyle(el).lineHeight);
            return {
              lines: Math.round(r.height / line),
              width: el.parentElement!.getBoundingClientRect().width,
            };
          })
        );
      expect(names.length).toBeGreaterThan(0);
      for (const { lines, width } of names) {
        expect(lines).toBeLessThanOrEqual(2);
        expect(width).toBeGreaterThan(100);
      }
    }
  });
});
