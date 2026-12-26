// Games on one stack share the Monaco fixture map. Each game has new bots
// (new users), so a second game must find the map as usable as the first.
import { assertEquals } from "@std/assert";
import { Bot, type Failure } from "./bot.ts";
import { playGame } from "./game.ts";
import { openLobby } from "./lobby.ts";
import { type Stack, startInProc } from "./stack.ts";

async function lobbyOf(stack: Stack, tag: string, failures: Failure[]) {
  const bots = [1, 2].map((i) =>
    new Bot({
      name: `bot${i}`,
      email: `bot${i}-${tag}@simbot.test`,
      apiUrl: stack.apiUrl,
      fetch: stack.fetch,
      inbox: stack.inbox,
      onFailure: (f) => failures.push(f),
    })
  );
  for (const bot of bots) await bot.signIn();
  const { mapVersionId } = await stack.provision(bots.map((b) => b.userId));
  return await openLobby(bots, mapVersionId);
}

Deno.test("games on the same map version run back to back", async () => {
  const stack = await startInProc();
  try {
    for (const seed of [1, 2]) {
      const report = await playGame({ stack, players: 2, seed });
      assertEquals(report.failures, []);
      assertEquals(report.status, "completed");
    }
  } finally {
    await stack.stop();
  }
});

Deno.test("games on the same map version run at the same time", async () => {
  const stack = await startInProc();
  const failures: Failure[] = [];
  try {
    const [a, b] = await Promise.all([
      lobbyOf(stack, "a", failures),
      lobbyOf(stack, "b", failures),
    ]);
    // A third game starts while the first two are running.
    const c = await lobbyOf(stack, "c", failures);
    assertEquals(failures, []);
    assertEquals(new Set([a.gameId, b.gameId, c.gameId]).size, 3);
  } finally {
    await stack.stop();
  }
});
