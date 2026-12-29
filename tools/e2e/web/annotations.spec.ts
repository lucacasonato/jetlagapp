// The seekers' map annotations in the game (SCR-08, 02 §4.6, SRV-22) against
// the local stack on the sim clock: two seekers of one team share what one
// draws, a drawn "eliminate" area changes the elimination and can be switched
// off, a change made offline waits as "not synced yet" and merges on
// reconnect, and the hider never has any. Copy is draft, so the checks use
// test ids, roles and data attributes, not wording.
//
// Headless Firefox has no WebGL2: where a spec draws on the canvas, Firefox
// has the seeker's device send the same note through the api instead, and
// everything that is read off the page is checked on all three browsers.
import { expect, test } from "@playwright/test";
import { ApiError } from "../src/accounts.ts";
import { closeContexts, storedText } from "../src/game-setup.ts";
import {
  annotationsOf,
  drawEliminateArea,
  map,
  NOTE,
  openTools,
  remaining,
  seekers,
  share,
  showGame,
  showMap,
  tapAt,
  tool,
  WIDE_AREA,
} from "./annotations-steps.ts";

test.afterEach(closeContexts);

test.describe("seekers' annotations", () => {
  test("one seeker rules out an area, the other sees it and the shading changes", async ({ browser, browserName }) => {
    const { game, seeker, other } = await seekers(browser);
    await showMap(seeker, browserName !== "firefox");
    await showMap(other);
    for (const page of [seeker, other]) {
      await expect(map(page)).toHaveAttribute("data-annotations", "0");
      await expect(map(page)).toHaveAttribute("data-remaining", /^\d+\/\d+$/);
    }
    const before = await remaining(other);
    expect(before.left).toBe(before.all);
    const shadedBefore = await share(other);

    if (browserName === "firefox") {
      const { session, path } = await annotationsOf(
        seeker,
        game.seeker.email,
        game.gameId,
      );
      await session.call("POST", path, { shape: WIDE_AREA });
    } else {
      await drawEliminateArea(seeker);
    }

    // The other seeker has it live, and the elimination takes it as a
    // manual constraint: stations go and the shading grows, on both.
    for (const page of [seeker, other]) {
      await expect(map(page)).toHaveAttribute("data-annotations", "1", {
        timeout: 20_000,
      });
      await expect(map(page)).toHaveAttribute("data-annotations-pending", "0");
    }
    await expect(async () => {
      const now = await remaining(other);
      expect(now.left).toBeLessThan(before.all);
      expect(await share(other)).toBeGreaterThan(shadedBefore);
    }).toPass({ timeout: 30_000 });
    await expect(async () => {
      expect(await share(seeker)).toBe(await share(other));
    }).toPass();
  });

  test("a ruled-out area is in the list and can be switched off", async ({ browser }) => {
    const { game, seeker, other } = await seekers(browser);
    const { session, path } = await annotationsOf(
      seeker,
      game.seeker.email,
      game.gameId,
    );
    await session.call("POST", path, { shape: WIDE_AREA });
    await showMap(other);
    // Ruled out: fewer stations remain than the map has.
    const ruledOut = async () => {
      const now = await remaining(other);
      expect(now.all).toBeGreaterThan(0);
      expect(now.left).toBeLessThan(now.all);
    };
    await expect(ruledOut).toPass({ timeout: 30_000 });

    // The list is in the Game tab, with the area and its switch.
    await showGame(other);
    const notes = other.getByTestId("map-notes");
    await expect(notes).toHaveAttribute("data-count", "1");
    await notes.getByRole("button", { name: /notes on the map/i }).click();
    await expect(notes).toContainText("Ruled-out area");
    await expect(notes).toContainText(NOTE);
    const rule = notes.getByTestId("manual-constraints").getByRole("switch");
    await expect(rule).toBeChecked();

    // Switched off, it rules nothing out; switched on again, it does.
    await rule.uncheck();
    await showMap(other);
    await expect(async () => {
      const now = await remaining(other);
      expect(now.left).toBe(now.all);
    }).toPass({ timeout: 30_000 });
    await showGame(other);
    // The tab starts closed each time.
    await notes.getByRole("button", { name: /notes on the map/i }).click();
    await rule.check();
    await showMap(other);
    await expect(ruledOut).toPass({ timeout: 30_000 });
  });

  test("the hider never has any: no layer, no tools, no list, nothing on the device, and the api refuses", async ({ browser, browserName }) => {
    const { game, hider, seeker } = await seekers(browser);
    const mine = await annotationsOf(seeker, game.seeker.email, game.gameId);
    await mine.session.call("POST", mine.path, { shape: WIDE_AREA });
    await showMap(seeker);
    await expect(map(seeker)).toHaveAttribute("data-annotations", "1", {
      timeout: 20_000,
    });
    // Seekers have the tools; the hider's map has none of them.
    await showMap(hider, browserName !== "firefox");
    await expect(map(hider)).toHaveAttribute("data-state", "ready");
    await expect(map(hider)).not.toHaveAttribute("data-annotations", /.*/);
    await expect(map(hider).getByRole("button", { name: /draw on the map/i }))
      .toHaveCount(0);
    await showGame(hider);
    await expect(hider.getByTestId("map-notes")).toHaveCount(0);
    await showGame(seeker);
    await expect(seeker.getByTestId("map-notes")).toHaveAttribute(
      "data-count",
      "1",
    );
    // Nothing on the hider's device or in the page, and plenty on a seeker's.
    expect(await storedText(hider)).not.toContain(NOTE);
    expect(await hider.content()).not.toContain(NOTE);
    expect(await storedText(seeker)).toContain(NOTE);
    // The api refuses them whatever the app does.
    const theirs = await annotationsOf(hider, game.hider.email, game.gameId);
    const refused = await theirs.session.call("GET", theirs.path).then(
      () => 200,
      (error: unknown) => error instanceof ApiError ? error.status : -1,
    );
    expect(refused).toBe(403);
  });

  test("an offline change waits as not synced yet and merges when the connection is back", async ({ browser, browserName }) => {
    const { game, seeker, other } = await seekers(browser);
    // A teammate's two pins are there to begin with.
    const mate = await annotationsOf(
      other,
      game.seekerMates[0]!.email,
      game.gameId,
    );
    const pin = (note: string, lat: number) => ({
      kind: "pin",
      point: { lat, lon: 7.4276 },
      note,
    });
    await mate.session.call("POST", mate.path, {
      shape: pin("keep", 43.7396),
    });
    await mate.session.call("POST", mate.path, {
      shape: pin("remove-me", 43.7406),
    });
    // The map with its tools is open before the connection goes: the
    // script that draws on it comes with the page, not with the drawing.
    const draws = browserName !== "firefox";
    await showMap(seeker, draws);
    await showMap(other);
    for (const page of [seeker, other]) {
      await expect(map(page)).toHaveAttribute("data-annotations", "2", {
        timeout: 20_000,
      });
    }
    if (draws) await openTools(seeker);

    // The connection goes. The seeker drops a pin (where there is a canvas)
    // and deletes the other note from the list.
    await seeker.context().setOffline(true);
    if (draws) {
      await tool(seeker, "Pin").click();
      await tapAt(seeker, 0.5, 0.55);
      const sheet = seeker.getByRole("dialog", { name: "Pin" });
      await sheet.getByRole("textbox", { name: "Note" }).fill("made offline");
      await sheet.getByRole("button", { name: "Save" }).click();
      await expect(map(seeker)).toHaveAttribute("data-annotations", "3");
      await expect(map(seeker)).toHaveAttribute(
        "data-annotations-pending",
        "1",
      );
    }
    await showGame(seeker);
    const notes = seeker.getByTestId("map-notes");
    await notes.getByRole("button", { name: /notes on the map/i }).click();
    if (draws) await expect(notes).toContainText("Not synced yet");
    const row = notes.getByRole("listitem").filter({ hasText: "remove-me" });
    await row.getByRole("button", { name: /more actions/i }).click();
    await seeker.getByRole("menuitem", { name: "Delete" }).click();
    await expect(notes).toHaveAttribute("data-count", draws ? "2" : "1");
    // The teammate has seen none of it.
    await expect(map(other)).toHaveAttribute("data-annotations", "2");

    // Back online: what waited goes, the teammate has it, nothing is pending.
    await seeker.context().setOffline(false);
    const expected = draws ? "2" : "1";
    await expect(map(other)).toHaveAttribute("data-annotations", expected, {
      timeout: 30_000,
    });
    await showMap(seeker);
    await expect(map(seeker)).toHaveAttribute("data-annotations", expected, {
      timeout: 30_000,
    });
    await expect(map(seeker)).toHaveAttribute(
      "data-annotations-pending",
      "0",
      { timeout: 30_000 },
    );
    // What the server holds is what both screens say.
    const held = await mate.session.call<
      { items: { shape: { note: string } }[] }
    >("GET", mate.path);
    expect(held.items.map((i) => i.shape.note).sort()).toEqual(
      draws ? ["keep", "made offline"] : ["keep"],
    );
  });
});
