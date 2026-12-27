// deno-lint-ignore-file no-explicit-any
// Importing the Monaco fixture as a published public map (SRV-21), through the
// admin CLI and the real HTTP app, against an in-process S3 server that checks
// signed URLs. The import makes a map that a host can open a room on, and
// whose files the signed URLs serve.
import { assert, assertEquals, assertMatch } from "@std/assert";
import {
  fsReader,
  loadRealMapFromDisk,
} from "../../../packages/fixtures/node/real-map.ts";
import type { FakeClock } from "@jetlag/time";
import { run as runCli } from "../../../tools/admin-cli/src/cli.ts";
import { loadFixtureFiles } from "../../../tools/admin-cli/src/maps/fixture.ts";
import { createTestAuth } from "../auth/testing.ts";
import { S3BlobStore } from "../drivers/s3-blob.ts";
import { FakeS3Server } from "../drivers/s3-testing.ts";
import { S3ObjectStorage } from "../drivers/s3.ts";
import { RoomService } from "../rooms/mod.ts";
import { createApp } from "../server.ts";
import { createMaps, fixtureMapId } from "./mod.ts";

const monaco = await loadRealMapFromDisk("monaco");
const VERSION_ID = monaco.manifest.mapVersionId;
/** Present files, and the manifest next to them. */
const FILE_COUNT =
  monaco.manifest.files.filter((f) => f.status === "present").length + 1;

let counter = 0;
const key = () =>
  `01924f4e-0000-7000-8000-${String(++counter).padStart(12, "0")}`;

function setup(options: { production?: boolean } = {}) {
  const t = createTestAuth();
  const clock: FakeClock = t.clock;
  const s3 = FakeS3Server.start(clock, {
    bucket: "maps",
    region: "us-east-1",
    accessKeyId: "maps-access",
    secretAccessKey: "maps-secret",
  });
  const store = new S3BlobStore(new S3ObjectStorage(s3.config, clock));
  const rooms = new RoomService({
    db: t.storage.main,
    clock,
    secret: "import-test-secret-0123456789abcdef01",
    linkOrigin: "https://app.test",
    entitlements: t.auth.entitlements,
    games: { submit: () => Promise.reject(new Error("no games here")) },
  });
  const maps = createMaps({
    db: t.storage.main,
    clock,
    logger: t.logger,
    store,
    rooms,
    ...(options.production === true ? { production: true } : {}),
  });
  rooms.attachMaps(maps.library);
  const app = createApp({
    logger: t.logger,
    auth: t.auth,
    api: { clock, trustedProxyHops: 1, maps, rooms },
  });

  const admin = (
    name: string,
    id: string,
    scopes: string[],
    email?: string,
  ) => {
    const userId = t.auth.accounts.createUser({
      displayName: name,
      locale: "en",
      verified: true,
    });
    t.storage.main.prepare(
      `INSERT INTO admin_users (id, user_id, created_at, scopes_json)
       VALUES (?, ?, '2026-12-23T10:00:00.000Z', ?)`,
    ).run(id, userId, JSON.stringify(scopes));
    if (email !== undefined) {
      t.storage.main.prepare(
        `INSERT INTO user_contacts (id, user_id, kind, value_normalized, verified_at, is_primary)
         VALUES (?, ?, 'email', ?, '2026-12-23T10:00:00.000Z', 1)`,
      ).run(`ct_${id}`, userId, email);
    }
    return userId;
  };
  const owner = admin("Owner", "adm_1", ["maps"], "owner@example.com");
  const other = admin("Other", "adm_2", ["maps"], "other@example.com");
  const noScope = admin("Games", "adm_3", ["games"], "games@example.com");

  const requests: string[] = [];
  async function cli(args: string[], user = owner) {
    const session = await t.auth.sessions.createAdminSession(user);
    const out: string[] = [];
    const err: string[] = [];
    const code = await runCli(args, {
      env: () => undefined,
      tokens: {
        get: () =>
          Promise.resolve({
            accessToken: session.accessToken,
            accessExpiresAt: session.accessExpiresAt.toString(),
            scopes: ["maps"],
          }),
        set: () => Promise.resolve("file"),
        delete: () => Promise.resolve(),
      },
      now: () => clock.now(),
      sleep: () => Promise.resolve(),
      readFile: () => Promise.reject(new Deno.errors.NotFound()),
      fetch: (input, init) => {
        const request = new Request(input, init);
        requests.push(new URL(request.url).pathname);
        return app.handler(request);
      },
      out: (line) => out.push(line),
      err: (line) => err.push(line),
    });
    return { code, out: out.join("\n"), err: err.join("\n") };
  }
  /** `import-fixture monaco` against the server the app stands in for. */
  const importMonaco = (...extra: string[]) =>
    cli([
      "maps",
      "import-fixture",
      "monaco",
      "--url",
      "https://staging.example.com",
      ...extra,
    ]);

  /** A host with the base game, who is not an admin. */
  const host = t.auth.accounts.createUser({
    displayName: "Host",
    locale: "en",
    verified: true,
  });
  t.auth.entitlements.grant(host, "base", "admin", "test");
  async function call(
    who: string,
    method: string,
    path: string,
    body?: unknown,
  ) {
    const session = await t.auth.sessions.createSession(who, {
      platform: "ios",
    });
    const headers = new Headers({
      authorization: `Bearer ${session.accessToken}`,
    });
    if (method !== "GET") headers.set("idempotency-key", key());
    if (body !== undefined) headers.set("content-type", "application/json");
    return await app.handler(
      new Request(`http://localhost${path}`, {
        method,
        headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    );
  }
  const rows = (sql: string) =>
    t.storage.main.prepare(sql).all() as Record<string, any>[];
  const audit = () =>
    rows("SELECT kind, details_json FROM admin_audit ORDER BY at, rowid").map((
      r,
    ) => ({ kind: r["kind"], details: JSON.parse(r["details_json"]) }));
  const close = async () => {
    await s3.close();
    t.storage.close();
  };
  return {
    t,
    s3,
    store,
    maps,
    app,
    owner,
    other,
    noScope,
    host,
    cli,
    importMonaco,
    call,
    rows,
    audit,
    requests,
    close,
  };
}

Deno.test("the import makes a public map that a host can open a room on, with working file URLs", async () => {
  const s = await setup();
  try {
    const result = await s.importMonaco();
    assertEquals(result.code, 0, result.err);
    assertMatch(result.out, /created the map/);
    assertMatch(result.out, new RegExp(fixtureMapId("monaco")));

    // The map is public and owned by the signed-in admin, with one current version.
    const [map] = s.rows("SELECT * FROM player_maps");
    assertEquals(
      [map!["id"], map!["owner_user_id"], map!["visibility"], map!["title"]],
      [fixtureMapId("monaco"), s.owner, "public", "Monaco"],
    );
    const versions = s.rows("SELECT * FROM player_map_versions");
    assertEquals(versions.length, 1);
    assertEquals(
      [
        versions[0]!["id"],
        versions[0]!["version"],
        versions[0]!["lifecycle"],
        versions[0]!["published_by"],
        versions[0]!["manifest_sha256"],
      ],
      [VERSION_ID, 1, "current", s.owner, monaco.manifestSha256],
    );
    const facts = JSON.parse(versions[0]!["facts_json"]);
    assertEquals(facts.stats.stationCount, monaco.bundle.stats.stationCount);
    assertEquals(facts.report.blocksPublishing, false);

    // It shows in the public gallery.
    const gallery = await s.call(s.host, "GET", "/v1/gallery/maps");
    assertEquals(gallery.status, 200);
    assertEquals(
      (await gallery.json() as any).items.map((m: any) => m.id),
      [fixtureMapId("monaco")],
    );

    // A host who does not own it creates a room on it.
    const created = await s.call(s.host, "POST", "/v1/rooms", {
      name: "Monaco game",
      size: "S",
      units: "metric",
      timeZone: "Europe/Monaco",
      mapVersionId: VERSION_ID,
    });
    assertEquals(created.status, 200, await created.clone().text());
    const room = await created.json() as any;
    assertEquals(room.map.mapVersionId, VERSION_ID);
    // Without a version, the map's latest one.
    const byMap = await s.call(s.host, "POST", "/v1/rooms", {
      name: "Monaco game 2",
      size: "S",
      units: "metric",
      timeZone: "Europe/Monaco",
      mapId: fixtureMapId("monaco"),
    });
    assertEquals(byMap.status, 200, await byMap.clone().text());
    assertEquals((await byMap.json() as any).map.mapVersionId, VERSION_ID);

    // The members of the room read the files through signed URLs.
    const accessRes = await s.call(
      s.host,
      "GET",
      `/v1/map-versions/${VERSION_ID}/access?roomId=${room.id}`,
    );
    assertEquals(accessRes.status, 200, await accessRes.clone().text());
    const access = await accessRes.json() as any;
    assertEquals(access.mapVersionId, VERSION_ID);
    // Every present file of the manifest but the geo index, with the offline
    // basemap in its own part.
    const expected = monaco.manifest.files.filter((f) =>
      f.status === "present"
    );
    assertEquals(
      access.files.map((f: any) => f.id).sort(),
      expected.map((f) => f.id).sort(),
    );
    assertEquals(
      access.files.filter((f: any) => f.part === "basemap").map((f: any) =>
        f.id
      ),
      ["basemap"],
    );
    for (const file of access.files) {
      const res = await fetch(file.url);
      assertEquals(res.status, 200, file.id);
      assertEquals(
        new Uint8Array(await res.arrayBuffer()),
        monaco.files.get(file.path),
        file.id,
      );
    }
    const manifest = await fetch(access.manifest.url);
    assertEquals(
      new Uint8Array(await manifest.arrayBuffer()),
      await fsReader("monaco")(`${monaco.manifestSha256}.manifest.json`),
    );
    assertEquals(s.s3.objects.size, FILE_COUNT);

    // The call is audited, without file contents or an address.
    assertEquals(s.audit().map((a) => a.kind), ["maps.import"]);
    assertEquals(s.audit()[0]!.details, {
      fixture: "monaco",
      dryRun: false,
      production: false,
      outcome: "created",
      mapId: fixtureMapId("monaco"),
      versionId: VERSION_ID,
      uploaded: FILE_COUNT,
      present: 0,
    });
  } finally {
    await s.close();
  }
});

Deno.test("repeating the import changes nothing", async () => {
  const s = await setup();
  try {
    assertEquals((await s.importMonaco()).code, 0);
    const before = {
      maps: s.rows("SELECT * FROM player_maps"),
      versions: s.rows("SELECT * FROM player_map_versions"),
      objects: s.s3.objects.size,
    };
    s.s3.requests.length = 0;

    const again = await s.importMonaco();
    assertEquals(again.code, 0, again.err);
    assertMatch(again.out, /nothing to change/);
    assertMatch(again.out, new RegExp(`${FILE_COUNT} there already`));
    assertEquals(s.rows("SELECT * FROM player_maps"), before.maps);
    assertEquals(s.rows("SELECT * FROM player_map_versions"), before.versions);
    assertEquals(s.s3.objects.size, before.objects);
    // No object was written again.
    assertEquals(
      s.s3.requests.filter((r) => r.method === "PUT" || r.method === "POST"),
      [],
    );
    // Both calls are audited.
    assertEquals(s.audit().map((a) => a.details["outcome"]), [
      "created",
      "unchanged",
    ]);

    // A file that went missing from the bucket is put back, and the rows stay.
    const gone = monaco.manifest.files.find((f) => f.role === "streets")!;
    if (gone.status !== "present") throw new Error("fixture has no streets");
    s.s3.objects.delete(gone.path);
    const repaired = await s.importMonaco();
    assertEquals(repaired.code, 0, repaired.err);
    assertMatch(repaired.out, /1 uploaded/);
    assert(s.s3.objects.has(gone.path));
    assertEquals(s.rows("SELECT * FROM player_map_versions"), before.versions);
  } finally {
    await s.close();
  }
});

Deno.test("a dry run checks everything and writes nothing", async () => {
  const s = await setup();
  try {
    const result = await s.importMonaco("--dry-run");
    assertEquals(result.code, 0, result.err);
    assertMatch(result.out, /dry run, would have created the map/);
    assertMatch(result.out, new RegExp(`${FILE_COUNT} to upload`));
    assertEquals(s.rows("SELECT * FROM player_maps"), []);
    assertEquals(s.rows("SELECT * FROM player_map_versions"), []);
    assertEquals(s.s3.objects.size, 0);
    assertEquals(s.audit().map((a) => a.details["dryRun"]), [true]);
    // Then the real one is still a creation.
    assertMatch((await s.importMonaco()).out, /created the map/);
  } finally {
    await s.close();
  }
});

Deno.test("a production server refuses without allowProduction, and the CLI refuses first", async () => {
  const s = await setup({ production: true });
  try {
    // The CLI will not send a request for an environment named production.
    const named = await s.cli([
      "maps",
      "import-fixture",
      "monaco",
      "--env",
      "production",
    ]);
    assertEquals(named.code, 1);
    assertMatch(named.err, /--allow-production/);
    assertEquals(s.requests, []);

    // A production server refuses whatever its URL is called.
    const refused = await s.importMonaco();
    assertEquals(refused.code, 1);
    assertMatch(refused.err, /admin\.production_refused \(HTTP 403\)/);
    assertEquals(s.rows("SELECT * FROM player_maps"), []);
    assertEquals(s.s3.objects.size, 0);
    assertEquals(s.audit().map((a) => a.kind), ["maps.import_refused"]);

    // With the flag it runs, and the audit says it was production.
    const allowed = await s.importMonaco("--allow-production");
    assertEquals(allowed.code, 0, allowed.err);
    assertEquals(s.audit().at(-1)!.details["production"], true);
    assertEquals(s.rows("SELECT * FROM player_map_versions").length, 1);
  } finally {
    await s.close();
  }
});

Deno.test("the maps scope is needed", async () => {
  const s = await setup();
  try {
    const result = await s.cli(
      [
        "maps",
        "import-fixture",
        "monaco",
        "--url",
        "https://staging.example.com",
      ],
      s.noScope,
    );
    assertEquals(result.code, 1);
    assertMatch(result.err, /HTTP 403/);
    assertEquals(s.rows("SELECT * FROM player_maps"), []);
    assertEquals(s.s3.objects.size, 0);
  } finally {
    await s.close();
  }
});

Deno.test("the owner is a named admin, and an existing map keeps its owner", async () => {
  const s = await setup();
  try {
    const stranger = await s.importMonaco("--owner", "nobody@example.com");
    assertEquals(stranger.code, 1);
    assertMatch(stranger.err, /admin\.owner_invalid/);
    // An admin who is not a person with that address, and a plain user, are no owners.
    s.t.storage.main.prepare(
      "UPDATE admin_users SET disabled_at = '2026-12-23T10:00:00.000Z' WHERE id = 'adm_2'",
    ).run();
    const disabled = await s.importMonaco("--owner", "other@example.com");
    assertMatch(disabled.err, /admin\.owner_invalid/);
    assertEquals(s.rows("SELECT * FROM player_maps"), []);

    s.t.storage.main.prepare(
      "UPDATE admin_users SET disabled_at = NULL WHERE id = 'adm_2'",
    ).run();
    const named = await s.importMonaco(
      "--owner",
      "Other@Example.com",
      "--title",
      "Monaco, Monaco",
    );
    assertEquals(named.code, 0, named.err);
    const [map] = s.rows("SELECT * FROM player_maps");
    assertEquals([map!["owner_user_id"], map!["title"]], [
      s.other,
      "Monaco, Monaco",
    ]);

    // Run by another admin without --owner: the map keeps its owner.
    const again = await s.importMonaco();
    assertEquals(again.code, 0, again.err);
    assertMatch(again.out, /nothing to change/);
    assertEquals(s.rows("SELECT owner_user_id FROM player_maps"), [
      { owner_user_id: s.other },
    ]);
    // A different owner is a conflict.
    const conflict = await s.importMonaco("--owner", "owner@example.com");
    assertEquals(conflict.code, 1);
    assertMatch(conflict.err, /admin\.import_conflict \(HTTP 409\)/);
  } finally {
    await s.close();
  }
});

Deno.test("files that do not match the manifest are refused before anything is stored", async () => {
  const s = await setup();
  try {
    const files = await loadFixtureFiles("monaco");
    const post = async (body: Record<string, unknown>) => {
      const session = await s.t.auth.sessions.createAdminSession(s.owner);
      const res = await s.app.handler(
        new Request("http://localhost/admin/maps/import-fixture", {
          method: "POST",
          headers: {
            authorization: `Bearer ${session.accessToken}`,
            "content-type": "application/json",
            "idempotency-key": key(),
          },
          body: JSON.stringify({
            fixture: "monaco",
            dryRun: false,
            ...files,
            ...body,
          }),
        }),
      );
      return { status: res.status, body: await res.json() as any };
    };
    const refused = (r: { status: number; body: any }) => {
      assertEquals([r.status, r.body.code], [422, "admin.import_invalid"]);
    };
    // A changed byte, a missing file, an extra file, a file of another version
    // and a manifest that is not a manifest.
    const flipped = files.files.map((f, i) =>
      i === 0 ? { ...f, data: "AAAA" + f.data.slice(4) } : f
    );
    refused(await post({ files: flipped }));
    refused(await post({ files: files.files.slice(1) }));
    refused(
      await post({
        files: [...files.files, { path: "maps/pm/x/y", data: "AA==" }],
      }),
    );
    refused(
      await post({
        files: files.files.map((f) => ({
          ...f,
          path: f.path.replace(VERSION_ID, `mv_${"0".repeat(64)}`),
        })),
      }),
    );
    refused(await post({ manifest: btoa("{}") }));
    assertEquals(s.s3.objects.size, 0);
    assertEquals(s.rows("SELECT * FROM player_maps"), []);
    // The same request, intact, goes through.
    assertEquals((await post({})).status, 200);
  } finally {
    await s.close();
  }
});

Deno.test("a different build of the same map becomes its next version", async () => {
  const s = await setup();
  try {
    assertEquals((await s.importMonaco()).code, 0);
    const first = s.rows("SELECT * FROM player_map_versions")[0]!;
    // The library publishes any version the same way: the next number, the
    // one before superseded, and a pointer back to it.
    const second = s.maps.library.addPublished(fixtureMapId("monaco"), {
      versionId: `mv_${"1".repeat(64)}`,
      publishedBy: s.owner,
      changelog: "Rebuilt",
      summary: JSON.parse(first["summary_json"]),
      facts: JSON.parse(first["facts_json"]),
      diff: null,
    });
    assertEquals([second.number, second.lifecycle, second.previousVersionId], [
      2,
      "current",
      VERSION_ID,
    ]);
    assertEquals(
      s.rows(
        "SELECT version, lifecycle FROM player_map_versions ORDER BY version",
      ),
      [
        { version: 1, lifecycle: "superseded" },
        { version: 2, lifecycle: "current" },
      ],
    );
    // Importing the first build again leaves everything as it is: it is a
    // version of the map already.
    const again = await s.importMonaco();
    assertEquals(again.code, 0, again.err);
    assertMatch(again.out, /nothing to change/);
    assertEquals(s.rows("SELECT * FROM player_map_versions").length, 2);
    assertEquals(
      (await s.maps.importer!.importFixture(
        "adm_1",
        s.owner,
        {
          fixture: "monaco",
          dryRun: true,
          allowProduction: false,
          ...(await loadFixtureFiles("monaco")),
        },
      )).number,
      1,
    );
  } finally {
    await s.close();
  }
});
