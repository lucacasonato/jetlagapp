// The v1 contract. SRV-03 only defines the machinery and two routes that prove
// it. Resource routes (05 §4.2) are added by the tasks that own them.
import { zInstant } from "@jetlag/time";
import { z } from "zod";
import { defineContract, route } from "./contract.ts";
import { mediaRoutes } from "./media.ts";

export const contract = defineContract({
  server: {
    status: route({
      method: "GET",
      path: "/v1/server/status",
      summary: "Server version and time",
      tags: ["server"],
      policy: { kind: "public", rateLimit: "public.default" },
      output: z.object({
        version: z.string(),
        serverTime: zInstant,
      }),
    }),
  },
  media: mediaRoutes,
  me: {
    // TODO(AUTH-01): the full profile.
    get: route({
      method: "GET",
      path: "/v1/me",
      summary: "The signed-in user",
      tags: ["me"],
      policy: { kind: "user", verified: true },
      output: z.object({
        userId: z.string(),
        emailVerified: z.boolean(),
      }),
    }),
  },
});

export type Contract = typeof contract;

export const OPENAPI_INFO = { title: "JetLag API", version: "1.0.0" } as const;
