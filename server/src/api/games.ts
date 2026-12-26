// Handlers for the game routes (05 §4.2): the view, the one endpoint that
// takes every action, and the courier token. The `Idempotency-Key` is the
// intent id, and the receipt time is taken when the request arrives, so the
// rules judge deadlines on it (R9).
import { contract } from "@jetlag/api";
import type { GameApi } from "../game/api.ts";
import type { ApiContext } from "./context.ts";
import { implementApi } from "./implement.ts";
import { problem } from "./problems.ts";

const os = implementApi(contract);

function gamesOf(context: ApiContext): GameApi {
  const games = context.services.games;
  if (games === undefined) throw problem("server.unavailable");
  return games;
}

/** The key of an action. The idempotency middleware has already required a valid one. */
function keyOf(context: ApiContext): string {
  return context.http.idempotencyKey ?? "";
}

export const gamesRouter = {
  view: os.games.view.handler(({ context, input }) => {
    const { principal } = context;
    if (principal?.kind !== "user") throw problem("server.internal");
    return gamesOf(context).view(principal.userId, input.gameId);
  }),
  runReport: os.games.runReport.handler(({ context, input }) => {
    const { principal } = context;
    if (principal?.kind !== "user") throw problem("server.internal");
    return gamesOf(context).runReport(
      principal.userId,
      input.gameId,
      input.runId,
    );
  }),
  intent: os.games.intent.handler(({ context, input }) => {
    // Taken first: the time spent in the middleware is not the player's.
    const receivedAt = context.services.clock.now();
    const { principal } = context;
    if (principal?.kind !== "user") throw problem("server.internal");
    const { gameId, ...body } = input;
    return gamesOf(context).intent(
      principal.userId,
      gameId,
      keyOf(context),
      body,
      receivedAt,
      () => {
        context.state.replayed = true;
      },
    );
  }),
  courierToken: os.games.courierToken.handler(async ({ context, input }) => {
    const { principal, services } = context;
    if (principal?.kind !== "user") throw problem("server.internal");
    const tokens = services.auth?.scopedTokens;
    if (tokens === undefined) throw problem("server.unavailable");
    // Only a member of the game gets one (the policy has checked).
    return await tokens.issueCourier({
      userId: principal.userId,
      gameId: input.gameId,
      sessionId: principal.sessionId,
    });
  }),
  courierIntent: os.games.courierIntent.handler(({ context, input }) => {
    const receivedAt = context.services.clock.now();
    const { principal } = context;
    if (principal?.kind !== "scopedToken") throw problem("server.internal");
    const { gameId, ...body } = input;
    return gamesOf(context).intent(
      principal.userId,
      gameId,
      keyOf(context),
      body,
      receivedAt,
      () => {
        context.state.replayed = true;
      },
    );
  }),
};
