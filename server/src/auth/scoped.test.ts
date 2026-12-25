import { assert, assertEquals } from "@std/assert";
import { ScopedTokens } from "./scoped.ts";
import { sessionVerifier } from "./verifier.ts";
import { createTestAuth, signIn } from "./testing.ts";
import { hours } from "@jetlag/time";

const SECRET = "scoped-token-test-secret-0123456789";

Deno.test("a courier token reaches one game, until it expires or its session ends", async () => {
  const t = createTestAuth();
  const s = await signIn(t);
  const tokens = new ScopedTokens({
    secret: SECRET,
    clock: t.clock,
    sessions: t.auth.sessions,
  });
  const issued = await tokens.issueCourier({
    userId: s.userId,
    gameId: "rom_1",
    sessionId: s.sessionId,
  });
  assertEquals(await tokens.verify(issued.token), {
    kind: "scopedToken",
    token: "courier",
    userId: s.userId,
    gameId: "rom_1",
  });

  // Not forged, not moved to another game, not cut off.
  const [prefix, body, mac] = issued.token.split(".");
  const forged = btoa(
    JSON.stringify({ k: "courier", u: s.userId, g: "rom_2", s: s.sessionId }),
  ).replaceAll("=", "");
  assertEquals(await tokens.verify(`${prefix}.${forged}.${mac}`), null);
  assertEquals(await tokens.verify(`${prefix}.${body}.${mac!.slice(1)}`), null);
  const other = new ScopedTokens({
    secret: "another-secret-0123456789abcdef",
    clock: t.clock,
    sessions: t.auth.sessions,
  });
  assertEquals(await other.verify(issued.token), null);
  assertEquals(await tokens.verify("jlct.x.y"), null);

  // An access token is not a scoped token, and the other way round.
  assertEquals(await tokens.verify(s.accessToken), null);
  assertEquals(await t.auth.sessions.authenticateAccess(issued.token), null);

  // The session ends: so does the token.
  t.auth.sessions.revokeAll(s.userId);
  assertEquals(await tokens.verify(issued.token), null);
});

Deno.test("a courier token expires", async () => {
  const t = createTestAuth();
  const s = await signIn(t);
  const tokens = new ScopedTokens({
    secret: SECRET,
    clock: t.clock,
    sessions: t.auth.sessions,
  });
  const issued = await tokens.issueCourier({
    userId: s.userId,
    gameId: "rom_1",
    sessionId: s.sessionId,
  });
  t.clock.advance(hours(23));
  assert(await tokens.verify(issued.token) !== null);
  t.clock.advance(hours(2));
  assertEquals(await tokens.verify(issued.token), null);
});

Deno.test("the realtime verifier takes user sessions and refuses the admin CLI's", async () => {
  const t = createTestAuth();
  const s = await signIn(t);
  const verifier = sessionVerifier(t.auth.sessions);
  const verified = await verifier.verify(s.accessToken);
  assertEquals(verified?.userId, s.userId);
  assertEquals(verified?.sessionId, s.sessionId);
  assertEquals(verified?.deviceId, s.deviceId);
  assertEquals(verified?.expiresAt.toString(), s.accessExpiresAt.toString());
  assertEquals(await verifier.verify("nonsense"), null);
  t.auth.sessions.revokeAll(s.userId);
  assertEquals(await verifier.verify(s.accessToken), null);

  const admin = await t.auth.sessions.createAdminSession(
    t.auth.accounts.createUser({
      displayName: "Root",
      locale: "en",
      verified: true,
    }),
  );
  assertEquals(await verifier.verify(admin.accessToken), null);
});
