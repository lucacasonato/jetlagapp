// Account deletion and export, end to end: the real routes, sessions, jobs,
// S3 (the in-process fake) and mailer. A canary scan of every table backs up
// the data inventory: after deletion no personal value may be left anywhere.
import { assert, assertEquals, assertNotEquals } from "@std/assert";
import type { DatabaseSync } from "node:sqlite";
import type { Problem } from "@jetlag/api";
import { MemoryMailer } from "../drivers/mailer.ts";
import { type ObjectStorage, S3ObjectStorage } from "../drivers/s3.ts";
import { FakeS3Server } from "../drivers/s3-testing.ts";
import { JobRunner } from "../jobs/runner.ts";
import { createApp } from "../server.ts";
import { AccountData } from "./account-data.ts";
import { createTestAuth, signIn, type TestAuth } from "./testing.ts";
import { readZip } from "./zip-testing.ts";

// Values that identify the person. None may survive deletion.
const NAME = "Canary-Name-7f3a";
const EMAIL = "canary-7f3a@example.test";
const PUSH_TOKEN = "canary-push-token-7f3a-0123456789";
const IP = "198.51.100.0/24";
const AGENT = "Canary-Agent-7f3a";
const PASSKEY_NAME = "Canary-Passkey-7f3a";
const SUBJECT = "canary-subject-7f3a";
const SHA = "c".repeat(60) + "7f3a";
const LAT = 12.3456789;
const LNG = 98.7654321;
const CANARIES = [
  NAME,
  EMAIL,
  PUSH_TOKEN,
  IP,
  AGENT,
  PASSKEY_NAME,
  SUBJECT,
  SHA,
  String(LAT),
  String(LNG),
];
// Chat is kept after deletion (coordinator decision), so it is not a canary.
const CHAT = "chat line 7f3a";

let counter = 0;
const idempotencyKey = () =>
  `01924f4e-0000-7000-8000-${String(++counter).padStart(12, "0")}`;

interface Fixture {
  t: TestAuth;
  s3: FakeS3Server;
  storage: ObjectStorage;
  mailer: MemoryMailer;
  jobs: JobRunner;
  data: AccountData;
  tempDir: string;
  call(
    method: string,
    path: string,
    token?: string,
    key?: string,
  ): Promise<Response>;
  close(): Promise<void>;
}

async function fixture(
  options: {
    withStorage?: boolean;
    partSize?: number;
    viewerStreams?: (userId: string, gameId: string) => readonly string[];
    leaveLobbies?: (userId: string) => number;
  } = {},
): Promise<Fixture> {
  const t = createTestAuth();
  const s3 = FakeS3Server.start(t.clock);
  const storage = new S3ObjectStorage(s3.config, t.clock);
  const mailer = new MemoryMailer(() => t.clock.now());
  const tempDir = await Deno.makeTempDir();
  const data = new AccountData({
    main: t.storage.main,
    ephemeral: t.storage.ephemeral,
    clock: t.clock,
    sessions: t.auth.sessions,
    mailer,
    storage: options.withStorage === false ? undefined : storage,
    logger: t.logger,
    tempDir,
    ...(options.partSize === undefined ? {} : { partSize: options.partSize }),
    ...(options.leaveLobbies === undefined
      ? {}
      : { leaveLobbies: options.leaveLobbies }),
    ...(options.viewerStreams === undefined
      ? {}
      : { viewerStreams: options.viewerStreams }),
  });
  const jobs = new JobRunner({ db: t.storage.main, clock: t.clock });
  data.register(jobs);
  const app = createApp({
    logger: t.logger,
    auth: t.auth,
    api: { clock: t.clock, accountData: data },
  });
  return {
    t,
    s3,
    storage,
    mailer,
    jobs,
    data,
    tempDir,
    async call(method, path, token, key) {
      const headers = new Headers();
      if (token !== undefined) headers.set("authorization", `Bearer ${token}`);
      if (method !== "GET") {
        headers.set("idempotency-key", key ?? idempotencyKey());
      }
      return await app.handler(
        new Request(`http://localhost${path}`, { method, headers }),
      );
    },
    async close() {
      await s3.close();
      storage.close();
      t.storage.close();
      await Deno.remove(tempDir, { recursive: true });
    },
  };
}

const GAME = "gam_1";
const OTHER_OWNER = "usr_game_owner";

interface Person {
  userId: string;
  accessToken: string;
  deviceId: string;
  avatarKey: string;
  photoKey: string;
  photoDerivedKey: string;
  photoBytes: Uint8Array;
}

/** A person with data in every table that has a user, device or contact id. */
async function seedPerson(f: Fixture): Promise<Person> {
  const { main, ephemeral } = f.t.storage;
  const userId = f.t.auth.accounts.createUser({
    displayName: NAME,
    locale: "en",
    verified: true,
  });
  const session = await f.t.auth.sessions.createSession(
    userId,
    { platform: "ios", nativeBuild: "1.0", locale: "en" },
    { ipPrefix: IP, userAgentSummary: AGENT },
    "email",
  );
  f.t.auth.sessions.registerPush(userId, session.deviceId, {
    provider: "apns",
    token: PUSH_TOKEN,
    environment: "sandbox",
    bundleId: "test.app",
  });
  main.prepare(
    `INSERT INTO user_contacts (id, user_id, kind, value_normalized, verified_at, is_primary)
     VALUES ('con_c1', ?, 'email', ?, '2026-12-23T10:00:00.000Z', 1)`,
  ).run(userId, EMAIL);
  main.prepare(
    `INSERT INTO passkeys (id, user_id, public_key, name, created_at)
     VALUES ('pk_1', ?, ?, ?, '2026-12-23T10:00:00.000Z')`,
  ).run(userId, new TextEncoder().encode("public-key-bytes"), PASSKEY_NAME);
  main.prepare(
    `INSERT INTO oauth_identities (id, user_id, provider, subject, email_at_link)
     VALUES ('oi_1', ?, 'google', ?, ?)`,
  ).run(userId, SUBJECT, EMAIL);
  main.prepare(
    `INSERT INTO verification_challenges (id, purpose, channel, contact_normalized,
       code_hash, requester_device_id, expires_at)
     VALUES ('vc_1', 'signin', 'email', ?, 'hash', ?, '2026-12-23T11:00:00.000Z')`,
  ).run(EMAIL, session.deviceId);

  // Unlock data.
  main.exec(`
    INSERT OR IGNORE INTO products (id) VALUES ('base');
    INSERT INTO editions (id, product_id, language) VALUES ('ed_1', 'base', 'en');
    INSERT INTO unlock_imports (id, edition_id, imported_by, at)
      VALUES ('imp_1', 'ed_1', 'admin', '2026-12-01T00:00:00.000Z');
    INSERT INTO unlock_bank (id, edition_id, component, page, line, word_index,
      answer_hmac, normalization_profile, profile_version, pepper_kid,
      source_row_hash, import_id)
      VALUES ('ub_1', 'ed_1', 'book', 1, 1, 1, 'h', 'p', 1, 'k', 'r', 'imp_1');
  `);
  main.prepare(
    `INSERT INTO unlock_issued (id, user_id, bank_id, issued_at, expires_at)
     VALUES ('ui_1', ?, 'ub_1', '2026-12-23T10:00:00.000Z', '2026-12-23T11:00:00.000Z')`,
  ).run(userId);
  main.prepare(
    `INSERT INTO unlock_attempts (id, user_id, issued_id, at, ok, ip_prefix)
     VALUES ('ua_1', ?, 'ui_1', '2026-12-23T10:01:00.000Z', 1, ?)`,
  ).run(userId, IP);
  main.prepare(
    `INSERT INTO entitlements (user_id, product_id, source, granted_at)
     VALUES (?, 'base', 'challenge', '2026-12-23T10:02:00.000Z')`,
  ).run(userId);

  // A game another person owns, with the user playing in it.
  main.prepare(
    `INSERT INTO users (id, display_name, locale, default_units, created_at)
     VALUES (?, 'Owner', 'en', 'metric', '2026-12-22T10:00:00.000Z')`,
  ).run(OTHER_OWNER);
  main.exec(`
    INSERT INTO player_maps (id, owner_user_id, title, visibility, created_at)
      VALUES ('map_o', '${OTHER_OWNER}', 'Owner map', 'private', '2026-12-22T10:00:00.000Z');
    INSERT INTO player_map_versions (id, map_id, version, definition_json, status)
      VALUES ('mpv_o', 'map_o', 1, '{}', 'ready');
    INSERT INTO rooms (id, owner_user_id, map_version_id, time_zone, settings_json, status, created_at)
      VALUES ('${GAME}', '${OTHER_OWNER}', 'mpv_o', 'Europe/Zurich', '{}', 'started', '2026-12-22T10:00:00.000Z');
    INSERT INTO games (id, rules_version, geo_engine_version, content_version, seed_commitment, started_at)
      VALUES ('${GAME}', '1', '1', '1', 'c', '2026-12-23T09:00:00.000Z');
  `);
  main.prepare(
    `INSERT INTO room_members (room_id, user_id, role, joined_at)
     VALUES (?, ?, 'player', '2026-12-23T09:00:00.000Z')`,
  ).run(GAME, userId);
  main.prepare(
    `INSERT INTO player_maps (id, owner_user_id, title, visibility, created_at)
     VALUES ('map_u', ?, 'Zurich', 'private', '2026-12-23T09:00:00.000Z')`,
  ).run(userId);
  main.prepare(
    `INSERT INTO player_map_versions (id, map_id, version, definition_json, status)
     VALUES ('mpv_u', 'map_u', 1, '{"stations":[]}', 'ready')`,
  ).run();
  for (
    const [seq, actor] of [[1, userId], [2, OTHER_OWNER], [3, userId]] as const
  ) {
    main.prepare(
      `INSERT INTO game_events (game_id, seq, type, schema_version, at, received_at,
         actor_user_id, payload_json)
       VALUES (?, ?, 'feed.message', 1, '2026-12-23T09:30:00.000Z',
         '2026-12-23T09:30:00.000Z', ?, ?)`,
    ).run(GAME, seq, actor, JSON.stringify({ text: `${CHAT} ${seq}` }));
  }
  main.prepare(
    `INSERT INTO game_stream_events (game_id, viewer_class, seq, source_seq, type, payload_json)
     VALUES (?, 'spectator', 1, 1, 'feed.message', ?)`,
  ).run(GAME, JSON.stringify({ text: `${CHAT} 1` }));
  main.prepare(
    `INSERT INTO intent_results (game_id, user_id, request_id, result_json, received_at)
     VALUES (?, ?, 'req_1', '{}', '2026-12-23T09:30:00.000Z')`,
  ).run(GAME, userId);
  main.prepare(
    `INSERT INTO security_audit (id, at, user_id, kind, ip_prefix)
     VALUES ('aud_x', '2026-12-23T10:00:00.000Z', ?, 'signin', ?)`,
  ).run(userId, IP);
  main.prepare(
    `INSERT INTO admin_users (id, user_id, created_at)
     VALUES ('adm_1', ?, '2026-12-23T10:00:00.000Z')`,
  ).run(userId);
  main.exec(
    `INSERT INTO admin_audit (id, at, admin_user_id, kind)
     VALUES ('aa_1', '2026-12-23T10:00:00.000Z', 'adm_1', 'import')`,
  );

  // Media: the avatar (original only) and a photo with a derivative.
  const avatarKey = "quarantine/med_avatar/original";
  const photoKey = "quarantine/med_photo/original";
  const photoDerivedKey = "media/med_photo/main";
  const photoBytes = new TextEncoder().encode("photo-bytes-of-the-user");
  f.s3.put(avatarKey, new TextEncoder().encode("avatar-bytes"));
  f.s3.put("quarantine/med_avatar/thumb", new TextEncoder().encode("t"));
  f.s3.put(photoKey, new TextEncoder().encode("raw-photo"));
  f.s3.put(photoDerivedKey, photoBytes);
  const media = main.prepare(
    `INSERT INTO media_objects (id, owner_user_id, game_id, purpose, status,
       declared_sha256, mime, bytes, bucket_key, derived_keys_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'image/jpeg', 10, ?, ?, '2026-12-23T09:40:00.000Z')`,
  );
  media.run(
    "med_avatar",
    userId,
    null,
    "avatar",
    "ready",
    SHA,
    avatarKey,
    null,
  );
  media.run(
    "med_photo",
    userId,
    GAME,
    "evidence",
    "ready",
    SHA,
    photoKey,
    JSON.stringify({ main: photoDerivedKey }),
  );
  main.prepare("UPDATE users SET avatar_media_id = 'med_avatar' WHERE id = ?")
    .run(userId);

  // Ephemeral: location and outboxes.
  ephemeral.prepare(
    `INSERT INTO location_samples (game_id, user_id, captured_at, received_at, lat, lng, source)
     VALUES (?, ?, '2026-12-23T09:50:00.000Z', '2026-12-23T09:50:01.000Z', ?, ?, 'fg')`,
  ).run(GAME, userId, LAT, LNG);
  ephemeral.prepare(
    `INSERT INTO location_latest (game_id, user_id, captured_at, received_at, lat, lng, source)
     VALUES (?, ?, '2026-12-23T09:50:00.000Z', '2026-12-23T09:50:01.000Z', ?, ?, 'fg')`,
  ).run(GAME, userId, LAT, LNG);
  ephemeral.prepare(
    `INSERT INTO push_outbox (id, device_id, message_key, locale, status, args_json)
     VALUES ('po_1', ?, 'push.generic', 'en', 'pending', ?)`,
  ).run(session.deviceId, JSON.stringify({ name: NAME }));
  ephemeral.prepare(
    `INSERT INTO email_outbox (id, to_contact_id, template_key, locale, status, args_json)
     VALUES ('eo_1', 'con_c1', 'x', 'en', 'pending', ?)`,
  ).run(JSON.stringify({ email: EMAIL }));

  return {
    userId,
    accessToken: session.accessToken,
    deviceId: session.deviceId,
    avatarKey,
    photoKey,
    photoDerivedKey,
    photoBytes,
  };
}

/** A new access token, for after the clock moved past the old one. */
async function signInAgain(f: Fixture, person: Person): Promise<string> {
  const session = await f.t.auth.sessions.createSession(
    person.userId,
    { platform: "ios", deviceId: person.deviceId },
    {},
    "email",
  );
  return session.accessToken;
}

/** Every table of both databases that holds one of the strings. */
function scan(
  db: DatabaseSync,
  database: string,
  needles: readonly string[],
  skip: readonly string[] = [],
): string[] {
  const hits: string[] = [];
  const tables = db.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
  ).all() as { name: string }[];
  for (const { name } of tables) {
    if (skip.includes(name)) continue;
    for (const row of db.prepare(`SELECT * FROM ${name}`).all()) {
      for (const [column, value] of Object.entries(row)) {
        const text = value instanceof Uint8Array
          ? new TextDecoder().decode(value)
          : String(value);
        for (const needle of needles) {
          if (text.includes(needle)) {
            hits.push(`${database}.${name}.${column} has ${needle}`);
          }
        }
      }
    }
  }
  return hits;
}

const count = (db: DatabaseSync, sql: string, ...params: string[]) =>
  (db.prepare(sql).get(...params) as { n: number }).n;

Deno.test("deletion: the user leaves their lobbies", async () => {
  const left: string[] = [];
  const f = await fixture({
    leaveLobbies: (userId) => {
      left.push(userId);
      return 1;
    },
  });
  try {
    const person = await seedPerson(f);
    const response = await f.call("DELETE", "/v1/me", person.accessToken);
    assertEquals(response.status, 200);
    assertEquals(left, [person.userId]);
  } finally {
    await f.close();
  }
});

Deno.test("deletion: personal data is gone from every table and the bucket", async () => {
  const f = await fixture();
  try {
    const { main, ephemeral } = f.t.storage;
    const person = await seedPerson(f);
    const bystander = await signIn(f.t, { displayName: "Bystander" });
    // The scan is only worth something if the canaries are in the database.
    assert(scan(main, "main", CANARIES).length > 10);

    const response = await f.call("DELETE", "/v1/me", person.accessToken);
    assertEquals(response.status, 200);
    const body = await response.json();
    assertEquals(body.deletedAt, "2026-12-23T10:00:00.000Z");

    // The person is out at once.
    assertEquals(
      (await f.call("GET", "/v1/me", person.accessToken)).status,
      401,
    );
    // Nobody else is touched.
    assertEquals(
      (await f.call("GET", "/v1/me", bystander.accessToken)).status,
      200,
    );

    // Before the job runs: `main.db` is clean already, except the job itself.
    assertEquals(scan(main, "main", CANARIES, ["jobs"]), []);
    // The files and the location data wait for the job.
    assert(f.s3.objects.has(person.photoKey));
    assert(count(ephemeral, "SELECT count(*) AS n FROM location_samples") > 0);

    assertEquals(await f.jobs.runDue(), 1);

    assertEquals(scan(main, "main", CANARIES), []);
    assertEquals(scan(ephemeral, "ephemeral", CANARIES), []);
    assertEquals([...f.s3.objects.keys()], []);

    // The tombstone, and what other players rely on.
    assertEquals(
      main.prepare("SELECT display_name, deleted_at FROM users WHERE id = ?")
        .get(person.userId),
      { display_name: "", deleted_at: "2026-12-23T10:00:00.000Z" },
    );
    assertEquals(
      count(
        main,
        "SELECT count(*) AS n FROM game_events WHERE actor_user_id = ?",
        person.userId,
      ),
      2,
    );
    assertEquals(
      count(main, "SELECT count(*) AS n FROM game_stream_events"),
      1,
    );
    assertEquals(
      count(main, "SELECT count(*) AS n FROM player_maps WHERE id = 'map_u'"),
      1,
    );
    assertEquals(
      main.prepare(
        "SELECT status, bucket_key, declared_sha256 FROM media_objects WHERE id = 'med_photo'",
      ).get(),
      { status: "deleted", bucket_key: null, declared_sha256: null },
    );
    assertEquals(
      main.prepare("SELECT disabled_at FROM admin_users WHERE id = 'adm_1'")
        .get(),
      { disabled_at: "2026-12-23T10:00:00.000Z" },
    );
    assertEquals(
      count(main, "SELECT count(*) AS n FROM admin_audit"),
      1,
    );
    assertEquals(
      main.prepare(
        "SELECT kind, ip_prefix FROM security_audit WHERE id = 'aud_x'",
      ).get(),
      { kind: "signin", ip_prefix: null },
    );
    assertEquals(
      count(
        main,
        "SELECT count(*) AS n FROM security_audit WHERE kind = 'account.deleted' AND user_id = ?",
        person.userId,
      ),
      1,
    );
    // The job row, with the email address in it, is gone too.
    assertEquals(count(main, "SELECT count(*) AS n FROM jobs"), 0);
    // The bystander keeps everything.
    assertEquals(
      count(
        main,
        "SELECT count(*) AS n FROM sessions WHERE user_id = ?",
        bystander.userId,
      ),
      1,
    );

    // The confirmation email.
    assertEquals(f.mailer.sent.length, 1);
    assertEquals(f.mailer.sent[0]!.to, EMAIL);
    assertEquals(f.mailer.sent[0]!.subject, "Your account is deleted");
    assert(f.mailer.sent[0]!.text.includes("Deleted player"));

    // The account is gone, so a second request is refused.
    const again = await f.call("DELETE", "/v1/me", person.accessToken);
    assertEquals(again.status, 401);
  } finally {
    await f.close();
  }
});

Deno.test("deletion: a failing bucket delays the files, not the account", async () => {
  const f = await fixture();
  try {
    const person = await seedPerson(f);
    const real = f.storage.delete.bind(f.storage);
    let failing = true;
    f.storage.delete = (key: string) =>
      failing ? Promise.reject(new Error("bucket down")) : real(key);
    // The deletion job was built with `f.storage`, so the patch applies.

    assertEquals(
      (await f.call("DELETE", "/v1/me", person.accessToken)).status,
      200,
    );
    await f.jobs.runDue();
    assert(f.s3.objects.has(person.photoKey));
    assertEquals(f.mailer.sent.length, 0);
    const failed = f.t.storage.main.prepare(
      "SELECT attempts, last_error FROM jobs",
    ).get() as { attempts: number; last_error: string };
    assertEquals(failed, { attempts: 1, last_error: "Error" });
    // Still gone from the database, whatever the bucket does.
    assertEquals(scan(f.t.storage.main, "main", CANARIES, ["jobs"]), []);

    failing = false;
    f.t.clock.advance(Temporal.Duration.from({ minutes: 1 }));
    await f.jobs.runDue();
    assertEquals([...f.s3.objects.keys()], []);
    assertEquals(f.mailer.sent.length, 1);
    assertEquals(
      scan(f.t.storage.ephemeral, "ephemeral", CANARIES),
      [],
    );
  } finally {
    await f.close();
  }
});

Deno.test("deletion: a failing email is retried, then given up on", async () => {
  const f = await fixture();
  try {
    const person = await seedPerson(f);
    let sends = 0;
    f.mailer.send = () => {
      sends++;
      return Promise.reject(new Error("smtp down"));
    };
    await f.call("DELETE", "/v1/me", person.accessToken);
    // The data goes on the first run. The email is tried again and again.
    for (let i = 0; i < 8; i++) {
      await f.jobs.runDue();
      f.t.clock.advance(Temporal.Duration.from({ hours: 2 }));
    }
    assertEquals(sends, 8);
    assertEquals(
      count(f.t.storage.main, "SELECT count(*) AS n FROM jobs"),
      0,
    );
    assertEquals(scan(f.t.storage.main, "main", CANARIES), []);
  } finally {
    await f.close();
  }
});

Deno.test("deletion: an export archive goes with the account", async () => {
  const f = await fixture();
  try {
    const person = await seedPerson(f);
    await f.call("POST", "/v1/me/export", person.accessToken);
    await f.jobs.runDue();
    assert([...f.s3.objects.keys()].some((k) => k.startsWith("exports/")));

    await f.call("DELETE", "/v1/me", person.accessToken);
    await f.jobs.runDue();
    assertEquals([...f.s3.objects.keys()], []);
    assertEquals(
      count(f.t.storage.main, "SELECT count(*) AS n FROM data_exports"),
      0,
    );
    assertEquals(
      count(f.t.storage.main, "SELECT count(*) AS n FROM jobs"),
      // The expiry job of the archive finds no row and does nothing. It stays
      // queued with only an export id in it.
      1,
    );
  } finally {
    await f.close();
  }
});

Deno.test("deletion: needs a passkey or email sign-in from the last 5 minutes", async () => {
  const f = await fixture();
  try {
    // Signed in with Apple or Google: no strong authentication yet.
    const s = await signIn(f.t, { strongAuth: null });
    const key = idempotencyKey();
    const refused = await f.call("DELETE", "/v1/me", s.accessToken, key);
    assertEquals(refused.status, 403);
    const problem = await refused.json() as Problem;
    assertEquals(problem.code, "auth.step_up_required");
    assertEquals(problem.params, { maxAge: "PT5M", methods: "passkey,email" });
    assertEquals(
      count(
        f.t.storage.main,
        "SELECT count(*) AS n FROM users WHERE deleted_at IS NOT NULL",
      ),
      0,
    );

    // The user proves it again. The same request, with the same key, works.
    assertNotEquals(
      f.t.auth.sessions.recordStrongAuth(s.sessionId, s.userId, "email"),
      null,
    );
    const done = await f.call("DELETE", "/v1/me", s.accessToken, key);
    assertEquals(done.status, 200, await done.clone().text());
  } finally {
    await f.close();
  }
});

Deno.test("deletion: a sign-in older than 5 minutes is not fresh", async () => {
  const f = await fixture();
  try {
    const s = await signIn(f.t);
    f.t.clock.advance(Temporal.Duration.from({ minutes: 5 }));
    const refused = await f.call("DELETE", "/v1/me", s.accessToken);
    assertEquals(
      (await refused.json() as Problem).code,
      "auth.step_up_required",
    );
  } finally {
    await f.close();
  }
});

Deno.test("deletion: an account that does not exist or is deleted answers null", async () => {
  const f = await fixture();
  try {
    assertEquals(await f.data.deleteAccount("usr_nobody"), null);
    const s = await signIn(f.t);
    assertNotEquals(await f.data.deleteAccount(s.userId), null);
    assertEquals(await f.data.deleteAccount(s.userId), null);
  } finally {
    await f.close();
  }
});

Deno.test("deletion: the routes answer 503 without the service", async () => {
  const t = createTestAuth();
  const app = createApp({
    logger: t.logger,
    auth: t.auth,
    api: { clock: t.clock },
  });
  const s = await signIn(t);
  const response = await app.handler(
    new Request("http://localhost/v1/me", {
      method: "DELETE",
      headers: {
        authorization: `Bearer ${s.accessToken}`,
        "idempotency-key": idempotencyKey(),
      },
    }),
  );
  assertEquals(response.status, 503);
  assertEquals((await response.json() as Problem).code, "server.unavailable");
  t.storage.close();
});

/** The wire form of `DataExport`. */
interface ExportJson {
  status: string;
  requestedAt: string | null;
  expiresAt: string | null;
  download: { url: string; expiresAt: string } | null;
}

function exportBody(response: Response): Promise<ExportJson> {
  return response.json();
}

Deno.test("export: the archive is complete and downloadable for a week", async () => {
  const f = await fixture();
  try {
    const person = await seedPerson(f);

    const none = await exportBody(
      await f.call("GET", "/v1/me/export", person.accessToken),
    );
    assertEquals(none.status, "none");

    const started = await f.call("POST", "/v1/me/export", person.accessToken);
    assertEquals(started.status, 200);
    assertEquals((await exportBody(started)).status, "pending");
    // Asking again does not start a second export.
    await f.call("POST", "/v1/me/export", person.accessToken);
    assertEquals(
      count(f.t.storage.main, "SELECT count(*) AS n FROM data_exports"),
      1,
    );
    assertEquals(
      (await exportBody(
        await f.call("GET", "/v1/me/export", person.accessToken),
      )).download,
      null,
    );

    assertEquals(await f.jobs.runDue(), 1);
    const ready = await exportBody(
      await f.call("GET", "/v1/me/export", person.accessToken),
    );
    assertEquals(ready.status, "ready");
    assertEquals(ready.expiresAt, "2026-12-30T10:00:00.000Z");
    // A link that works for 15 minutes.
    assertEquals(ready.download!.expiresAt, "2026-12-23T10:15:00.000Z");

    const download = await fetch(ready.download!.url);
    assertEquals(download.status, 200);
    const files = readZip(new Uint8Array(await download.arrayBuffer()));
    const doc = (name: string) =>
      JSON.parse(new TextDecoder().decode(files.get(name)));

    assertEquals(
      [...files.keys()].toSorted(),
      [
        `games/${GAME}.json`,
        "locations.json",
        "maps.json",
        "media/index.json",
        "media/med_avatar.jpg",
        "media/med_photo.jpg",
        "profile.json",
        "rooms.json",
      ],
    );

    const profile = doc("profile.json");
    assertEquals(profile.account.displayName, NAME);
    assertEquals(profile.account.userId, person.userId);
    assertEquals(profile.contacts[0].value, EMAIL);
    assertEquals(profile.signInMethods.providers[0].subject, SUBJECT);
    assertEquals(profile.signInMethods.passkeys[0].name, PASSKEY_NAME);
    assertEquals(profile.sessions[0].ipPrefix, IP);
    assertEquals(profile.devices[0].pushRegistered, true);
    assertEquals(profile.entitlements[0].productId, "base");
    assertEquals(profile.unlock.attempts[0].ok, true);
    // No secrets: tokens, push tokens, key material, hashes.
    const everything = JSON.stringify(profile);
    for (const secret of [PUSH_TOKEN, "public-key-bytes"]) {
      assertEquals(everything.includes(secret), false, secret);
    }
    assertEquals(everything.includes(person.accessToken), false);

    assertEquals(doc("maps.json").maps[0].versions[0].definition, {
      stations: [],
    });
    assertEquals(doc("rooms.json").rooms[0].roomId, GAME);
    assertEquals(doc("rooms.json").rooms[0].owner, false);
    assertEquals(doc("rooms.json").rooms[0].membership[0].role, "player");

    // Own chat and moves only. Other players' events and the seed stay out.
    const game = doc(`games/${GAME}.json`);
    assertEquals(game.yourEvents.map((e: { seq: number }) => e.seq), [1, 3]);
    assertEquals(JSON.stringify(game).includes("seed"), false);

    assertEquals(doc("locations.json").samples[0].lat, LAT);
    assertEquals(doc("locations.json").latest[0].lng, LNG);

    // The processed file wins over the raw upload.
    assertEquals(files.get("media/med_photo.jpg"), person.photoBytes);
    assertEquals(
      new TextDecoder().decode(files.get("media/med_avatar.jpg")),
      "avatar-bytes",
    );
    assertEquals(doc("media/index.json").media.length, 2);

    // The email says to open the app. It has no link.
    assertEquals(f.mailer.sent.length, 1);
    assertEquals(f.mailer.sent[0]!.to, EMAIL);
    assertEquals(f.mailer.sent[0]!.subject, "Your data export is ready");
    assertEquals(f.mailer.sent[0]!.text.includes("http"), false);

    // No temporary file is left.
    assertEquals([...Deno.readDirSync(f.tempDir)], []);

    // Another person cannot ask for it: the status is per account.
    const other = await signIn(f.t, { displayName: "Other" });
    assertEquals(
      (await exportBody(
        await f.call("GET", "/v1/me/export", other.accessToken),
      ))
        .status,
      "none",
    );

    // After a week the archive is removed and the status says so.
    f.t.clock.advance(Temporal.Duration.from({ hours: 168 }));
    assertEquals(await f.jobs.runDue(), 1);
    const token = await signInAgain(f, person);
    const expired = await exportBody(
      await f.call("GET", "/v1/me/export", token),
    );
    assertEquals(expired.status, "expired");
    assertEquals(expired.download, null);
    assertEquals(
      [...f.s3.objects.keys()].some((k) => k.startsWith("exports/")),
      false,
    );
    // A new request starts a new export.
    const again = await exportBody(
      await f.call("POST", "/v1/me/export", token),
    );
    assertEquals(again.status, "pending");
  } finally {
    await f.close();
  }
});

Deno.test("export: a download link stops working after 15 minutes", async () => {
  const f = await fixture();
  try {
    const person = await seedPerson(f);
    await f.call("POST", "/v1/me/export", person.accessToken);
    await f.jobs.runDue();
    const ready = await exportBody(
      await f.call("GET", "/v1/me/export", person.accessToken),
    );
    f.t.clock.advance(Temporal.Duration.from({ minutes: 16 }));
    const late = await fetch(ready.download!.url);
    await late.body?.cancel();
    assertEquals(late.status, 403);
  } finally {
    await f.close();
  }
});

Deno.test("export: a failing bucket is retried, then the export is marked failed", async () => {
  const f = await fixture();
  try {
    const person = await seedPerson(f);
    f.storage.presignPut = () => Promise.reject(new Error("bucket down"));
    await f.call("POST", "/v1/me/export", person.accessToken);
    for (let i = 0; i < 6; i++) {
      await f.jobs.runDue();
      f.t.clock.advance(Temporal.Duration.from({ hours: 2 }));
    }
    const token = await signInAgain(f, person);
    assertEquals(
      (await exportBody(await f.call("GET", "/v1/me/export", token))).status,
      "failed",
    );
    assertEquals([...Deno.readDirSync(f.tempDir)], []);
    // The person can try again.
    assertEquals(
      (await exportBody(await f.call("POST", "/v1/me/export", token))).status,
      "pending",
    );
  } finally {
    await f.close();
  }
});

Deno.test("export: without a bucket the routes answer 503", async () => {
  const f = await fixture({ withStorage: false });
  try {
    const person = await seedPerson(f);
    const response = await f.call("POST", "/v1/me/export", person.accessToken);
    assertEquals(response.status, 503);
    await response.body?.cancel();
    assertEquals(
      count(f.t.storage.main, "SELECT count(*) AS n FROM data_exports"),
      0,
    );
  } finally {
    await f.close();
  }
});

Deno.test("export: an account deleted while the export waits gets no archive", async () => {
  const f = await fixture();
  try {
    const person = await seedPerson(f);
    await f.call("POST", "/v1/me/export", person.accessToken);
    await f.call("DELETE", "/v1/me", person.accessToken);
    await f.jobs.runDue();
    assertEquals([...f.s3.objects.keys()], []);
    assertEquals(scan(f.t.storage.main, "main", CANARIES), []);
  } finally {
    await f.close();
  }
});

Deno.test("export: a large archive goes up in parts", async () => {
  const MiB = 1024 * 1024;
  const f = await fixture({ partSize: 5 * MiB });
  try {
    const person = await seedPerson(f);
    const big = new Uint8Array(12 * MiB);
    for (let i = 0; i < big.length; i += 65536) {
      crypto.getRandomValues(big.subarray(i, i + 65536));
    }
    f.s3.put(person.photoDerivedKey, big);
    await f.call("POST", "/v1/me/export", person.accessToken);
    await f.jobs.runDue();
    const ready = await exportBody(
      await f.call("GET", "/v1/me/export", person.accessToken),
    );
    assertEquals(ready.status, "ready");
    const parts = f.s3.requests.filter((r) => r.operation === "UploadPart");
    assertEquals(parts.length, 3);
    const download = await fetch(ready.download!.url);
    const files = readZip(new Uint8Array(await download.arrayBuffer()));
    assertEquals(files.get("media/med_photo.jpg"), big);
    assertEquals([...f.s3.uploads.keys()], []);
  } finally {
    await f.close();
  }
});

Deno.test("export: the streams a resolver names are included", async () => {
  const f = await fixture({
    viewerStreams: (_userId, gameId) => gameId === GAME ? ["spectator"] : [],
  });
  try {
    const person = await seedPerson(f);
    await f.call("POST", "/v1/me/export", person.accessToken);
    await f.jobs.runDue();
    const ready = await exportBody(
      await f.call("GET", "/v1/me/export", person.accessToken),
    );
    const files = readZip(
      new Uint8Array(await (await fetch(ready.download!.url)).arrayBuffer()),
    );
    const game = JSON.parse(
      new TextDecoder().decode(files.get(`games/${GAME}.json`)),
    );
    assertEquals(game.streams.spectator[0].payload.text, `${CHAT} 1`);
  } finally {
    await f.close();
  }
});
