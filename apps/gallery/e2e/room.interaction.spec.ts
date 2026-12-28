import { expect, type Locator, type Page, test } from "@playwright/test";
import type { GalleryGlobals } from "../src/globals.ts";
import { openStory } from "./stories.ts";

// Interaction tests for the room components (DS-06b): the settings summary,
// the hiding order, the room card and the sign-in buttons. The
// time stories run on a fake clock, so nothing here waits for a real second.
// Each test waits on the state it expects.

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

/** Presses a button with the keyboard, which works in every engine. */
async function press(button: Locator): Promise<void> {
  await button.focus();
  await button.press("Enter");
}

test.describe("HidingOrderList", () => {
  test("the statuses follow the current run, and each row says so", async ({ page }) => {
    await open(page, "lobby-hidingorderlist--interactive");
    const list = page.getByRole("list", { name: "Hiding order" });
    const run = (n: number) =>
      list.getByRole("group", { name: rx(`Run ${n} of 3`, false) });

    // Before the game starts the first run is next.
    await expect(run(1)).toHaveAccessibleName(rx("Run 1 of 3, Foxes, Next"));
    await expect(run(2)).toHaveAccessibleName(
      rx("Run 2 of 3, Nachteulen, Later"),
    );

    const start = page.getByRole("button", { name: "Start next run" });
    await press(start);
    await expect(run(1)).toHaveAccessibleName(
      rx("Run 1 of 3, Foxes, Hiding now"),
    );
    await expect(run(2)).toHaveAccessibleName(
      rx("Run 2 of 3, Nachteulen, Next"),
    );

    // A finished run says how long its hider lasted.
    await press(start);
    await expect(run(1)).toHaveAccessibleName(
      new RegExp(
        `Run 1 of 3, ${ISOLATES}Foxes${ISOLATES}, ${ISOLATES}Done${ISOLATES}, 48 minutes, 20 seconds`,
      ),
    );
    await expect(run(2)).toHaveAccessibleName(
      rx("Run 2 of 3, Nachteulen, Hiding now"),
    );
    await expect(list.getByRole("listitem")).toHaveCount(3);
  });

  test("once every run is done the button is off", async ({ page }) => {
    await open(page, "lobby-hidingorderlist--interactive");
    const start = page.getByRole("button", { name: "Start next run" });
    for (let i = 0; i < 4; i++) await press(start);
    await expect(start).toBeDisabled();
    await expect(
      page.getByRole("group", { name: /Done/ }),
    ).toHaveCount(3);
  });

  test("an empty order says it is drawn at the start", async ({ page }) => {
    await open(page, "lobby-hidingorderlist--empty");
    await expect(page.getByText("The order is drawn when the game starts."))
      .toBeVisible();
    await expect(page.getByRole("list")).toHaveCount(0);
  });
});

test.describe("RoomCard", () => {
  test("a click and the keyboard open the room, and the name is one sentence", async ({ page }) => {
    await open(page, "lobby-roomcard--interactive");
    const card = page.getByRole("button", { name: /Rooftop Run/ });
    for (
      const fragment of [
        "Live",
        "Seeker",
        "Medium game",
        "6 players",
        "Question waiting",
        "2 curses",
      ]
    ) {
      await expect(card).toHaveAccessibleName(new RegExp(escape(fragment)));
    }
    const count = page.getByTestId("count");
    await expect(count).toHaveText("Waiting for 0 players");
    await card.click();
    await expect(count).toHaveText("Waiting for 1 player");
    await press(card);
    await expect(count).toHaveText("Waiting for 2 players");
  });

  test("only the hider sees time bonuses, and a spectator gets no run clock", async ({ page }) => {
    await open(page, "lobby-roomcard--live");
    const cards = page.getByRole("button");
    await expect(cards).toHaveCount(4);
    await expect(page.getByText("in hand")).toHaveCount(1);
    await expect(cards.nth(0)).toContainText("in hand");
    await expect(cards.nth(1)).not.toContainText("in hand");
    // The seeker's card shows seeking time, the spectator's shows none.
    await expect(cards.nth(1)).toContainText("Seeking");
    await expect(cards.nth(3)).toContainText("Spectator");
    await expect(cards.nth(3)).not.toContainText("Seeking");
    await expect(cards.nth(3)).not.toContainText("Hiding");
  });

  test("a paused game says so in the tag and the name", async ({ page }) => {
    await open(page, "lobby-roomcard--live");
    const paused = page.getByRole("button", { name: /Tram Tour/ });
    await expect(paused).toHaveAccessibleName(/Paused/);
    await expect(paused).toContainText("Paused");
  });

  test("upcoming shows the start in both zones, past shows the winner", async ({ page }) => {
    await open(page, "lobby-roomcard--upcoming-and-past");
    const upcoming = page.getByRole("button", { name: /Saturday Game/ });
    await expect(upcoming).toHaveAccessibleName(/Upcoming/);
    await expect(upcoming).toContainText("Starts");
    await expect(upcoming.getByRole("group", { name: /your time/ }))
      .toHaveCount(1);

    const past = page.getByRole("button", { name: /Last Weekend/ });
    await expect(past).toHaveAccessibleName(/Finished/);
    await expect(past).toContainText("Winner:");
    await expect(past).toContainText("Ended");
  });

  test("a long room name wraps inside the card", async ({ page }) => {
    await open(page, "lobby-roomcard--long-name");
    const card = page.getByRole("button");
    const box = await card.boundingBox();
    const name = page.getByText(/Determined Seekers/).first();
    const nameBox = await name.boundingBox();
    expect(box).not.toBeNull();
    expect(nameBox).not.toBeNull();
    expect(nameBox!.x + nameBox!.width).toBeLessThanOrEqual(
      box!.x + box!.width + 1,
    );
  });
});

test.describe("RoomSettingsSummary", () => {
  test("lists every setting, the schedule and the hard out", async ({ page }) => {
    await open(page, "lobby-roomsettingssummary--multi-day");
    const summary = page.getByRole("group", { name: "Room settings" });
    await expect(summary.getByRole("term")).toHaveText([
      "Game size",
      "Units",
      "Time zone",
      "Map",
      "Rotations",
      "Expansion",
      "Schedule",
      "Hard out",
    ]);
    await expect(summary.getByRole("img", { name: "Large game" }))
      .toBeVisible();
    await expect(
      summary.getByRole("definition").filter({
        hasText: "Europe/Zurich",
      }),
    ).toHaveCount(1);
    await expect(summary).toContainText(
      new RegExp(`Zurich${ISOLATES}, version \\d+`),
    );
    await expect(summary.getByRole("listitem")).toHaveCount(3);
    await expect(summary.getByText(/^Day \d$/)).toHaveCount(3);
  });

  test("every time has a second line in the viewer's zone", async ({ page }) => {
    await open(page, "lobby-roomsettingssummary--multi-day");
    const times = page.getByRole("group", { name: /your time/ });
    // Three days, a start and an end each, and the hard out.
    await expect(times).toHaveCount(7);
  });

  test("a room with no game days is one session, and a newer map version is pointed out", async ({ page }) => {
    await open(page, "lobby-roomsettingssummary--single-session");
    await expect(page.getByText("No game days. One session.")).toHaveCount(2);
    await expect(page.getByText("Version 4 is out")).toHaveCount(1);
    await expect(page.getByText("Imperial")).toHaveCount(1);
    await expect(page.getByText("Metric")).toHaveCount(1);
  });
});

test.describe("SocialSignInButton", () => {
  test("the marks are decoration: each button is named by its title and presses", async ({ page }) => {
    await open(page, "onboarding-socialsigninbutton--pair");
    const apple = page.getByRole("button", { name: "Continue with Apple" });
    const google = page.getByRole("button", { name: "Continue with Google" });
    const count = page.getByTestId("count");
    await expect(count).toHaveText("Waiting for 0 players");
    await press(apple.first());
    await expect(count).toHaveText("Waiting for 1 player");
    await google.last().click();
    await expect(count).toHaveText("Waiting for 2 players");
  });

  test("both buttons share one height, width and shape, and the default fills match the page", async ({ page }) => {
    const fills = { light: ["black", "dark"], dark: ["white", "light"] };
    for (const theme of ["light", "dark"] as const) {
      await open(page, "onboarding-socialsigninbutton--pair", { theme });
      const buttons = page.getByTestId("scheme").locator(".button");
      await expect(buttons).toHaveCount(2);
      const [a, g] = [buttons.nth(0), buttons.nth(1)];
      await expect(a).toHaveAttribute("data-variant", fills[theme][0]!);
      await expect(g).toHaveAttribute("data-variant", fills[theme][1]!);
      const [boxA, boxG] = [await a.boundingBox(), await g.boundingBox()];
      expect(boxA?.height).toBe(boxG?.height);
      expect(boxA?.width).toBe(boxG?.width);
      expect(boxA?.height).toBeGreaterThanOrEqual(44);
      const radius = (l: Locator) =>
        l.evaluate((el) => getComputedStyle(el).borderTopLeftRadius);
      expect(await radius(a)).toBe(await radius(g));
    }
  });

  test("Google's colours are the guideline's", async ({ page }) => {
    await open(page, "onboarding-socialsigninbutton--google");
    const style = (variant: string) =>
      page.locator(`.button[data-variant="${variant}"]`).first().evaluate(
        (el) => {
          const s = getComputedStyle(el);
          const title = getComputedStyle(el.querySelector(".title")!);
          return [
            s.backgroundColor,
            // The 1 px stroke inside the box.
            getComputedStyle(el, "::after").boxShadow.replace(
              / 0px 0px 0px 1px inset$/,
              "",
            ),
            title.color,
          ];
        },
      );
    expect(await style("light")).toEqual([
      "rgb(255, 255, 255)",
      "rgb(116, 119, 117)",
      "rgb(31, 31, 31)",
    ]);
    expect(await style("dark")).toEqual([
      "rgb(19, 19, 20)",
      "rgb(142, 145, 143)",
      "rgb(227, 227, 227)",
    ]);
    expect(await style("neutral")).toEqual([
      "rgb(242, 242, 242)",
      "rgba(0, 0, 0, 0)",
      "rgb(31, 31, 31)",
    ]);
    await expect(page.locator(".button svg").first()).toBeVisible();
  });

  test("both titles use the app's button type, as the other sign-in buttons do", async ({ page }) => {
    await open(page, "onboarding-socialsigninbutton--pair");
    const fonts = await page.locator(".button .title .text").evaluateAll((
      els,
    ) =>
      els.map((el) => {
        const s = getComputedStyle(el);
        return [s.fontFamily, s.fontSize, s.fontWeight].join(" ");
      })
    );
    const button = await page.evaluate(() => {
      const probe = document.createElement("span");
      probe.style.font =
        "var(--wp-type-button-weight, 400) var(--wp-type-button-size) var(--wp-type-button-family)";
      document.querySelector(".button")!.append(probe);
      const s = getComputedStyle(probe);
      const font = [s.fontFamily, s.fontSize, s.fontWeight].join(" ");
      probe.remove();
      return font;
    });
    expect(fonts).toEqual([button, button]);
  });

  test("Google comes first on Android, Apple first on iOS and web", async ({ page }) => {
    const names = page.getByRole("button");
    await open(page, "onboarding-socialsigninbutton--order", {
      look: "android",
    });
    await expect(names.first()).toHaveAccessibleName("Continue with Google");
    await open(page, "onboarding-socialsigninbutton--order", { look: "ios" });
    await expect(names.first()).toHaveAccessibleName("Continue with Apple");
    await open(page, "onboarding-socialsigninbutton--pair", {
      look: "android",
    });
    await expect(names.first()).toHaveAccessibleName("Continue with Google");
  });

  test("Apple's logo is the official file at the button's full height", async ({ page }) => {
    for (const theme of ["light", "dark"] as const) {
      await open(page, "onboarding-socialsigninbutton--apple", { theme });
      const buttons = page.locator('.button[data-provider="apple"]');
      for (const button of await buttons.all()) {
        const logo = button.locator("img");
        await expect(logo).toHaveCount(1);
        await expect(button.locator("svg")).toHaveCount(0);
        await expect.poll(() =>
          logo.evaluate((img: HTMLImageElement) => img.naturalWidth)
        ).toBeGreaterThan(0);
        const [b, l] = [await button.boundingBox(), await logo.boundingBox()];
        expect(Math.round(l!.height)).toBe(Math.round(b!.height));
      }
    }
  });
});
