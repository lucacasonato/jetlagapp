import { assertEquals } from "@std/assert";
import * as mod from "./index.ts";

Deno.test("@jetlag/simbot exports the bot toolkit", () => {
  assertEquals(Object.keys(mod).sort(), [
    "Bot",
    "Rng",
    "STRATEGIES",
    "Walker",
    "askOrder",
    "connectLocal",
    "playGame",
    "routeFromGpx",
    "startInProc",
  ]);
});
