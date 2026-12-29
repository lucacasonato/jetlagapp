// Player names in a game (03 §2.7): the e2e accounts have no name when the
// first page reads the room, and the seeker is named later, when their own
// page signs in. The hider's Players list must still name both, never blank:
// a numbered stand-in at first, the name once the room is read again.
import { expect, test } from "@playwright/test";
import { closeContexts, seekingTable } from "../src/game-setup.ts";

test.describe.configure({ timeout: 180_000 });
test.afterEach(closeContexts);

test("a player who had no name when the room was read is never blank", async ({ browser }) => {
  const table = await seekingTable(browser, { tb_2_3_5: 1 });
  await table.hider.getByRole("navigation").getByRole("button", {
    name: /^game$/i,
  }).click();
  const players = table.hider.getByTestId("players");
  await expect(players).toBeVisible({ timeout: 20_000 });
  // Both rows carry a name: "E2E Player" or the stand-in "Player 2".
  await expect(async () => {
    const text = await players.innerText();
    expect(text.match(/Player/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
  }).toPass();
});
