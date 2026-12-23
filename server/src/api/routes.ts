// Handlers for the v1 contract. Each task that adds routes to `@jetlag/api`
// adds their handlers here, or in a file next to this one.
import { contract } from "@jetlag/api";
import { implementApi } from "./implement.ts";
import { mediaRouter } from "./media.ts";
import { problem } from "./problems.ts";

const os = implementApi(contract);

export const router = os.router({
  media: mediaRouter,
  server: {
    status: os.server.status.handler(({ context }) => ({
      version: context.services.version,
      serverTime: context.services.clock.now(),
    })),
  },
  me: {
    get: os.me.get.handler(({ context }) => {
      const { principal } = context;
      // The policy guarantees a verified user. This only narrows the type.
      if (principal?.kind !== "user") throw problem("server.internal");
      return {
        userId: principal.userId,
        emailVerified: principal.emailVerified,
      };
    }),
  },
});
