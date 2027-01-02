// Deleting and archiving a map (02 §1.12, 03 §2.3) against the local stack. The
// author deletes a draft from the Maps tab (the row's menu) and from the map's
// page; a published map that a room uses is archived, hidden from the list and
// the pickers while the room keeps its version; someone else cannot delete it
// and is not offered the row. Nothing goes until the control is held. Copy is
// draft, so the checks use test ids, roles and the api's answers.
import { expect, type Page, test } from "@playwright/test";
import {
  ApiError,
  grantProducts,
  ownSession,
  signIn,
  signInWithMaps,
} from "../src/accounts.ts";
import { e2eEnv } from "../src/env.ts";
import { MailpitClient } from "../src/mailpit.ts";

const env = e2eEnv();
const mail = new MailpitClient(env.mailpitUrl);

test.use({ viewport: { width: 390, height: 844 } });

const SCHEDULE = {
  days: [],
  hardOutAt: null,
  hardOutRunPolicy: "score_as_found",
};

// The section is a list item too: the row is the innermost one.
const rowOf = (page: Page, title: string) =>
  page.getByTestId("maps-home").getByRole("listitem").filter({
    hasText: title,
  }).last();

/** Opens the row's menu and picks its action. */
async function pickRowAction(
  page: Page,
  title: string,
  action: string,
): Promise<void> {
  await rowOf(page, title).getByRole("button", { name: "More actions" })
    .click();
  await page.getByRole("menuitem", { name: action }).click();
  await expect(page.getByTestId("confirm-sheet")).toBeVisible();
}

/**
 * A press does not delete; only the hold does. The hold is a pointer held on
 * the control, as a person does it, so it does not depend on where focus is.
 */
async function confirm(page: Page): Promise<void> {
  const hold = page.getByTestId("confirm-hold").getByRole("button");
  await hold.click();
  await expect(page.getByTestId("confirm-sheet")).toBeVisible();
  const box = (await hold.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(1000);
  await page.mouse.up();
  await expect(page.getByTestId("confirm-sheet")).toHaveCount(0);
}

const statusOf = (
  error: unknown,
) => (error instanceof ApiError ? error.status : undefined);

test.describe("delete a map", () => {
  test("the author deletes a draft from the Maps tab", async ({ page, context }) => {
    const session = await signInWithMaps(context, env, { maps: [] });
    const keep = await session.call<{ id: string }>("POST", "/v1/maps", {
      title: "Lisbon trams",
      visibility: "private",
    });
    const gone = await session.call<{ id: string }>("POST", "/v1/maps", {
      title: "Porto metro",
      visibility: "private",
    });
    await page.goto(`${env.webUrl}/maps`);
    await expect(rowOf(page, "Porto metro")).toBeVisible();

    await pickRowAction(page, "Porto metro", "Delete map");
    // Closing the sheet asks nothing and deletes nothing.
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("confirm-sheet")).toHaveCount(0);
    await expect(rowOf(page, "Porto metro")).toBeVisible();

    await pickRowAction(page, "Porto metro", "Delete map");
    await confirm(page);
    await expect(page.getByTestId("maps-notice")).toContainText("Porto metro");
    await expect(rowOf(page, "Porto metro")).toHaveCount(0);
    await expect(rowOf(page, "Lisbon trams")).toBeVisible();

    // The api agrees: the draft is gone, the other map is not touched.
    const read = await session.call("GET", `/v1/maps/${gone.id}`).catch((
      e: unknown,
    ) => e);
    expect(statusOf(read)).toBe(404);
    const draft = await session.call("GET", `/v1/maps/${gone.id}/draft`).catch((
      e: unknown,
    ) => e);
    expect(statusOf(draft)).toBe(404);
    await session.call("GET", `/v1/maps/${keep.id}`);
    await page.reload();
    await expect(rowOf(page, "Porto metro")).toHaveCount(0);
  });

  test("the author deletes a map from its own page and lands on the list", async ({ page, context }) => {
    const session = await signInWithMaps(context, env, { maps: [] });
    const map = await session.call<{ id: string }>("POST", "/v1/maps", {
      title: "Bergen ferries",
      visibility: "private",
    });
    await page.goto(`${env.webUrl}/maps/${map.id}`);
    await expect(page.getByTestId("map-danger")).toBeVisible();
    await page.getByTestId("remove-map").click();
    await expect(page.getByTestId("confirm-sheet")).toBeVisible();
    await confirm(page);

    await expect(page.getByTestId("maps-home")).toBeVisible();
    await expect(page.getByTestId("maps-notice")).toContainText(
      "Bergen ferries",
    );
    await expect(page.getByTestId("maps-empty")).toBeVisible();
    const read = await session.call("GET", `/v1/maps/${map.id}`).catch((
      e: unknown,
    ) => e);
    expect(statusOf(read)).toBe(404);
  });

  test("a published map with a game is archived: the game keeps its version", async ({ page, context }) => {
    test.setTimeout(90_000);
    const session = await signInWithMaps(context, env, {
      maps: [{
        id: "map_monaco",
        title: "Monaco weekend",
        stations: 40,
        published: { number: 1, at: "2026-12-12T10:00:00.000Z" },
        visibility: "public",
      }, {
        id: "map_nice",
        title: "Nice trams",
        stations: 30,
        published: { number: 1, at: "2026-12-12T10:00:00.000Z" },
      }],
    });
    const [mapId, versionId] = [...session.versions.entries()].find(([id]) =>
      id.startsWith("map_monaco")
    )!;
    const room = await session.call<{ id: string }>("POST", "/v1/rooms", {
      name: "Monaco game",
      mapVersionId: versionId,
      size: "S",
      units: "metric",
      timeZone: "Europe/Monaco",
      schedule: SCHEDULE,
    });

    await page.goto(`${env.webUrl}/maps`);
    await expect(rowOf(page, "Monaco weekend")).toBeVisible();
    // A published map is archived, and the row says so.
    await rowOf(page, "Monaco weekend").getByRole("button", {
      name: "More actions",
    }).click();
    await expect(page.getByRole("menuitem", { name: "Archive map" }))
      .toBeVisible();
    await expect(page.getByRole("menuitem", { name: "Delete map" }))
      .toHaveCount(0);
    await page.getByRole("menuitem", { name: "Archive map" }).click();
    await confirm(page);
    await expect(page.getByTestId("maps-notice")).toContainText(
      "Monaco weekend",
    );
    await expect(rowOf(page, "Monaco weekend")).toHaveCount(0);
    await expect(rowOf(page, "Nice trams")).toBeVisible();

    // Hidden from reads and from new rooms, by map and by version.
    const read = await session.call("GET", `/v1/maps/${mapId}`).catch((
      e: unknown,
    ) => e);
    expect(statusOf(read)).toBe(404);
    const again = await session.call("POST", "/v1/rooms", {
      name: "Second game",
      mapVersionId: versionId,
      size: "S",
      units: "metric",
      timeZone: "Europe/Monaco",
      schedule: SCHEDULE,
    }).catch((e: unknown) => e);
    expect(statusOf(again)).toBe(422);
    await page.goto(`${env.webUrl}/rooms/new`);
    await expect(page.getByTestId("room-create")).toBeVisible();
    await expect(page.getByRole("radio", { name: /Nice trams/ }))
      .toBeAttached();
    await expect(page.getByRole("radio", { name: /Monaco weekend/ }))
      .toHaveCount(0);

    // The room that pinned it still has it, and opens.
    const kept = await session.call<{ settings: { mapVersionId: string } }>(
      "GET",
      `/v1/rooms/${room.id}`,
    );
    expect(kept.settings.mapVersionId).toBe(versionId);
    await page.goto(`${env.webUrl}/rooms/${room.id}`);
    await expect(page.getByTestId("lobby")).toBeVisible();
  });

  test("someone else cannot delete a map, and is not offered the row", async ({ page, browser, context }) => {
    const owner = await signInWithMaps(context, env, {
      maps: [
        {
          id: "map_shared",
          title: "Shared map",
          stations: 20,
          published: null,
          visibility: "public",
        },
        { id: "map_own", title: "Private map", stations: 20, published: null },
      ],
    });
    const ids = await owner.call<{ items: { id: string; title: string }[] }>(
      "GET",
      "/v1/maps",
    );
    const shared = ids.items.find((m) => m.title === "Shared map")!.id;
    const own = ids.items.find((m) => m.title === "Private map")!.id;

    const other = await browser.newContext({ ignoreHTTPSErrors: true });
    try {
      const signedIn = await signIn(other, env, mail, "Ola");
      const session = await ownSession(other, env, mail, signedIn.account);
      // With the base game they may make maps: what is refused is the map.
      grantProducts(signedIn.account.userId, ["base"]);
      // A shared map is seen and refused, a private one is not even seen.
      const refused = await session.call("DELETE", `/v1/maps/${shared}`).catch((
        e: unknown,
      ) => e);
      expect(statusOf(refused)).toBe(403);
      const hidden = await session.call("DELETE", `/v1/maps/${own}`).catch((
        e: unknown,
      ) => e);
      expect(statusOf(hidden)).toBe(404);

      // Their own page of the shared map has no delete row.
      const theirs = await other.newPage();
      await theirs.goto(`${env.webUrl}/maps/${shared}`);
      await expect(theirs.getByTestId("map-detail")).toBeVisible();
      await expect(theirs.getByTestId("remove-map")).toHaveCount(0);
    } finally {
      await other.close();
    }

    // Both maps are still the owner's.
    await page.goto(`${env.webUrl}/maps`);
    await expect(rowOf(page, "Shared map")).toBeVisible();
    await expect(rowOf(page, "Private map")).toBeVisible();
    await owner.call("GET", `/v1/maps/${shared}`);
  });
});
