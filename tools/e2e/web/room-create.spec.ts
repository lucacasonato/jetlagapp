// Create room (SCR-05, 03 §4.2) against the local stack. The account signs in
// over the api (`signIn`) and gets the base game and some maps straight from the
// database (`src/accounts.ts`). Copy is draft, so the checks use roles, test
// ids and the settings that come back from the api, not wording.
import { expect, type Page, test } from "@playwright/test";
import { type Session, signInWithMaps } from "../src/accounts.ts";
import { e2eEnv } from "../src/env.ts";

const env = e2eEnv();

interface RoomSettings {
  name: string;
  mapVersionId: string;
  size: string;
  units: string;
  timeZone: string;
  rotations: number;
  expansion: boolean;
  deck: unknown;
  announceEndGameToSeekers: boolean;
  inAppDice: boolean;
  requireOfflinePack: boolean;
  positionRetentionDays: number;
  schedule: {
    days: { startsAt: string; endsAt: string }[];
    hardOutAt: string | null;
    hardOutRunPolicy: string;
  };
}

interface RoomView {
  id: string;
  status: string;
  ownerUserId: string;
  settings: RoomSettings;
  map: { title: string; version: number } | null;
  members: { userId: string; role: string }[];
}

/** The room as the api has it. The session asks for a new token if the page took its own. */
const roomOf = (session: Session, roomId: string) =>
  session.call<RoomView>("GET", `/v1/rooms/${roomId}`);

async function open(page: Page, path = "/rooms/new"): Promise<void> {
  await page.goto(`${env.webUrl}${path}`);
  await expect(page.getByTestId("room-create")).toBeVisible();
}

const next = (page: Page) => page.getByRole("button", { name: "Next" });
const create = (page: Page) =>
  page.getByRole("button", { name: "Create room" });

async function pickMap(page: Page, title: string): Promise<void> {
  await page.getByRole("radio", { name: new RegExp(title) }).check({
    force: true,
  });
}

async function pickZone(page: Page, zone: string): Promise<void> {
  const box = page.getByRole("combobox", { name: "Time zone" });
  await box.click();
  await box.fill(zone);
  await page.getByRole("option", { name: zone, exact: true }).click();
}

async function fillDay(
  page: Page,
  day: number,
  date: string,
  start: string,
  end: string,
): Promise<void> {
  const card = page.getByTestId(`day-${day}`);
  await card.getByLabel("Date").fill(date);
  await card.getByLabel("Starts").fill(start);
  await card.getByLabel("Ends").fill(end);
}

/** Steps 1 to 3 with the map picked and the defaults kept. */
async function toSchedule(page: Page): Promise<void> {
  await pickMap(page, "Zurich");
  await next(page).click();
  await next(page).click();
  await next(page).click();
  await expect(page.getByTestId("step-schedule")).toBeVisible();
}

test.describe("create room", () => {
  // A phone: the stepper. The last test widens the page.
  test.use({ viewport: { width: 390, height: 844 } });

  test("creates a room through every step, and the api has what was chosen", async ({ page, context }) => {
    const account = await signInWithMaps(context, env, {
      products: ["base", "exp1"],
    });
    await open(page);

    // 1. Map and name. The name starts as the map's title.
    await expect(page.getByTestId("step-map")).toBeVisible();
    await pickMap(page, "Zurich");
    const name = page.getByLabel("Room name");
    await expect(name).toHaveValue("Zurich");
    await name.fill("Weekend in Zurich");
    await next(page).click();

    // 2. Size and units. 312 stations: the rules suggest medium, and it is on.
    await expect(page.getByTestId("step-size")).toBeVisible();
    await expect(page.getByRole("radio", { name: /Medium/ })).toBeChecked();
    await page.getByRole("radio", { name: /Large/ }).check({ force: true });
    await page.getByRole("radio", { name: "Imperial" }).check({ force: true });
    await next(page).click();

    // 3. Rules and privacy. The expansion is on: this account owns it.
    await expect(page.getByTestId("step-rules")).toBeVisible();
    await expect(page.getByRole("switch", { name: /Expansion/ })).toBeChecked();
    await page.getByRole("button", { name: /Increase .?Rotations/ }).click();
    await page.getByRole("switch", { name: /Announce the end game/ }).check({
      force: true,
    });
    await page.getByRole("button", { name: /Increase .?Keep positions/ })
      .click();
    await page.getByRole("button", { name: /Increase .?Keep positions/ })
      .click();
    await next(page).click();

    // 4. Schedule: two days in Zurich, across the autumn clock change, and a hard out.
    await expect(page.getByTestId("step-schedule")).toBeVisible();
    await pickZone(page, "Europe/Zurich");
    await fillDay(page, 1, "2026-10-24", "09:00", "21:00");
    await page.getByRole("button", { name: "Add game day" }).click();
    await fillDay(page, 2, "2026-10-25", "09:00", "18:00");
    // The rest is the exact time: 12 hours on the clock, 13 in fact.
    await expect(page.getByTestId("rest-1")).toContainText("13");
    await page.getByRole("switch", { name: /Hard out/ }).check({ force: true });
    await page.getByLabel("Date", { exact: true }).last().fill("2026-10-25");
    await page.getByLabel("Time", { exact: true }).fill("18:00");
    await next(page).click();

    // 5. Review, then create.
    await expect(page.getByTestId("step-review")).toBeVisible();
    await expect(page.getByTestId("step-review")).toContainText(
      "Weekend in Zurich",
    );
    await create(page).click();
    await expect(page).toHaveURL(/\/rooms\/rom_[A-Za-z0-9_-]{22}/);

    const id = /\/rooms\/(rom_[A-Za-z0-9_-]{22})/.exec(page.url())![1]!;
    const room = await roomOf(account, id);
    expect(room.status).toBe("lobby");
    expect(room.ownerUserId).toBe(account.account.userId);
    expect(room.members.map((m) => m.role)).toEqual(["owner"]);
    expect(room.map).toMatchObject({ title: "Zurich", version: 3 });
    expect(room.settings).toMatchObject({
      name: "Weekend in Zurich",
      size: "L",
      units: "imperial",
      timeZone: "Europe/Zurich",
      rotations: 2,
      expansion: true,
      // The standard deck: nothing customised.
      deck: null,
      announceEndGameToSeekers: true,
      inAppDice: true,
      requireOfflinePack: false,
      positionRetentionDays: 5,
      schedule: {
        days: [
          {
            startsAt: "2026-10-24T09:00:00+02:00[Europe/Zurich]",
            endsAt: "2026-10-24T21:00:00+02:00[Europe/Zurich]",
          },
          {
            startsAt: "2026-10-25T09:00:00+01:00[Europe/Zurich]",
            endsAt: "2026-10-25T18:00:00+01:00[Europe/Zurich]",
          },
        ],
        hardOutAt: "2026-10-25T18:00:00+01:00[Europe/Zurich]",
        hardOutRunPolicy: "score_as_found",
      },
    });
    expect(room.settings.mapVersionId).toMatch(/^mv_[0-9a-f]{64}$/);
  });

  test("each step says what is missing and stays put", async ({ page, context }) => {
    await signInWithMaps(context, env);
    await open(page);

    // No map, no name.
    await next(page).click();
    await expect(page.getByTestId("step-map")).toBeVisible();
    await expect(page.getByLabel("Room name")).toHaveAttribute(
      "aria-invalid",
      "true",
    );

    // A map that is not published cannot be picked.
    await expect(page.getByRole("radio", { name: /Harbour draft/ }))
      .toBeDisabled();

    await pickMap(page, "Lausanne");
    await page.getByLabel("Room name").fill("   ");
    await next(page).click();
    await expect(page.getByTestId("step-map")).toBeVisible();
    await page.getByLabel("Room name").fill("Lake");
    await next(page).click();

    // 60 stations: small is suggested; asking for large warns but is allowed.
    await expect(page.getByRole("radio", { name: /Small/ })).toBeChecked();
    await page.getByRole("radio", { name: /Large/ }).check({ force: true });
    await expect(page.getByRole("status").filter({ hasText: /small/i }))
      .toBeVisible();
    await next(page).click();
    await next(page).click();

    // The schedule needs a day with a date and two times.
    await next(page).click();
    await expect(page.getByTestId("step-schedule")).toBeVisible();
    await expect(page.getByTestId("day-1").getByLabel("Date")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    await fillDay(page, 1, "2026-06-14", "21:00", "09:00");
    await expect(page.getByTestId("day-1").getByLabel("Ends")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    await next(page).click();
    await expect(page.getByTestId("step-schedule")).toBeVisible();
    await page.getByTestId("day-1").getByLabel("Ends").fill("22:00");
    await next(page).click();
    await expect(page.getByTestId("step-review")).toBeVisible();
  });

  test("a time the clocks skip is an error, one they repeat asks which", async ({ page, context }) => {
    const account = await signInWithMaps(context, env);
    await open(page);
    await toSchedule(page);
    await pickZone(page, "Europe/Zurich");

    // 02:30 does not exist on 2026-03-29 in Zurich.
    await fillDay(page, 1, "2026-03-29", "02:30", "18:00");
    await expect(page.getByTestId("day-1").getByLabel("Starts"))
      .toHaveAttribute(
        "aria-invalid",
        "true",
      );
    await next(page).click();
    await expect(page.getByTestId("step-schedule")).toBeVisible();

    // 02:30 happens twice on 2026-10-25. Nothing is picked for the host.
    await fillDay(page, 1, "2026-10-25", "02:30", "18:00");
    const choice = page.getByRole("radiogroup").or(page.getByRole("group"))
      .filter({
        hasText: /twice/i,
      });
    await expect(choice.first()).toBeVisible();
    await next(page).click();
    await expect(page.getByTestId("step-schedule")).toBeVisible();

    // The visible row: the native radio is hidden, and a click on it is lost.
    await page.getByText(/The second one/).click();
    await expect(page.getByRole("radio", { name: /second/i })).toBeChecked();
    await next(page).click();
    await expect(page.getByTestId("step-review")).toBeVisible();
    await create(page).click();
    await expect(page).toHaveURL(/\/rooms\/rom_/);
    const id = /\/rooms\/(rom_[A-Za-z0-9_-]{22})/.exec(page.url())![1]!;
    const room = await roomOf(account, id);
    // The second 02:30 is the one after the clocks went back: +01:00.
    expect(room.settings.schedule.days[0]!.startsAt).toBe(
      "2026-10-25T02:30:00+01:00[Europe/Zurich]",
    );
  });

  test("a room zone that is not the device's keeps its own clock", async ({ page, context }) => {
    // The browser runs on UTC (playwright.config.ts). The room is in New York.
    const account = await signInWithMaps(context, env);
    await open(page);
    await toSchedule(page);
    await pickZone(page, "America/New_York");
    await fillDay(page, 1, "2026-06-14", "09:00", "21:00");
    // The device's time is shown as a second line.
    await expect(page.getByTestId("day-1")).toContainText(/1:00\s?PM/);
    await next(page).click();
    await create(page).click();
    await expect(page).toHaveURL(/\/rooms\/rom_/);
    const id = /\/rooms\/(rom_[A-Za-z0-9_-]{22})/.exec(page.url())![1]!;
    const room = await roomOf(account, id);
    expect(room.settings.timeZone).toBe("America/New_York");
    expect(room.settings.schedule.days[0]).toEqual({
      startsAt: "2026-06-14T09:00:00-04:00[America/New_York]",
      endsAt: "2026-06-14T21:00:00-04:00[America/New_York]",
    });
  });

  test("play now needs no schedule", async ({ page, context }) => {
    const account = await signInWithMaps(context, env);
    await open(page);
    await toSchedule(page);
    await page.getByRole("radio", { name: "Play now" }).check({ force: true });
    await expect(page.getByTestId("day-1")).toHaveCount(0);
    await next(page).click();
    await create(page).click();
    await expect(page).toHaveURL(/\/rooms\/rom_/);
    const id = /\/rooms\/(rom_[A-Za-z0-9_-]{22})/.exec(page.url())![1]!;
    const room = await roomOf(account, id);
    expect(room.settings.schedule).toEqual({
      days: [],
      hardOutAt: null,
      hardOutRunPolicy: "score_as_found",
    });
  });

  test("a map in the address is picked, and a deprecated version needs a yes", async ({ page, context }) => {
    const account = await signInWithMaps(context, env, {
      maps: [{
        id: "map_wrong",
        title: "Wrong turn",
        stations: 120,
        published: {
          number: 2,
          at: "2026-12-10T10:00:00.000Z",
          lifecycle: "deprecated",
        },
      }],
    });
    const maps = await account.call<{ items: { id: string }[] }>(
      "GET",
      "/v1/maps",
    );
    const mapId = maps.items[0]!.id;
    await open(page, `/rooms/new?mapId=${mapId}`);
    await expect(page.getByRole("radio", { name: /Wrong turn/ })).toBeChecked();
    await expect(page.getByLabel("Room name")).toHaveValue("Wrong turn");
    // Not confirmed yet: the step does not move.
    await next(page).click();
    await expect(page.getByTestId("step-map")).toBeVisible();
    await page.getByRole("checkbox", { name: /anyway/i }).check({
      force: true,
    });
    await next(page).click();
    await expect(page.getByTestId("step-size")).toBeVisible();
  });

  test("a failed create is kept and retried without making a second room", async ({ page, context }) => {
    const account = await signInWithMaps(context, env);
    await open(page);
    await toSchedule(page);
    await fillDay(page, 1, "2026-06-14", "09:00", "21:00");
    await next(page).click();

    await context.setOffline(true);
    await create(page).click();
    await expect(page.getByTestId("create-failure")).toBeVisible();
    await expect(page).toHaveURL(`${env.webUrl}/rooms/new`);

    await context.setOffline(false);
    await create(page).click();
    await expect(page).toHaveURL(/\/rooms\/rom_/);
    const rooms = await account.call<{ items: unknown[] }>("GET", "/v1/rooms");
    expect(rooms.items).toHaveLength(1);
  });

  test("the stepper has the page's inset and Next sits at the bottom of the window", async ({ page, context }) => {
    await signInWithMaps(context, env);
    await open(page);
    const view = page.viewportSize()!;
    // The header lines up with the content, not the screen's edge.
    const title = (await page.getByRole("heading", { name: "Map", exact: true })
      .boundingBox())!;
    expect(title.x).toBeGreaterThanOrEqual(16);
    // The primary action is at the bottom, whatever the content's height.
    const box = (await next(page).boundingBox())!;
    expect(box.y + box.height).toBeGreaterThan(view.height - 48);
    expect(box.y + box.height).toBeLessThanOrEqual(view.height);
  });

  test("without the base game nothing can be created", async ({ page, context }) => {
    await signInWithMaps(context, env, { products: [] });
    await page.goto(`${env.webUrl}/rooms/new`);
    await expect(page.getByTestId("room-create-locked")).toBeVisible();
    await expect(create(page)).toHaveCount(0);
  });

  test("a wide screen is one page of sections with the room beside it", async ({ page, context }) => {
    await page.setViewportSize({ width: 1280, height: 1000 });
    const account = await signInWithMaps(context, env);
    await open(page);
    for (const step of ["map", "size", "rules", "schedule"]) {
      await expect(page.getByTestId(`step-${step}`)).toBeVisible();
    }
    // Nothing is created while something is missing, and the page says what.
    await create(page).click();
    await expect(page.getByLabel("Room name")).toHaveAttribute(
      "aria-invalid",
      "true",
    );

    await pickMap(page, "Zurich");
    await fillDay(page, 1, "2026-06-14", "09:00", "21:00");
    await create(page).click();
    await expect(page).toHaveURL(/\/rooms\/rom_/);
    const id = /\/rooms\/(rom_[A-Za-z0-9_-]{22})/.exec(page.url())![1]!;
    const room = await roomOf(account, id);
    expect(room.settings.name).toBe("Zurich");
    expect(room.settings.size).toBe("M");
  });
});
