import { expect, test } from "vitest";
import { z } from "zod";
import { zDuration, zInstant, zZoned } from "@jetlag/time";
import checkedIn from "../openapi.json" with { type: "json" };
import { defineContract, route } from "./contract.ts";
import { generateOpenApi, renderOpenApi } from "./openapi.ts";
import { contract, OPENAPI_INFO } from "./v1.ts";

// deno-lint-ignore no-explicit-any
type Json = Record<string, any>;

test("openapi.json is up to date (run `pnpm --filter @jetlag/api openapi`)", async () => {
  expect(JSON.parse(await renderOpenApi(contract, OPENAPI_INFO))).toEqual(
    checkedIn,
  );
});

test("the document is OpenAPI 3.1 with the v1 paths", async () => {
  const doc = await generateOpenApi(contract, OPENAPI_INFO) as Json;
  expect(doc["openapi"]).toMatch(/^3\.1\./);
  expect(Object.keys(doc["paths"]).sort()).toEqual([
    "/admin/app/bundles",
    "/admin/app/channels/{channel}",
    "/admin/app/channels/{channel}/{bundleId}",
    "/admin/app/channels/{channel}/{bundleId}/freeze",
    "/admin/app/channels/{channel}/{bundleId}/resume",
    "/admin/app/channels/{channel}/{bundleId}/rollout",
    "/admin/auth/logout",
    "/admin/deploy-pending",
    "/admin/deploy-readiness",
    "/admin/errors",
    "/admin/errors/{fingerprint}",
    "/admin/games/{gameId}",
    "/admin/games/{gameId}/events",
    "/admin/games/{gameId}/geo-check",
    "/admin/games/{gameId}/seed",
    "/admin/games/{gameId}/state",
    "/admin/load-games/end",
    "/admin/maps/import-fixture",
    "/admin/unlock/editions/{editionId}/entries",
    "/admin/unlock/editions/{editionId}/entries/activate",
    "/admin/unlock/editions/{editionId}/entries/retire",
    "/admin/unlock/editions/{editionId}/state",
    "/admin/unlock/imports",
    "/v1/app/bundle",
    "/v1/auth/admin/ci/token",
    "/v1/auth/admin/device",
    "/v1/auth/admin/device/approve",
    "/v1/auth/admin/device/token",
    "/v1/auth/apple",
    "/v1/auth/email/challenge",
    "/v1/auth/email/link/{token}",
    "/v1/auth/email/start",
    "/v1/auth/email/verify",
    "/v1/auth/google",
    "/v1/auth/logout",
    "/v1/auth/passkey/authenticate/options",
    "/v1/auth/passkey/authenticate/verify",
    "/v1/auth/passkey/register/options",
    "/v1/auth/passkey/register/verify",
    "/v1/auth/refresh",
    "/v1/auth/social/nonce",
    "/v1/auth/step-up/email",
    "/v1/auth/step-up/passkey",
    "/v1/gallery/maps",
    "/v1/games/{gameId}/courier-token",
    "/v1/games/{gameId}/courier/intents",
    "/v1/games/{gameId}/feed",
    "/v1/games/{gameId}/feed/channels",
    "/v1/games/{gameId}/feed/messages",
    "/v1/games/{gameId}/feed/messages/{messageId}",
    "/v1/games/{gameId}/feed/messages/{messageId}/played",
    "/v1/games/{gameId}/feed/messages/{messageId}/reaction",
    "/v1/games/{gameId}/feed/read",
    "/v1/games/{gameId}/intents",
    "/v1/games/{gameId}/locations",
    "/v1/games/{gameId}/runs/{runId}/annotations",
    "/v1/games/{gameId}/runs/{runId}/annotations/{annotationId}",
    "/v1/games/{gameId}/runs/{runId}/report",
    "/v1/games/{gameId}/streams/{stream}",
    "/v1/games/{gameId}/view",
    "/v1/invites/{token}",
    "/v1/invites/{token}/accept",
    "/v1/map-places",
    "/v1/map-places/zone",
    "/v1/map-versions/{versionId}",
    "/v1/map-versions/{versionId}/access",
    "/v1/map-versions/{versionId}/fork",
    "/v1/maps",
    "/v1/maps/{mapId}",
    "/v1/maps/{mapId}/builds",
    "/v1/maps/{mapId}/builds/{buildId}",
    "/v1/maps/{mapId}/builds/{buildId}/access",
    "/v1/maps/{mapId}/curation",
    "/v1/maps/{mapId}/curation/areas",
    "/v1/maps/{mapId}/curation/categories",
    "/v1/maps/{mapId}/curation/categories/{key}",
    "/v1/maps/{mapId}/curation/decisions",
    "/v1/maps/{mapId}/curation/features",
    "/v1/maps/{mapId}/curation/new",
    "/v1/maps/{mapId}/curation/orphans",
    "/v1/maps/{mapId}/curation/provenance",
    "/v1/maps/{mapId}/curation/stations",
    "/v1/maps/{mapId}/curation/stations/provenance",
    "/v1/maps/{mapId}/draft",
    "/v1/maps/{mapId}/draft/edits",
    "/v1/maps/{mapId}/draft/lock",
    "/v1/maps/{mapId}/draft/redo",
    "/v1/maps/{mapId}/draft/region",
    "/v1/maps/{mapId}/draft/undo",
    "/v1/maps/{mapId}/publish",
    "/v1/maps/{mapId}/sandbox",
    "/v1/maps/{mapId}/sandbox/{roomId}",
    "/v1/maps/{mapId}/versions",
    "/v1/maps/{mapId}/versions/{versionId}/deprecate",
    "/v1/me",
    "/v1/me/admin",
    "/v1/me/devices",
    "/v1/me/devices/{deviceId}",
    "/v1/me/devices/{deviceId}/push",
    "/v1/me/entitlements",
    "/v1/me/export",
    "/v1/me/notifications",
    "/v1/me/notifications/test",
    "/v1/media",
    "/v1/media/{id}",
    "/v1/media/{id}/complete",
    "/v1/media/{id}/upload",
    "/v1/rooms",
    "/v1/rooms/{roomId}",
    "/v1/rooms/{roomId}/invites",
    "/v1/rooms/{roomId}/invites/{inviteId}",
    "/v1/rooms/{roomId}/members/{userId}",
    "/v1/rooms/{roomId}/readiness",
    "/v1/rooms/{roomId}/start",
    "/v1/rooms/{roomId}/teams",
    "/v1/rooms/{roomId}/teams/shuffle",
    "/v1/rooms/{roomId}/teams/{teamId}",
    "/v1/server/status",
    "/v1/telemetry/errors",
    "/v1/unlock/challenges",
    "/v1/unlock/challenges/{id}/answer",
    "/v1/unlock/editions",
  ]);
});

const sample = defineContract({
  things: route({
    method: "POST",
    path: "/v1/things/{id}",
    summary: "Sample",
    tags: ["sample"],
    policy: { kind: "room", param: "roomId", role: "member" },
    input: z.object({
      id: z.string(),
      at: zInstant,
      within: zDuration.optional(),
      starts: zZoned,
    }),
    output: z.object({ at: zInstant, count: z.number().int() }),
  }),
  read: route({
    method: "GET",
    path: "/v1/things",
    summary: "Read",
    tags: ["sample"],
    policy: { kind: "user", verified: true },
    output: z.object({ ok: z.boolean() }),
  }),
});

test("time values are documented by their wire format", async () => {
  const doc = await generateOpenApi(sample, OPENAPI_INFO) as Json;
  const op = doc["paths"]["/v1/things/{id}"]["post"];
  const body = op["requestBody"]["content"]["application/json"]["schema"];
  expect(body["properties"]["at"]).toEqual({
    type: "string",
    format: "date-time",
  });
  expect(body["properties"]["within"]).toEqual({
    type: "string",
    format: "duration",
  });
  expect(body["properties"]["starts"]["x-format"]).toBe("rfc9557");
  expect(body["required"]).toEqual(["at", "starts"]);
  const out = op["responses"]["200"]["content"]["application/json"]["schema"];
  expect(out["properties"]["at"]["format"]).toBe("date-time");
  expect(out["properties"]["count"]["type"]).toBe("integer");
});

test("writes document the required Idempotency-Key, reads do not", async () => {
  const doc = await generateOpenApi(sample, OPENAPI_INFO) as Json;
  const write = doc["paths"]["/v1/things/{id}"]["post"];
  expect(write["parameters"]).toContainEqual({
    $ref: "#/components/parameters/IdempotencyKey",
  });
  expect(doc["components"]["parameters"]["IdempotencyKey"]).toMatchObject({
    name: "Idempotency-Key",
    in: "header",
    required: true,
  });
  const read = doc["paths"]["/v1/things"]["get"];
  expect(JSON.stringify(read["parameters"] ?? [])).not.toContain("Idempotency");
});

test("every operation carries its policy and problem responses", async () => {
  const doc = await generateOpenApi(contract, OPENAPI_INFO) as Json;
  for (const item of Object.values<Json>(doc["paths"])) {
    for (const op of Object.values<Json>(item)) {
      expect(op["x-policy"]).toBeDefined();
      expect(op["security"]).toBeDefined();
      for (const [status, response] of Object.entries<Json>(op["responses"])) {
        if (status.startsWith("2")) continue;
        expect(Object.keys(response["content"]), status).toEqual([
          "application/problem+json",
        ]);
      }
    }
  }
  expect(doc["paths"]["/v1/server/status"]["get"]["security"]).toEqual([]);
  expect(doc["paths"]["/v1/me"]["get"]["security"]).toEqual([{ bearer: [] }]);
});

test("the Problem schema lists the codes and has no title or detail", async () => {
  const doc = await generateOpenApi(contract, OPENAPI_INFO) as Json;
  const problem = doc["components"]["schemas"]["Problem"];
  expect(problem["properties"]["code"]["enum"]).toContain("request.invalid");
  expect(problem["properties"]).not.toHaveProperty("title");
  expect(problem["properties"]).not.toHaveProperty("detail");
  expect(problem["additionalProperties"]).toBe(false);
});

test("no time field in the document is a number", () => {
  const timeish = /(At|Ms|Time)$|^(ts|t|duration.*)$/;
  const walk = (node: unknown, path: string) => {
    if (Array.isArray(node)) node.forEach((n, i) => walk(n, `${path}/${i}`));
    else if (node && typeof node === "object") {
      const props = (node as Json)["properties"] as Json | undefined;
      for (const [name, schema] of Object.entries(props ?? {})) {
        if (timeish.test(name)) {
          expect(["number", "integer"], `${path}/${name}`).not.toContain(
            schema.type,
          );
        }
      }
      for (const [k, v] of Object.entries(node)) walk(v, `${path}/${k}`);
    }
  };
  walk(checkedIn, "");
});
