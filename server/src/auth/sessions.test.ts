import {
  assert,
  assertEquals,
  assertFalse,
  assertNotEquals,
  assertRejects,
} from "@std/assert";
import {
  ACCESS_TTL,
  REFRESH_GRACE,
  REFRESH_TTL,
  SESSION_MAX_AGE,
  SessionError,
} from "./sessions.ts";
import { constantTimeEqual, parseToken } from "./tokens.ts";
import { createTestAuth, signIn } from "./testing.ts";

const days = (n: number) => Temporal.Duration.from({ hours: n * 24 });
const minutes = (n: number) => Temporal.Duration.from({ minutes: n });
/** Just past the grace for a rotated refresh token. */
const PAST_GRACE = REFRESH_GRACE.add({ seconds: 1 });

function allText(t: ReturnType<typeof createTestAuth>): string {
  const db = t.storage.main;
  const rows = [
    ...db.prepare("SELECT * FROM sessions").all(),
    ...db.prepare("SELECT * FROM session_refresh_history").all(),
    ...db.prepare("SELECT * FROM security_audit").all(),
    ...db.prepare("SELECT * FROM devices").all(),
  ];
  return JSON.stringify(rows) + t.logs.join("\n");
}

Deno.test("tokens are random, opaque and stored only as hashes", async () => {
  const t = createTestAuth();
  const a = await signIn(t);
  const b = await signIn(t);
  assertNotEquals(a.accessToken, b.accessToken);
  assertNotEquals(a.refreshToken, b.refreshToken);
  const access = parseToken("access", a.accessToken)!;
  const refresh = parseToken("refresh", a.refreshToken)!;
  assertEquals(access.sessionId, a.sessionId);
  assertNotEquals(access.secret, refresh.secret);
  // 256 bits.
  assertEquals(access.secret.length, 43);
  const stored = allText(t);
  for (const token of [a.accessToken, a.refreshToken]) {
    assertFalse(stored.includes(token));
  }
  for (const secret of [access.secret, refresh.secret]) {
    assertFalse(stored.includes(secret));
  }
  const row = t.storage.main.prepare(
    "SELECT refresh_hash, access_hash FROM sessions WHERE id = ?",
  ).get(a.sessionId) as { refresh_hash: string; access_hash: string };
  assert(/^[0-9a-f]{64}$/.test(row.refresh_hash));
  assert(/^[0-9a-f]{64}$/.test(row.access_hash));
  assertEquals(a.accessExpiresAt, t.clock.now().add(ACCESS_TTL));
  assertEquals(a.refreshExpiresAt, t.clock.now().add(REFRESH_TTL));
});

Deno.test("constantTimeEqual compares whole strings", () => {
  assert(constantTimeEqual("abc", "abc"));
  assertFalse(constantTimeEqual("abc", "abd"));
  assertFalse(constantTimeEqual("abc", "ab"));
  assertFalse(constantTimeEqual("", "a"));
});

Deno.test("an access token identifies the user, the session and the device", async () => {
  const t = createTestAuth();
  const s = await signIn(t, { device: { platform: "android" } });
  const grant = await t.auth.sessions.authenticateAccess(s.accessToken);
  assertEquals(grant, {
    sessionId: s.sessionId,
    userId: s.userId,
    deviceId: s.deviceId,
    emailVerified: true,
    scope: "user",
    strongAuthAt: t.clock.now(),
    accessExpiresAt: s.accessExpiresAt,
  });
  const unverified = await signIn(t, { verified: false });
  assertEquals(
    (await t.auth.sessions.authenticateAccess(unverified.accessToken))
      ?.emailVerified,
    false,
  );
});

Deno.test("bad access tokens are refused", async () => {
  const t = createTestAuth();
  const s = await signIn(t);
  const { sessionId, secret } = parseToken("access", s.accessToken)!;
  const other = parseToken("access", (await signIn(t)).accessToken)!;
  const bad = [
    "",
    "garbage",
    `jlat.${sessionId}`,
    `jlat.${sessionId}.${secret.slice(1)}x`,
    `jlat.${sessionId}.${other.secret}`,
    `jlat.ses_${"A".repeat(22)}.${secret}`,
    // A refresh token is not an access token.
    s.refreshToken,
    `jlat.${sessionId}.${secret}.extra`,
  ];
  for (const token of bad) {
    assertEquals(await t.auth.sessions.authenticateAccess(token), null, token);
  }
  assert(await t.auth.sessions.authenticateAccess(s.accessToken));
});

Deno.test("access tokens last 15 minutes", async () => {
  const t = createTestAuth();
  const s = await signIn(t);
  t.clock.advance(minutes(14));
  assert(await t.auth.sessions.authenticateAccess(s.accessToken));
  t.clock.advance(minutes(1));
  assertEquals(await t.auth.sessions.authenticateAccess(s.accessToken), null);
});

Deno.test("refresh rotates both tokens and the old refresh token is dead", async () => {
  const t = createTestAuth();
  const s = await signIn(t);
  t.clock.advance(minutes(20));
  const next = (await t.auth.sessions.refresh(s.refreshToken))!;
  assertEquals(next.sessionId, s.sessionId);
  assertEquals(next.deviceId, s.deviceId);
  assertNotEquals(next.refreshToken, s.refreshToken);
  assertNotEquals(next.accessToken, s.accessToken);
  assertEquals(next.accessExpiresAt, t.clock.now().add(ACCESS_TTL));
  assert(await t.auth.sessions.authenticateAccess(next.accessToken));
  // The previous access token stops working with the rotation.
  assertEquals(await t.auth.sessions.authenticateAccess(s.accessToken), null);
  const again = (await t.auth.sessions.refresh(next.refreshToken))!;
  assert(again);
});

Deno.test("using a rotated refresh token revokes the whole session", async () => {
  const t = createTestAuth();
  const revoked: string[] = [];
  t.auth.sessions.onRevoked((r) => revoked.push(`${r.sessionId}:${r.reason}`));
  const s = await signIn(t);
  const next = (await t.auth.sessions.refresh(s.refreshToken))!;
  const newest = (await t.auth.sessions.refresh(next.refreshToken))!;
  // The thief (or the client) replays a token from two rotations ago.
  assertEquals(await t.auth.sessions.refresh(s.refreshToken), null);
  assertEquals(revoked, [`${s.sessionId}:refresh_reuse`]);
  // Everything of the family is dead, including the newest tokens.
  assertEquals(await t.auth.sessions.refresh(newest.refreshToken), null);
  assertEquals(
    await t.auth.sessions.authenticateAccess(newest.accessToken),
    null,
  );
  const audit = t.storage.main.prepare(
    "SELECT kind FROM security_audit WHERE kind = 'session.refresh_reuse'",
  ).all();
  assertEquals(audit.length, 1);
  assert(t.logs.some((l) => l.includes('"event":"auth.refresh_reuse"')));
});

Deno.test("reuse of a refresh token on one device leaves other devices alone", async () => {
  const t = createTestAuth();
  const a = await signIn(t);
  const b = await t.auth.sessions.createSession(a.userId, { platform: "web" });
  const next = (await t.auth.sessions.refresh(a.refreshToken))!;
  assert(next);
  t.clock.advance(PAST_GRACE);
  assertEquals(await t.auth.sessions.refresh(a.refreshToken), null);
  assert(await t.auth.sessions.authenticateAccess(b.accessToken));
  assert(await t.auth.sessions.refresh(b.refreshToken));
});

Deno.test("a token that was never issued does not revoke anything", async () => {
  const t = createTestAuth();
  const s = await signIn(t);
  const { sessionId } = parseToken("refresh", s.refreshToken)!;
  const forged = `jlrt.${sessionId}.${"A".repeat(43)}`;
  assertEquals(await t.auth.sessions.refresh(forged), null);
  assert(await t.auth.sessions.authenticateAccess(s.accessToken));
  assert(await t.auth.sessions.refresh(s.refreshToken));
});

Deno.test("refresh expires after 60 days without use, and never passes 180 days", async () => {
  const t = createTestAuth();
  const s = await signIn(t);
  t.clock.advance(days(61));
  assertEquals(await t.auth.sessions.refresh(s.refreshToken), null);

  const u = await signIn(t);
  let token = u.refreshToken;
  const start = t.clock.now();
  for (let i = 0; i < 3; i++) {
    t.clock.advance(days(50));
    const next = (await t.auth.sessions.refresh(token))!;
    assert(next, `refresh ${i}`);
    token = next.refreshToken;
    // Sliding: 60 days from now, up to the limit.
    const slid = t.clock.now().add(REFRESH_TTL);
    const limit = start.add(SESSION_MAX_AGE);
    assertEquals(
      next.refreshExpiresAt,
      Temporal.Instant.compare(slid, limit) < 0 ? slid : limit,
    );
  }
  // The day 150 refresh was capped at day 180. One more at day 179 still works
  // and stays capped. After day 180 the session is over.
  t.clock.advance(days(29));
  const last = (await t.auth.sessions.refresh(token))!;
  assertEquals(last.refreshExpiresAt, start.add(SESSION_MAX_AGE));
  t.clock.advance(days(2));
  assertEquals(await t.auth.sessions.refresh(last.refreshToken), null);
});

Deno.test("revoking a device ends its sessions at once and forgets its push token", async () => {
  const t = createTestAuth();
  const closed: string[] = [];
  t.auth.sessions.onRevoked((r) => closed.push(r.sessionId));
  const phone = await signIn(t, { device: { platform: "ios" } });
  const web = await t.auth.sessions.createSession(phone.userId, {
    platform: "web",
  });
  assert(
    t.auth.sessions.registerPush(phone.userId, phone.deviceId, {
      provider: "apns",
      token: "token-1234567890",
      environment: "sandbox",
      bundleId: "app.jetlag",
    }),
  );
  const pushOf = (id: string) =>
    (t.storage.main.prepare("SELECT push_token FROM devices WHERE id = ?")
      .get(id) as { push_token: string | null }).push_token;
  assertEquals(pushOf(phone.deviceId), "token-1234567890");

  assert(t.auth.sessions.revokeDevice(phone.userId, phone.deviceId));
  assertEquals(closed, [phone.sessionId]);
  assertEquals(pushOf(phone.deviceId), null);
  // No clock movement: it is dead right now.
  assertEquals(
    await t.auth.sessions.authenticateAccess(phone.accessToken),
    null,
  );
  assertEquals(await t.auth.sessions.refresh(phone.refreshToken), null);
  assert(await t.auth.sessions.authenticateAccess(web.accessToken));
  // Revoking again, or someone else's device, finds nothing.
  assertFalse(t.auth.sessions.revokeDevice(phone.userId, phone.deviceId));
  const other = await signIn(t);
  assertFalse(t.auth.sessions.revokeDevice(other.userId, web.deviceId));
  assert(await t.auth.sessions.authenticateAccess(web.accessToken));
});

Deno.test("signing in again on the same install replaces its session", async () => {
  const t = createTestAuth();
  const first = await signIn(t);
  const second = await t.auth.sessions.createSession(first.userId, {
    platform: "ios",
    deviceId: first.deviceId,
  });
  assertEquals(second.deviceId, first.deviceId);
  assertNotEquals(second.sessionId, first.sessionId);
  assertEquals(
    await t.auth.sessions.authenticateAccess(first.accessToken),
    null,
  );
  assert(await t.auth.sessions.authenticateAccess(second.accessToken));
  const list = t.auth.sessions.listDevices(first.userId, { limit: 10 });
  assertEquals(list.items.length, 1);
});

Deno.test("a device id of another user is never taken over", async () => {
  const t = createTestAuth();
  const victim = await signIn(t);
  const attacker = await signIn(t, {
    device: { deviceId: victim.deviceId, platform: "ios" },
  });
  assertNotEquals(attacker.deviceId, victim.deviceId);
  assert(await t.auth.sessions.authenticateAccess(victim.accessToken));
  const bogus = await signIn(t, { device: { deviceId: "not-an-id" } });
  assert(bogus.deviceId.startsWith("dev_"));
});

Deno.test("logout ends the session of a current or rotated refresh token", async () => {
  const t = createTestAuth();
  const s = await signIn(t);
  const next = (await t.auth.sessions.refresh(s.refreshToken))!;
  await t.auth.sessions.logout("garbage");
  await t.auth.sessions.logout(`jlrt.${s.sessionId}.${"A".repeat(43)}`);
  assert(await t.auth.sessions.authenticateAccess(next.accessToken));
  await t.auth.sessions.logout(s.refreshToken);
  assertEquals(
    await t.auth.sessions.authenticateAccess(next.accessToken),
    null,
  );
  assertEquals(await t.auth.sessions.refresh(next.refreshToken), null);
});

Deno.test("revokeAll keeps only the session that is named", async () => {
  const t = createTestAuth();
  const a = await signIn(t);
  const b = await t.auth.sessions.createSession(a.userId, { platform: "web" });
  const c = await t.auth.sessions.createSession(a.userId, {
    platform: "android",
  });
  const other = await signIn(t);
  assertEquals(t.auth.sessions.revokeAll(a.userId, { except: b.sessionId }), 2);
  assertEquals(await t.auth.sessions.authenticateAccess(a.accessToken), null);
  assertEquals(await t.auth.sessions.authenticateAccess(c.accessToken), null);
  assert(await t.auth.sessions.authenticateAccess(b.accessToken));
  assert(await t.auth.sessions.authenticateAccess(other.accessToken));
});

Deno.test("deleted users and unknown users get no session", async () => {
  const t = createTestAuth();
  await assertRejects(
    () => t.auth.sessions.createSession("usr_missing", { platform: "web" }),
    SessionError,
  );
  const s = await signIn(t);
  t.storage.main.prepare("UPDATE users SET deleted_at = ? WHERE id = ?").run(
    "2026-12-23T10:00:00.000Z",
    s.userId,
  );
  assertEquals(await t.auth.sessions.authenticateAccess(s.accessToken), null);
  assertEquals(await t.auth.sessions.refresh(s.refreshToken), null);
  await assertRejects(
    () => t.auth.sessions.createSession(s.userId, { platform: "web" }),
    SessionError,
  );
});

Deno.test("the device list shows active devices, in pages", async () => {
  const t = createTestAuth();
  const first = await signIn(t, { device: { nativeBuild: "2026.12.3" } });
  for (const platform of ["web", "android", "ios"] as const) {
    await t.auth.sessions.createSession(first.userId, { platform });
  }
  const gone = await t.auth.sessions.createSession(first.userId, {
    platform: "web",
  });
  t.auth.sessions.revokeDevice(first.userId, gone.deviceId);
  await signIn(t);

  const all = t.auth.sessions.listDevices(first.userId, { limit: 50 });
  assertEquals(all.items.length, 4);
  assertEquals(all.nextCursor, null);
  assertEquals(
    all.items.map((d) => d.deviceId),
    all.items.map((d) => d.deviceId).toSorted(),
  );
  const mine = all.items.find((d) => d.deviceId === first.deviceId)!;
  assertEquals(mine.nativeBuild, "2026.12.3");
  assertEquals(mine.signedInAt, t.clock.now());
  assertEquals(mine.pushRegistered, false);

  const ids: string[] = [];
  let cursor: string | undefined;
  for (;;) {
    const page = t.auth.sessions.listDevices(first.userId, {
      cursor,
      limit: 3,
    });
    ids.push(...page.items.map((d) => d.deviceId));
    if (page.nextCursor === null) break;
    cursor = page.nextCursor;
  }
  assertEquals(ids, all.items.map((d) => d.deviceId));
});

Deno.test("refresh history stays short", async () => {
  const t = createTestAuth();
  const s = await signIn(t);
  let token = s.refreshToken;
  for (let i = 0; i < 5; i++) {
    t.clock.advance(days(10));
    token = (await t.auth.sessions.refresh(token))!.refreshToken;
  }
  const count = (t.storage.main.prepare(
    "SELECT count(*) AS n FROM session_refresh_history WHERE session_id = ?",
  ).get(s.sessionId) as { n: number }).n;
  // Rotations at days 10 to 50. At day 50 the one from day 10 is over 30 days old.
  assertEquals(count, 4);
  // A token that was forgotten is just unknown: it revokes nothing.
  assertEquals(await t.auth.sessions.refresh(s.refreshToken), null);
  assert(await t.auth.sessions.refresh(token));
});

Deno.test("logs and audit rows never carry tokens", async () => {
  const t = createTestAuth();
  const s = await signIn(t);
  const next = (await t.auth.sessions.refresh(s.refreshToken))!;
  t.clock.advance(PAST_GRACE);
  await t.auth.sessions.refresh(s.refreshToken);
  t.auth.sessions.revokeAll(s.userId);
  assert(t.logs.length >= 3);
  const text = allText(t);
  for (
    const token of [
      s.accessToken,
      s.refreshToken,
      next.accessToken,
      next.refreshToken,
    ]
  ) {
    assertFalse(text.includes(token));
    assertFalse(text.includes(parseToken("access", token)?.secret ?? "~"));
    assertFalse(text.includes(parseToken("refresh", token)?.secret ?? "~"));
  }
  // Every field was on the allow-list.
  assertFalse(t.logs.some((l) => l.includes("droppedFields")));
  for (
    const row of t.storage.main.prepare(
      "SELECT details_json FROM security_audit",
    ).all()
  ) {
    const keys = Object.keys(JSON.parse(String(row["details_json"])));
    for (const key of keys) {
      assert(["sessionId", "deviceId", "platform", "reason"].includes(key));
    }
  }
});

const KEY_A = "01924f4e-0000-7000-8000-00000000000a";
const KEY_B = "01924f4e-0000-7000-8000-00000000000b";

Deno.test("the sealed answer of a refresh cannot be read from the database", async () => {
  const t = createTestAuth();
  const s = await signIn(t);
  const next = (await t.auth.sessions.refresh(s.refreshToken, {}, KEY_A))!;
  const row = t.storage.main.prepare(
    "SELECT * FROM session_refresh_history WHERE session_id = ?",
  ).get(s.sessionId) as Record<string, string>;
  const dump = JSON.stringify(row);
  for (const text of [next.accessToken, next.refreshToken, KEY_A]) {
    assertFalse(dump.includes(text));
    assertFalse(dump.includes(parseToken("refresh", text)?.secret ?? "~"));
    assertFalse(dump.includes(parseToken("access", text)?.secret ?? "~"));
  }
  assert(row["replay_sealed"]);
  // The same key and the old token open it. Another key does not.
  const again = (await t.auth.sessions.refresh(s.refreshToken, {}, KEY_A))!;
  assertEquals(again.accessToken, next.accessToken);
  assertEquals(again.refreshToken, next.refreshToken);
  assertEquals(again.refreshExpiresAt, next.refreshExpiresAt);
  // After the grace, another key is a reuse.
  t.clock.advance(PAST_GRACE);
  assertEquals(await t.auth.sessions.refresh(s.refreshToken, {}, KEY_B), null);
});

Deno.test("sealed answers are cleared once the window has passed", async () => {
  const t = createTestAuth();
  const a = await signIn(t);
  await t.auth.sessions.refresh(a.refreshToken, {}, KEY_A);
  t.clock.advance(Temporal.Duration.from({ minutes: 3 }));
  // Another session's rotation sweeps the old answers.
  const b = await signIn(t);
  await t.auth.sessions.refresh(b.refreshToken, {}, KEY_B);
  const left = t.storage.main.prepare(
    "SELECT session_id FROM session_refresh_history WHERE replay_sealed IS NOT NULL",
  ).all();
  assertEquals(left.length, 1);
  assertEquals(left[0]!["session_id"], b.sessionId);
});

Deno.test("a retry after the client moved on is refused without revoking", async () => {
  const t = createTestAuth();
  const s = await signIn(t);
  const next = (await t.auth.sessions.refresh(s.refreshToken, {}, KEY_A))!;
  const newest = (await t.auth.sessions.refresh(next.refreshToken, {}, KEY_B))!;
  assertEquals(await t.auth.sessions.refresh(s.refreshToken, {}, KEY_A), null);
  assert(await t.auth.sessions.authenticateAccess(newest.accessToken));
});

Deno.test("without a key there is no replay", async () => {
  const t = createTestAuth();
  const s = await signIn(t);
  const next = (await t.auth.sessions.refresh(s.refreshToken))!;
  t.clock.advance(PAST_GRACE);
  assertEquals(await t.auth.sessions.refresh(s.refreshToken), null);
  assertEquals(
    await t.auth.sessions.authenticateAccess(next.accessToken),
    null,
  );
});

Deno.test("a rotated token presented again in the grace gets the same successor once", async () => {
  const t = createTestAuth();
  const s = await signIn(t);
  // The first refresh was cancelled: its answer never reached the client, and
  // the retry carries another key, or none.
  const next = (await t.auth.sessions.refresh(s.refreshToken, {}, KEY_A))!;
  t.clock.advance(Temporal.Duration.from({ seconds: 5 }));
  const again = (await t.auth.sessions.refresh(s.refreshToken, {}, KEY_B))!;
  assertEquals(again, next);
  assert(await t.auth.sessions.authenticateAccess(again.accessToken));
  // The grace is used up. The next repeat is reuse and ends the session.
  assertEquals(await t.auth.sessions.refresh(s.refreshToken), null);
  assertEquals(
    await t.auth.sessions.authenticateAccess(again.accessToken),
    null,
  );
  assertEquals(await t.auth.sessions.refresh(again.refreshToken), null);
  assertEquals(
    t.storage.main.prepare(
      "SELECT count(*) AS n FROM security_audit WHERE kind = 'session.refresh_reuse'",
    ).get(),
    { n: 1 },
  );
});

Deno.test("the grace works without keys, and the successor rotates on", async () => {
  const t = createTestAuth();
  const s = await signIn(t);
  const next = (await t.auth.sessions.refresh(s.refreshToken))!;
  const again = (await t.auth.sessions.refresh(s.refreshToken))!;
  assertEquals(again, next);
  const later = (await t.auth.sessions.refresh(again.refreshToken))!;
  assert(later);
  assertNotEquals(later.refreshToken, next.refreshToken);
  // The token one rotation further back keeps no grace of its own after use.
  assertEquals(await t.auth.sessions.refresh(s.refreshToken), null);
});

Deno.test("a rotated token presented after the grace is reuse", async () => {
  const t = createTestAuth();
  const s = await signIn(t);
  const next = (await t.auth.sessions.refresh(s.refreshToken, {}, KEY_A))!;
  t.clock.advance(PAST_GRACE);
  assertEquals(await t.auth.sessions.refresh(s.refreshToken, {}, KEY_B), null);
  assertEquals(
    await t.auth.sessions.authenticateAccess(next.accessToken),
    null,
  );
  assertEquals(await t.auth.sessions.refresh(next.refreshToken), null);
});

Deno.test("the grace is over at its limit", async () => {
  const t = createTestAuth();
  const s = await signIn(t);
  await t.auth.sessions.refresh(s.refreshToken);
  t.clock.advance(REFRESH_GRACE);
  assertEquals(await t.auth.sessions.refresh(s.refreshToken), null);
});

Deno.test("the grace does not apply once the client moved on to newer tokens", async () => {
  const t = createTestAuth();
  const s = await signIn(t);
  const next = (await t.auth.sessions.refresh(s.refreshToken))!;
  const newest = (await t.auth.sessions.refresh(next.refreshToken))!;
  // Still inside the grace of the first token, but its successor was used.
  assertEquals(await t.auth.sessions.refresh(s.refreshToken), null);
  assertEquals(
    await t.auth.sessions.authenticateAccess(newest.accessToken),
    null,
  );
});

Deno.test("the grace answer is sealed and cleared after the grace", async () => {
  const t = createTestAuth();
  const a = await signIn(t);
  const next = (await t.auth.sessions.refresh(a.refreshToken))!;
  const row = t.storage.main.prepare(
    "SELECT * FROM session_refresh_history WHERE session_id = ?",
  ).get(a.sessionId) as Record<string, string>;
  assert(row["grace_sealed"]);
  const dump = JSON.stringify(row);
  for (const text of [next.accessToken, next.refreshToken]) {
    assertFalse(dump.includes(text));
    assertFalse(dump.includes(parseToken("refresh", text)?.secret ?? "~"));
    assertFalse(dump.includes(parseToken("access", text)?.secret ?? "~"));
  }
  t.clock.advance(PAST_GRACE);
  // Another session's rotation sweeps the expired answers.
  const b = await signIn(t);
  await t.auth.sessions.refresh(b.refreshToken);
  const left = t.storage.main.prepare(
    "SELECT session_id FROM session_refresh_history WHERE grace_sealed IS NOT NULL",
  ).all();
  assertEquals(left.length, 1);
  assertEquals(left[0]!["session_id"], b.sessionId);
});
