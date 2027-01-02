// Multi-day play, pause and resume (SCR-14, 03 §8) against the local stack on
// the sim clock: the game day timer and its chip, the rest between days, the
// start rules (every team confirms, or the host starts the day), pause and
// resume by approvals, the host's force resume, a pause that never arrived,
// the hard out, and times in the room's zone for a device in another one.
// Copy is draft, so the checks use roles, landmarks, test ids and the times the
// copy carries, not wording.
import { expect, type Page, test } from "@playwright/test";
import { SimClockClient } from "../src/clock.ts";
import { e2eEnv } from "../src/env.ts";
import {
  closeContexts,
  holdConfirm,
  moveClock,
  playUntilSeeking,
  storedText,
} from "../src/game-setup.ts";

const env = e2eEnv();
const clock = new SimClockClient(env.apiUrl);

// A move of the sim clock closes the sockets (the server's heartbeat runs on
// it), and a page needs a moment to reconnect and catch up.
const WAIT = { timeout: 20_000 };

test.describe.configure({ timeout: 180_000 });
test.afterEach(closeContexts);

const HOUR = 3_600_000;

/** The clock time of an instant in a zone, as the app writes it in en-US. */
function timeIn(epochMs: number, zone: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(epochMs)).replace(/[  ]/g, " ");
}

/** The server clock now, in milliseconds. */
async function serverNow(): Promise<number> {
  return Date.parse((await clock.now()).now);
}

/** The Game tab, where the day timers and the pause control are. */
async function openGameTab(page: Page): Promise<void> {
  await page.getByRole("navigation").getByRole("button", { name: /^game$/i })
    .click();
  await expect(page.getByTestId("days-panel")).toBeVisible(WAIT);
}

const rest = (page: Page) => page.locator("[data-kind=rest]");
const paused = (page: Page) => page.locator("[data-kind=pause]");
const dayStarted = (page: Page) => page.locator("[data-kind=start]");

/**
 * A game with two days and a hard out, played until seeking. Day 1 ends three
 * hours after the room was made, day 2 runs from twelve to twenty hours, the
 * hard out is thirty hours after. `t0` is the server clock when it was made.
 */
async function twoDays(browser: import("@playwright/test").Browser) {
  const t0 = await serverNow();
  const table = await playUntilSeeking(browser, {
    game: {
      schedule: {
        days: [
          { startsIn: "-PT30M", endsIn: "PT3H" },
          { startsIn: "PT12H", endsIn: "PT20H" },
        ],
        hardOutIn: "PT30H",
      },
    },
  });
  return { ...table, t0 };
}

test.describe("game days", () => {
  test("the timer, the zone note, the rest and the start by every team", async ({ browser }) => {
    const { hider, seeker, t0 } = await twoDays(browser);
    const room = "Europe/Monaco";

    // The Game tab says when day 1 and the game end, in the room's time. The
    // browsers are on UTC, so the room's zone is named.
    await openGameTab(hider);
    await openGameTab(seeker);
    await expect(hider.getByTestId("day-timers")).toContainText(
      `Day 1 · ends ${timeIn(t0 + 3 * HOUR, room)}`,
    );
    await expect(hider.getByTestId("day-timers")).toContainText(
      timeIn(t0 + 30 * HOUR, room),
    );
    const note = hider.getByTestId("zone-note");
    await expect(note).toContainText("Monaco");
    await expect(note).toContainText("UTC");
    // Closing it is for this game, on this device, and it stays closed.
    await note.getByRole("button", { name: /dismiss|close/i }).click();
    await expect(note).toHaveCount(0);
    // It is written to the device before the page goes away.
    await expect.poll(() => storedText(hider)).toContain('{"closed":true}');
    await hider.reload();
    await expect(hider.getByTestId("days-panel")).toBeVisible(WAIT);
    await expect(hider.getByTestId("zone-note")).toHaveCount(0);
    await expect(seeker.getByTestId("zone-note")).toBeVisible();

    // Half an hour before the end the timer joins the strip, on every tab.
    await expect(hider.getByTestId("day-chips")).toHaveCount(0);
    await moveClock(clock, "PT2H5M", [hider, seeker]);
    await expect(hider.getByTestId("day-chips")).toContainText(
      "Day 1 ends in",
      WAIT,
    );
    await expect(seeker.getByTestId("day-chips")).toBeVisible(WAIT);

    // The day ends: the game rests for everyone, with the next start in the
    // room's time and the viewer's own.
    await moveClock(clock, "PT30M", [hider, seeker]);
    for (const page of [hider, seeker]) {
      await expect(rest(page)).toBeVisible(WAIT);
      await expect(rest(page)).toContainText(timeIn(t0 + 12 * HOUR, room));
      // The viewer's own time follows, with the bidi marks of the message.
      await expect(rest(page)).toContainText(
        new RegExp(
          `${timeIn(t0 + 12 * HOUR, "UTC")}[\\u2066-\\u2069]* your time`,
        ),
      );
      await expect(rest(page).getByRole("timer").first()).toBeVisible();
    }
    // The rest closes to read the chat, and the strip brings it back.
    await rest(hider).getByRole("button", { name: /^close$/i }).click();
    await expect(rest(hider)).toHaveCount(0);
    const freeze = hider.locator("li[data-kind=freeze]");
    await expect(freeze).toBeVisible();
    await freeze.getByRole("button").first().click();
    await expect(rest(hider)).toBeVisible();

    // One member of each team is enough, and the day starts as soon as the
    // last team has confirmed, nine hours before its scheduled start.
    await rest(hider).getByRole("button", { name: /in position/i }).click();
    await expect(rest(seeker)).toContainText(
      /E2E Player[⁦-⁩]* confirmed/,
      WAIT,
    );
    await expect(dayStarted(seeker)).toHaveCount(0);
    await rest(seeker).getByRole("button", { name: /in position/i }).click();
    for (const page of [hider, seeker]) {
      await expect(dayStarted(page)).toBeVisible(WAIT);
      await expect(rest(page)).toHaveCount(0);
      await dayStarted(page).getByRole("button").last().click();
      await expect(dayStarted(page)).toHaveCount(0);
    }
    // Day 2 is on, with its own end.
    await openGameTab(hider);
    await expect(hider.getByTestId("day-timers")).toContainText(
      `Day 2 · ends ${timeIn(t0 + 20 * HOUR, room)}`,
      WAIT,
    );
  });

  test("the host starts the day and is told what it skips", async ({ browser }) => {
    const { game, hider, seeker } = await twoDays(browser);
    const hostIsHider = game.players[0]!.email === game.hider.email;
    const host = hostIsHider ? hider : seeker;
    const guest = hostIsHider ? seeker : hider;

    await moveClock(clock, "PT2H35M", [hider, seeker]);
    for (const page of [hider, seeker]) {
      await expect(rest(page)).toBeVisible(WAIT);
    }
    // Only the host can start it.
    await expect(
      guest.locator("[data-kind=rest]").getByRole("button", {
        name: /start game day/i,
      }),
    ).toHaveCount(0);
    // It says who has not confirmed and that it is early.
    const skips = rest(host).locator("ul.skips li");
    await expect(skips).toHaveCount(3);
    await holdConfirm(rest(host).locator(".hold"));
    for (const page of [hider, seeker]) {
      await expect(dayStarted(page)).toBeVisible(WAIT);
      await expect(rest(page)).toHaveCount(0);
    }
  });

  test("the hard out chip shows two hours before, and the game ends on time", async ({ browser }) => {
    const { hider, seeker } = await playUntilSeeking(browser, {
      game: {
        schedule: {
          days: [{ startsIn: "-PT30M", endsIn: "PT10H" }],
          hardOutIn: "PT2H",
        },
      },
    });
    for (const page of [hider, seeker]) {
      await expect(page.getByTestId("day-chips")).toContainText(
        "Hard out in",
        WAIT,
      );
    }
    // The hard out arrives: the game is over for both sides.
    await moveClock(clock, "PT1H35M", [hider, seeker]);
    for (const page of [hider, seeker]) {
      await expect(page.locator("[data-role][data-phase]")).toHaveCount(
        0,
        WAIT,
      );
      await expect(page.getByTestId("day-chips")).toHaveCount(0);
    }
  });
});

test.describe("pause and resume", () => {
  test("a seeker pauses, the hider sees it, the seeker asks to resume and the hider approves", async ({ browser }) => {
    const { hider, seeker } = await playUntilSeeking(browser);

    await openGameTab(seeker);
    await seeker.getByTestId("pause-control").getByRole("button", {
      name: /pause game/i,
    }).click();
    await seeker.getByTestId("pause-sheet").getByRole("button", {
      name: /pause now/i,
    }).click();

    // The hider is on the other team and gets the overlay all the same, with
    // the pauser's side still to say it is in position.
    await expect(paused(hider)).toBeVisible(WAIT);
    await expect(paused(seeker)).toBeVisible(WAIT);
    await expect(paused(hider).getByText("Waiting", { exact: true }))
      .toHaveCount(3);
    // The pause is full screen: the tab bar or the sidebar is out of the way.
    for (const page of [hider, seeker]) {
      await expect(page.locator("nav.bar, nav.side")).toBeHidden();
    }

    // The seeker says they are in position: the hider's list follows.
    await paused(seeker).getByRole("button", { name: /request resume/i })
      .click();
    await expect(paused(hider).getByText("In position", { exact: true }))
      .toHaveCount(2, WAIT);
    await expect(paused(hider).getByText("Waiting", { exact: true }))
      .toHaveCount(1);

    // Put away, the pause is a quiet "Paused" in the strip, not a claim about
    // what clears it.
    await paused(hider).getByRole("button", { name: /open chat/i }).click();
    await expect(hider.locator("nav.bar, nav.side")).toBeVisible();
    const strip = hider.locator("li[data-kind=freeze]");
    await expect(strip).toContainText(/paused/i);
    await expect(strip).not.toContainText(/cleared/i);
    await strip.getByRole("button").first().click();

    // The hider's word completes it: the game goes on for both.
    await paused(hider).getByRole("button", { name: /request resume/i })
      .click();
    for (const page of [hider, seeker]) {
      await expect(paused(page)).toHaveCount(0, WAIT);
    }
    await expect(hider.locator("li[data-kind=freeze]")).toHaveCount(0);

    // The feed tells it with the player's name.
    await hider.getByRole("navigation").getByRole("button", { name: /^feed$/i })
      .click();
    await expect(hider.getByText(/Paused by .*E2E Player/)).toBeVisible(WAIT);
    await expect(hider.getByText(/Resumed by .*E2E Player/)).toBeVisible();
    await expect(hider.getByText("[object Object]")).toHaveCount(0);
  });

  test("a pause stops the game, the other side and the pauser resume it", async ({ browser }) => {
    const { game, hider, seeker } = await playUntilSeeking(browser);
    const hostIsHider = game.players[0]!.email === game.hider.email;
    const pauser = hostIsHider ? seeker : hider;
    const other = hostIsHider ? hider : seeker;

    await openGameTab(pauser);
    await pauser.getByTestId("pause-control").getByRole("button", {
      name: /pause game/i,
    }).click();
    const sheet = pauser.getByTestId("pause-sheet");
    await expect(sheet).toBeVisible();
    await sheet.getByRole("radio", { name: /comfort/i }).check();
    await sheet.getByRole("textbox").fill("back in five");
    await sheet.getByRole("button", { name: /pause now/i }).click();

    // Everyone sees who paused, why, and what the resume needs.
    for (const page of [hider, seeker]) {
      await expect(paused(page)).toBeVisible(WAIT);
      await expect(paused(page)).toContainText("E2E Player");
      await expect(paused(page)).toContainText(/comfort/i);
      await expect(paused(page)).toContainText("back in five");
    }
    // The strip says the clocks are stopped once the overlay is put away.
    await paused(other).getByRole("button", { name: /open chat/i }).click();
    await expect(paused(other)).toHaveCount(0);
    await expect(other.locator("li[data-kind=freeze]")).toBeVisible();
    await other.locator("li[data-kind=freeze]").getByRole("button").first()
      .click();
    await expect(paused(other)).toBeVisible();

    // The pauser's own word is not enough: one of each side is needed.
    await paused(pauser).getByRole("button", { name: /request resume/i })
      .click();
    await expect(paused(pauser)).toContainText(/resume requested/i, WAIT);
    await expect(paused(pauser)).toBeVisible();
    await paused(other).getByRole("button", { name: /request resume/i })
      .click();
    for (const page of [hider, seeker]) {
      await expect(paused(page)).toHaveCount(0, WAIT);
    }
    // The pause is in the log with how long it lasted, behind a closed row.
    await openGameTab(pauser);
    await pauser.getByTestId("pause-history").getByRole("button", {
      name: /pauses \(1\)/i,
    }).click();
    await expect(pauser.getByTestId("pause-log").getByRole("listitem"))
      .toHaveCount(1);
    await expect(pauser.getByTestId("pause-control")).toHaveAttribute(
      "data-status",
      "idle",
    );
  });

  test("the host resumes without waiting, after a hold", async ({ browser }) => {
    const { game, hider, seeker } = await playUntilSeeking(browser);
    const hostIsHider = game.players[0]!.email === game.hider.email;
    const host = hostIsHider ? hider : seeker;
    const pauser = hostIsHider ? seeker : hider;

    await openGameTab(pauser);
    await pauser.getByTestId("pause-control").getByRole("button", {
      name: /pause game/i,
    }).click();
    await pauser.getByTestId("pause-sheet").getByRole("button", {
      name: /pause now/i,
    }).click();
    await expect(paused(host)).toBeVisible(WAIT);
    // The guest has no override.
    await expect(paused(pauser).getByRole("button", { name: /resume now/i }))
      .toHaveCount(0);

    await holdConfirm(paused(host).locator(".hold"));
    for (const page of [hider, seeker]) {
      await expect(paused(page)).toHaveCount(0, WAIT);
    }
  });

  test("a pause that never reaches the server says the game is still running", async ({ browser }) => {
    const { seeker } = await playUntilSeeking(browser);
    await openGameTab(seeker);
    await seeker.context().setOffline(true);
    await seeker.getByTestId("pause-control").getByRole("button", {
      name: /pause game/i,
    }).click();
    await seeker.getByTestId("pause-sheet").getByRole("button", {
      name: /pause now/i,
    }).click();
    // The wait is the app's own: a pause that waits eight seconds is not
    // delivered, and the notice says to tell the others another way.
    await expect(seeker.getByTestId("pause-control")).toHaveAttribute(
      "data-status",
      "notDelivered",
      WAIT,
    );
    await expect(seeker.getByTestId("pause-control").getByRole("alert"))
      .toBeVisible();
    await expect(paused(seeker)).toHaveCount(0);

    // Back online the outbox sends the pause by itself and the game stops.
    await seeker.context().setOffline(false);
    await expect(paused(seeker)).toBeVisible(WAIT);
  });
});
