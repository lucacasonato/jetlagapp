import { assertEquals } from "@std/assert";
import { FakeClock } from "@jetlag/time";
import { Logger } from "./log.ts";
import { contract, listRoutes } from "@jetlag/api";
import { createApp } from "./server.ts";

const WEB = "https://app.example.test";

function app(withCors = true) {
  const logger = new Logger({
    clock: new FakeClock(Temporal.Instant.from("2026-01-01T00:00:00Z")),
    sink: () => {},
  });
  return createApp({
    logger,
    ...(withCors ? { cors: { webOrigins: [WEB] } } : {}),
  });
}

const request = (
  method: string,
  path: string,
  headers: Record<string, string> = {},
) => new Request(`http://localhost${path}`, { method, headers });

Deno.test("cors: the web origin gets credentials and an exact origin", async () => {
  const res = await app().handler(
    request("GET", "/v1/server/status", { origin: WEB }),
  );
  await res.body?.cancel();
  assertEquals(res.headers.get("access-control-allow-origin"), WEB);
  assertEquals(res.headers.get("access-control-allow-credentials"), "true");
  assertEquals(res.headers.get("vary"), "Origin");
});

Deno.test("cors: native shells get no credentials", async () => {
  for (const origin of ["capacitor://localhost", "https://localhost"]) {
    const res = await app().handler(
      request("GET", "/v1/server/status", { origin }),
    );
    await res.body?.cancel();
    assertEquals(res.headers.get("access-control-allow-origin"), origin);
    assertEquals(res.headers.get("access-control-allow-credentials"), null);
  }
});

Deno.test("cors: other origins get nothing but Vary", async () => {
  for (const origin of ["https://evil.example", "null", `${WEB}.evil.test`]) {
    const res = await app().handler(
      request("GET", "/v1/server/status", { origin }),
    );
    await res.body?.cancel();
    assertEquals(res.headers.get("access-control-allow-origin"), null);
    assertEquals(res.headers.get("access-control-allow-credentials"), null);
    assertEquals(res.headers.get("vary"), "Origin");
  }
});

Deno.test("cors: a preflight is answered without reaching the router", async () => {
  const res = await app().handler(
    request("OPTIONS", "/v1/auth/refresh", {
      origin: WEB,
      "access-control-request-method": "POST",
      "access-control-request-headers": "x-client, idempotency-key",
    }),
  );
  assertEquals(res.status, 204);
  assertEquals(res.headers.get("access-control-allow-origin"), WEB);
  assertEquals(res.headers.get("access-control-allow-credentials"), "true");
  const allowed = res.headers.get("access-control-allow-headers") ?? "";
  for (const name of ["x-client", "idempotency-key", "authorization"]) {
    assertEquals(allowed.includes(name), true, name);
  }
});

Deno.test("cors: a preflight from an unlisted origin is not allowed", async () => {
  const res = await app().handler(
    request("OPTIONS", "/v1/auth/refresh", {
      origin: "https://evil.example",
      "access-control-request-method": "POST",
    }),
  );
  assertEquals(res.headers.get("access-control-allow-origin"), null);
  assertEquals(res.headers.get("access-control-allow-methods"), null);
});

Deno.test("cors: no headers outside /v1, without an Origin, or without the option", async () => {
  const health = await app().handler(
    request("GET", "/healthz", { origin: WEB }),
  );
  await health.body?.cancel();
  assertEquals(health.headers.get("access-control-allow-origin"), null);
  const noOrigin = await app().handler(request("GET", "/v1/server/status"));
  await noOrigin.body?.cancel();
  assertEquals(noOrigin.headers.get("access-control-allow-origin"), null);
  assertEquals(noOrigin.headers.get("vary"), null);
  const off = await app(false).handler(
    request("GET", "/v1/server/status", { origin: WEB }),
  );
  await off.body?.cancel();
  assertEquals(off.headers.get("access-control-allow-origin"), null);
});

Deno.test("every response says nosniff, problems and health checks included", async () => {
  for (const path of ["/healthz", "/v1/server/status", "/v1/nope"]) {
    const res = await app().handler(request("GET", path));
    await res.body?.cancel();
    assertEquals(res.headers.get("x-content-type-options"), "nosniff", path);
  }
});

const NATIVE = ["https://localhost", "capacitor://localhost"];

function preflight(path: string, origin: string, method = "POST") {
  return app().handler(
    request("OPTIONS", path, {
      origin,
      "access-control-request-method": method,
      "access-control-request-headers":
        "authorization, content-type, content-encoding, idempotency-key",
    }),
  );
}

Deno.test("cors: the location uplink answers a preflight from both native shells", async () => {
  for (const origin of NATIVE) {
    const res = await preflight("/v1/games/rom_abc/locations", origin);
    assertEquals(res.status, 204, origin);
    assertEquals(res.headers.get("access-control-allow-origin"), origin);
    assertEquals(res.headers.get("access-control-allow-credentials"), null);
    assertEquals(
      res.headers.get("access-control-allow-methods")?.includes("POST"),
      true,
    );
    const allowed = res.headers.get("access-control-allow-headers") ?? "";
    for (const name of ["authorization", "content-type", "content-encoding"]) {
      assertEquals(allowed.includes(name), true, `${origin} ${name}`);
    }
  }
});

Deno.test("cors: every registered /v1 route answers a preflight, /admin routes none", async () => {
  const routes = listRoutes(contract);
  assertEquals(routes.length > 50, true);
  for (const route of routes) {
    const path = route.httpPath.replace(/\{[^}]+\}/g, "x1");
    for (const origin of [WEB, ...NATIVE]) {
      const res = await preflight(path, origin, route.method);
      await res.body?.cancel();
      const label = `${route.method} ${route.httpPath} from ${origin}`;
      // Operator routes (`/admin`) are for tools, not browsers: no CORS.
      if (!route.httpPath.startsWith("/v1/")) {
        assertEquals(
          res.headers.get("access-control-allow-origin"),
          null,
          label,
        );
        continue;
      }
      assertEquals(res.status, 204, label);
      assertEquals(
        res.headers.get("access-control-allow-origin"),
        origin,
        label,
      );
      assertEquals(
        res.headers.get("access-control-allow-methods")?.includes(
          route.method,
        ),
        true,
        label,
      );
    }
  }
});

Deno.test("cors: a preflight is never a 405, even for a path no route has", async () => {
  for (const path of ["/v1/nope", "/v1/games/x1/locations"]) {
    const res = await preflight(path, "https://localhost");
    await res.body?.cancel();
    assertEquals(res.status, 204, path);
  }
});
