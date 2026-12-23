// The HTTP side of the uplink: `POST /v1/games/{gameId}/locations` ends in the
// same ingest as the `loc` frame, after the same membership checks.
import type { LocationUplinkService } from "../api/context.ts";
import { problem } from "../api/problems.ts";
import type { MembershipLookup } from "../realtime/viewers.ts";
import type { LocationService } from "./service.ts";

export function locationUplink(
  service: LocationService,
  members: MembershipLookup,
): LocationUplinkService {
  return {
    async upload({ userId, gameId, batch }) {
      const membership = members.membershipOf(gameId, userId);
      if (membership === undefined) throw problem("auth.forbidden");
      const result = await service.ingest({
        gameId,
        userId,
        membership,
        batch: { game: gameId, ...batch },
      });
      if (!result.ok) {
        throw problem(
          result.code === "server.unavailable"
            ? "server.unavailable"
            : "auth.forbidden",
        );
      }
      return {
        accepted: result.accepted,
        dropped: result.dropped,
        sharing: result.sharing,
      };
    },
  };
}
