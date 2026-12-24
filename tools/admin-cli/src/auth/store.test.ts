import { assert, assertEquals, assertFalse } from "@std/assert";
import { createTokenStore, type Exec, type StoredLogin } from "./store.ts";
import { systemFiles } from "./system.ts";

const SERVER = "https://staging.example.com";
const LOGIN: StoredLogin = {
  accessToken: "jlat.ses_AAAAAAAAAAAAAAAAAAAAAA.secret-value-1234567890",
  accessExpiresAt: "2026-12-23T14:00:00Z",
  scopes: ["unlock"],
};

interface Call {
  command: string;
  args: string[];
}

/** A keychain in memory that answers like `security` or `secret-tool`. */
function fakeKeychain(
  os: "darwin" | "linux",
  options: { broken?: boolean } = {},
) {
  const items = new Map<string, string>();
  const calls: Call[] = [];
  const exec: Exec = (command, args, stdin) => {
    calls.push({ command, args });
    const ok = (stdout = "") => Promise.resolve({ code: 0, stdout });
    const fail = () => Promise.resolve({ code: 44, stdout: "" });
    if (os === "darwin" && command === "security") {
      if (args[0] === "-i") {
        // `security -i` exits 0 even when the command did not work.
        if (options.broken) return ok();
        const m = /-a "([^"]+)" -s (\S+) -U -w (\S+)/.exec(stdin ?? "");
        if (m) items.set(`${m[2]}/${m[1]}`, m[3]!);
        return ok();
      }
      const account = args[args.indexOf("-a") + 1]!;
      const service = args[args.indexOf("-s") + 1]!;
      const key = `${service}/${account}`;
      if (args[0] === "find-generic-password") {
        return items.has(key) ? ok(items.get(key)! + "\n") : fail();
      }
      if (args[0] === "delete-generic-password") {
        return items.delete(key) ? ok() : fail();
      }
    }
    if (os === "linux" && command === "secret-tool") {
      const at = (name: string) => args[args.indexOf(name) + 1]!;
      const key = `${at("service")}/${at("account")}`;
      if (args[0] === "store") {
        if (options.broken) return fail();
        items.set(key, stdin ?? "");
        return ok();
      }
      if (args[0] === "lookup") {
        return items.has(key) ? ok(items.get(key)!) : fail();
      }
      if (args[0] === "clear") {
        items.delete(key);
        return ok();
      }
    }
    return Promise.resolve(null);
  };
  return { exec, items, calls };
}

async function withTempDir(
  run: (dir: string) => Promise<void>,
): Promise<void> {
  const dir = await Deno.makeTempDir();
  try {
    await run(dir);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}

for (const os of ["darwin", "linux"] as const) {
  Deno.test(`${os}: the login goes to the keychain, and the token never to argv`, async () => {
    await withTempDir(async (dir) => {
      const keychain = fakeKeychain(os);
      const filePath = `${dir}/jetlag-admin/credentials.json`;
      const store = createTokenStore({
        exec: keychain.exec,
        os,
        filePath,
        files: systemFiles,
      });
      assertEquals(await store.get(SERVER), null);
      assertEquals(await store.set(SERVER, LOGIN), "keychain");
      assertEquals(await store.get(SERVER), LOGIN);
      // Another server has its own entry.
      assertEquals(await store.get("https://other.example.com"), null);
      // The secret went through stdin and nowhere else.
      for (const call of keychain.calls) {
        assertFalse(
          JSON.stringify(call.args).includes(LOGIN.accessToken),
          call.command,
        );
        assertFalse(
          JSON.stringify(call.args).includes("secret-value"),
          call.command,
        );
      }
      assertEquals(await systemFiles.read(filePath), null);

      await store.delete(SERVER);
      assertEquals(await store.get(SERVER), null);
      assertEquals(keychain.items.size, 0);
    });
  });

  Deno.test(`${os}: a keychain that refuses means the private file`, async () => {
    await withTempDir(async (dir) => {
      const keychain = fakeKeychain(os, { broken: true });
      const filePath = `${dir}/jetlag-admin/credentials.json`;
      const store = createTokenStore({
        exec: keychain.exec,
        os,
        filePath,
        files: systemFiles,
      });
      assertEquals(await store.set(SERVER, LOGIN), "file");
      assertEquals(await store.get(SERVER), LOGIN);
    });
  });
}

Deno.test("without a keychain tool the login is a file only the user can read", async () => {
  await withTempDir(async (dir) => {
    const filePath = `${dir}/jetlag-admin/credentials.json`;
    const store = createTokenStore({
      // Neither `security` nor `secret-tool` is installed.
      exec: () => Promise.resolve(null),
      os: "linux",
      filePath,
      files: systemFiles,
    });
    assertEquals(await store.set(SERVER, LOGIN), "file");
    assertEquals(await store.get(SERVER), LOGIN);
    assertEquals((await Deno.stat(filePath)).mode! & 0o777, 0o600);
    assertEquals((await Deno.stat(`${dir}/jetlag-admin`)).mode! & 0o777, 0o700);

    // A file that was too open is closed again on the next write.
    await Deno.chmod(filePath, 0o644);
    await store.set("https://other.example.com", LOGIN);
    assertEquals((await Deno.stat(filePath)).mode! & 0o777, 0o600);
    assert(await store.get(SERVER));

    // Logout removes one server and leaves the other.
    await store.delete(SERVER);
    assertEquals(await store.get(SERVER), null);
    assert(await store.get("https://other.example.com"));
    await store.delete(SERVER);
  });
});

Deno.test("other systems use the file, and a damaged file reads as signed out", async () => {
  await withTempDir(async (dir) => {
    const filePath = `${dir}/credentials.json`;
    const calls: string[] = [];
    const store = createTokenStore({
      exec: (command) => {
        calls.push(command);
        return Promise.resolve(null);
      },
      os: "windows",
      filePath,
      files: systemFiles,
    });
    assertEquals(await store.set(SERVER, LOGIN), "file");
    assertEquals(calls, []);
    await Deno.writeTextFile(filePath, "{ not json");
    assertEquals(await store.get(SERVER), null);
  });
});

Deno.test("a keychain entry replaces an older file entry", async () => {
  await withTempDir(async (dir) => {
    const filePath = `${dir}/credentials.json`;
    const broken = createTokenStore({
      exec: () => Promise.resolve(null),
      os: "linux",
      filePath,
      files: systemFiles,
    });
    await broken.set(SERVER, LOGIN);
    const keychain = fakeKeychain("linux");
    const store = createTokenStore({
      exec: keychain.exec,
      os: "linux",
      filePath,
      files: systemFiles,
    });
    assertEquals(await store.set(SERVER, LOGIN), "keychain");
    // The token is not left behind in the file.
    assertFalse((await Deno.readTextFile(filePath)).includes("secret-value"));
  });
});
