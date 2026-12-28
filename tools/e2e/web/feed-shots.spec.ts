// Pictures of the Feed for the design review (SCR-09): a conversation in
// Everyone and the team channels, a reply and reactions, files and a voice
// message, the composer in its states, a message waiting offline, the outbox,
// a refused message, the card after a gap, and a question card, for a seeker in
// the three looks, at a phone and a desktop width, light and dark. Off unless
// `E2E_SHOTS_DIR` is set:
//
//   E2E_SHOTS_DIR=/tmp/SCR-09-shots pnpm e2e:web -- --project=chromium feed-shots.spec.ts
import { mkdirSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { SimClockClient } from "../src/clock.ts";
import { samplePhoto } from "../src/photo.ts";
import { e2eEnv } from "../src/env.ts";
import {
  closeContexts,
  openGame,
  playUntilSeeking,
  seedGame,
  SEEKERS,
} from "../src/game-setup.ts";

test.afterEach(closeContexts);

const dir = process.env["E2E_SHOTS_DIR"];

const LOOKS = {
  web: undefined,
  ios:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
  android:
    "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36",
} as const;
type Look = keyof typeof LOOKS;

async function shoot(page: Page, look: Look, state: string): Promise<void> {
  for (const width of [390, 1280]) {
    for (const scheme of ["light", "dark"] as const) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 800 });
      await page.emulateMedia({ colorScheme: scheme });
      await page.waitForTimeout(300);
      await page.screenshot({
        path: `${dir}/${state}-${look}-${width}-${scheme}.png`,
      });
    }
  }
}

const field = (page: Page) => page.getByRole("textbox", { name: /^message/i });

async function say(page: Page, text: string): Promise<void> {
  await field(page).fill(text);
  await page.getByRole("button", { name: "Send message" }).click();
}

/**
 * Opens the actions of a message. The phone looks have no button beside the
 * bubble (a long press does it), so the hidden one is focused first.
 */
async function more(page: Page, nth: number): Promise<void> {
  const button = page.getByRole("button", { name: "More actions" }).nth(nth);
  await button.focus();
  await button.click();
}

async function openFeed(page: Page): Promise<void> {
  await page.getByRole("navigation").getByRole("button", { name: /feed/i })
    .click();
  await expect(page.getByTestId("feed-tab")).toBeVisible();
}

test.describe("pictures", () => {
  test.skip(dir === undefined, "set E2E_SHOTS_DIR to take pictures");
  test.setTimeout(300_000);

  for (const look of Object.keys(LOOKS) as Look[]) {
    const userAgent = LOOKS[look];
    const device = userAgent === undefined
      ? {}
      : { look: { userAgent, deviceScaleFactor: 2 } };

    test(`${look}: conversation, files, offline, outbox, gap`, async ({ browser }) => {
      mkdirSync(dir!, { recursive: true });
      const clock = new SimClockClient(e2eEnv().apiUrl);
      await clock.advance("PT2M");
      const game = await seedGame({ players: 4 });
      // Everyone has a name before the one in the pictures opens the game.
      const mate = await openGame(
        browser,
        game.seekerMates[0]!.email,
        game.gameId,
        { name: "Ana" },
      );
      const hider = await openGame(browser, game.hider.email, game.gameId, {
        name: "Leo",
      });
      const seeker = await openGame(browser, game.seeker.email, game.gameId, {
        position: SEEKERS,
        name: "Sam",
        ...device,
      });
      for (const page of [seeker, mate, hider]) await openFeed(page);

      await shoot(seeker, look, "1-empty");

      await say(hider, "Do you have the street names yet?");
      await say(mate, "Not yet. We are at the port.");
      await say(mate, "**Left** at the next corner or `straight`?");
      await expect(seeker.getByText("Not yet. We are at the port."))
        .toBeVisible();
      await say(seeker, "Straight on. I can see the sign.");
      // The web reacts from the reaction button, the phones from the held
      // message's pill (which "More actions" opens too).
      if (look === "web") {
        await seeker.getByRole("button", { name: "Add reaction" }).nth(0)
          .click();
      } else {
        await more(seeker, 0);
      }
      await seeker.getByRole("button", { name: /react with .?🔥/i }).click();
      await more(seeker, 1);
      await seeker.getByRole("menuitem", { name: "Reply" }).last().click();
      await say(seeker, "Meet me at the station.");
      await shoot(seeker, look, "2-conversation");

      // The composer with a reply, and with an edit.
      await more(seeker, 2);
      await seeker.getByRole("menuitem", { name: "Reply" }).last().click();
      await field(seeker).fill("Which one?");
      await shoot(seeker, look, "3-composer-reply");
      await seeker.getByRole("button", { name: /cancel reply/i }).click();
      await field(seeker).fill("");

      // The keyboard is up. A browser cannot raise the real one, so the
      // window is made as short as the space above it (the layout then is the
      // one the shell gives, with the tab bar out of the way) and the picture
      // is set on top of a keyboard-sized block.
      if (look === "ios") {
        await field(seeker).fill("Where exactly is the sign?");
        await field(seeker).focus();
        // The shell takes the tab bar out of the way of the keyboard (a
        // browser without a real one does not), so it is hidden here too.
        const bars = seeker.getByRole("navigation");
        for (const scheme of ["light", "dark"] as const) {
          await seeker.emulateMedia({ colorScheme: scheme });
          await seeker.setViewportSize({ width: 390, height: 508 });
          await seeker.waitForTimeout(500);
          await bars.evaluateAll((all) =>
            all.forEach((nav) => ((nav as HTMLElement).style.display = "none"))
          );

          const above = await seeker.screenshot();
          const sheet = await seeker.context().newPage();
          await sheet.setViewportSize({ width: 390, height: 844 });
          await sheet.setContent(
            `<body style="margin:0;background:${
              scheme === "dark" ? "#1c1e24" : "#d1d3d9"
            }"><img style="display:block;width:390px;height:508px" src="data:image/png;base64,${
              above.toString("base64")
            }"/></body>`,
          );
          await sheet.screenshot({
            path: `${dir}/17-keyboard-up-ios-390-${scheme}.png`,
          });
          await sheet.close();
        }
        await bars.evaluateAll((all) =>
          all.forEach((nav) => ((nav as HTMLElement).style.display = ""))
        );
        await seeker.setViewportSize({ width: 390, height: 844 });
        await field(seeker).fill("");
      }

      // A picture attached, and the recorder.
      await seeker.getByRole("button", { name: "Attach" }).click();
      await shoot(seeker, look, "4-attach-menu");
      const chooser = seeker.waitForEvent("filechooser");
      await seeker.getByRole("menuitem", { name: /library/i }).click();
      await (await chooser).setFiles({
        name: "street.jpg",
        mimeType: "image/jpeg",
        buffer: await samplePhoto(seeker),
      });
      await field(seeker).fill("This sign");
      await shoot(seeker, look, "5-composer-photo");
      await seeker.getByRole("button", { name: "Send message" }).click();
      await seeker.waitForTimeout(1500);
      await shoot(seeker, look, "6-photo-sent");

      await seeker.getByRole("button", { name: "Record voice message" })
        .click();
      await expect(
        seeker.getByRole("button", { name: "Send voice message" }),
      ).toBeVisible();
      await seeker.waitForTimeout(1500);
      await shoot(seeker, look, "7-recording");
      await seeker.getByRole("button", { name: "Send voice message" }).click();
      await seeker.waitForTimeout(1500);
      await shoot(seeker, look, "8-voice-sent");

      // The team channels.
      await seeker.locator("label").filter({
        has: seeker.getByRole("radio", { name: /seekers/i }),
      }).click();
      await say(seeker, "Only we can read this.");
      await shoot(seeker, look, "9-seekers-channel");
      await seeker.locator("label").filter({
        has: seeker.getByRole("radio", { name: /everyone/i }),
      }).click();

      // Offline: a message waits, a reaction is already on, the outbox lists them.
      await seeker.context().setOffline(true);
      await expect(seeker.getByTestId("feed-tab")).toHaveAttribute(
        "data-offline",
        "true",
      );
      await say(seeker, "Going underground now.");
      await say(seeker, "Back in a few minutes.");
      // The offline banner shows once the connection has been gone for its
      // grace (5 s): the picture has it.
      const waiting = seeker.getByRole("button", { name: /waiting changes/i });
      await waiting.waitFor();
      await shoot(seeker, look, "10-offline-queued");
      await waiting.click();
      await expect(seeker.getByTestId("outbox")).toBeVisible();
      await shoot(seeker, look, "11-outbox");
      await seeker.goBack();

      // Back online: both messages go out. The clock stays where it is, so
      // nothing waits on a new session.
      await seeker.context().setOffline(false);
      await expect(seeker.locator("[data-delivery=queued]")).toHaveCount(0, {
        timeout: 20_000,
      });

      // A message the server refuses.
      await say(seeker, "<b>markup</b>");
      await expect(seeker.locator("[data-delivery=failed]")).toHaveCount(1, {
        timeout: 20_000,
      });
      await shoot(seeker, look, "14-refused");

      // A gap: the "new messages" line says what came and for how long.
      await seeker.context().setOffline(true);
      await expect(seeker.getByTestId("feed-tab")).toHaveAttribute(
        "data-offline",
        "true",
      );
      await say(hider, "Anyone seen the market yet?");
      await clock.advance("PT3M");
      await say(mate, "Passing the market now.");
      await seeker.context().setOffline(false);
      await expect(
        seeker.getByRole("separator").filter({
          hasText: /while you were offline/i,
        }),
      ).toBeVisible({ timeout: 20_000 });
      await shoot(seeker, look, "12-catch-up");

      // The hider's side: the voice hint, the team channel.
      await shoot(hider, look, "15-hider");
    });
  }

  // The pictures that need no upload come last: a game that plays on moves
  // the sim clock past what the bucket accepts for a signed request.
  for (const look of Object.keys(LOOKS) as Look[]) {
    const userAgent = LOOKS[look];
    const device = userAgent === undefined
      ? {}
      : { look: { userAgent, deviceScaleFactor: 2 } };

    test(`${look}: a question card in the feed`, async ({ browser }) => {
      mkdirSync(dir!, { recursive: true });
      const { hider, seeker } = await playUntilSeeking(browser, {
        position: SEEKERS,
        ...device,
      });
      await seeker.getByRole("navigation").getByRole("button", {
        name: /questions/i,
      }).click();
      const catalog = seeker.getByTestId("question-catalog");
      await catalog.getByRole("button", { name: /radar/i }).first().click();
      await catalog.locator("li[data-category=radar]").first().getByRole(
        "button",
        { name: /^ask$/i },
      ).click();
      const sheet = seeker.getByTestId("ask-sheet");
      await expect(sheet).toHaveAttribute("data-state", "valid");
      await sheet.getByRole("button", { name: /^ask$/i }).click();
      await expect(seeker.getByTestId("ask-sheet")).toBeHidden();
      await openFeed(seeker);
      await openFeed(hider);
      await say(seeker, "Radar is out. Fingers crossed.");
      await seeker.waitForTimeout(800);
      await shoot(seeker, look, "16-question-card");
    });
  }
});
