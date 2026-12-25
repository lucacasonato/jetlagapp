// @jetlag/simbot: scripted bot players that play a game over the real API
// (05 §17.4, TEST-03). `deno task simbot` is the command line.
export { Bot, type Failure } from "./bot.ts";
export { playGame, type PlayOptions, type Report } from "./game.ts";
export { Rng } from "./rng.ts";
export {
  routeFromGpx,
  type RouteSpec,
  type TimedFix,
  Walker,
} from "./routes.ts";
export { connectLocal, type Stack, startInProc } from "./stack.ts";
export { askOrder, STRATEGIES, type Strategy } from "./strategy.ts";
