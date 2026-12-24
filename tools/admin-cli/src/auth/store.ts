// Where the admin session of the CLI is kept between runs (05 §5.4). The OS
// keychain if there is one (macOS Keychain, libsecret on Linux), otherwise a
// file that only the user can read. Tokens never go to argv, the environment
// or the output. `logout` removes the session from both places.

export interface StoredLogin {
  accessToken: string;
  /** ISO instant. */
  accessExpiresAt: string;
  scopes: string[];
}

export type StoreKind = "keychain" | "file";

export interface TokenStore {
  get(server: string): Promise<StoredLogin | null>;
  /** Says where the login went. */
  set(server: string, login: StoredLogin): Promise<StoreKind>;
  delete(server: string): Promise<void>;
}

/**
 * Runs a program. `null` means the program does not exist. `stdin` is how
 * secrets reach it, so they stay out of the process list.
 */
export type Exec = (
  command: string,
  args: string[],
  stdin?: string,
) => Promise<{ code: number; stdout: string } | null>;

const SERVICE = "jetlag-admin";

// The secret travels as base64url, which needs no quoting anywhere.
const encode = (login: StoredLogin): string =>
  btoa(JSON.stringify(login)).replaceAll("+", "-").replaceAll("/", "_")
    .replaceAll("=", "");

function decode(text: string): StoredLogin | null {
  try {
    const padded = text.trim().replaceAll("-", "+").replaceAll("_", "/");
    const parsed = JSON.parse(atob(padded)) as Partial<StoredLogin>;
    return typeof parsed.accessToken === "string" &&
        typeof parsed.accessExpiresAt === "string" &&
        Array.isArray(parsed.scopes)
      ? parsed as StoredLogin
      : null;
  } catch {
    return null;
  }
}

/** The account name in the keychain: the server's origin, such as `https://host`. */
const account = (server: string): string => new URL(server).origin;

class Keychain {
  constructor(
    private readonly exec: Exec,
    private readonly os: "darwin" | "linux",
  ) {}

  async get(server: string): Promise<StoredLogin | null> {
    const name = account(server);
    const result = this.os === "darwin"
      ? await this.exec("security", [
        "find-generic-password",
        "-a",
        name,
        "-s",
        SERVICE,
        "-w",
      ])
      : await this.exec("secret-tool", [
        "lookup",
        "service",
        SERVICE,
        "account",
        name,
      ]);
    if (result === null || result.code !== 0) return null;
    return decode(result.stdout);
  }

  /** `false` if there is no keychain or it refused. */
  async set(server: string, login: StoredLogin): Promise<boolean> {
    const name = account(server);
    const secret = encode(login);
    const result = this.os === "darwin"
      // `security -i` reads its commands from stdin, so the token is not in argv.
      ? await this.exec(
        "security",
        ["-i"],
        `add-generic-password -a "${name}" -s ${SERVICE} -U -w ${secret}\n`,
      )
      : await this.exec(
        "secret-tool",
        ["store", `--label=${SERVICE}`, "service", SERVICE, "account", name],
        secret,
      );
    if (result === null || result.code !== 0) return false;
    // `security -i` exits 0 when a command fails. Read it back.
    const back = await this.get(server);
    return back?.accessToken === login.accessToken;
  }

  async delete(server: string): Promise<void> {
    const name = account(server);
    if (this.os === "darwin") {
      await this.exec("security", [
        "delete-generic-password",
        "-a",
        name,
        "-s",
        SERVICE,
      ]);
    } else {
      await this.exec("secret-tool", [
        "clear",
        "service",
        SERVICE,
        "account",
        name,
      ]);
    }
  }
}

export interface FileAccess {
  read(path: string): Promise<string | null>;
  /** Creates the directory (0700) and the file (0600). */
  write(path: string, text: string): Promise<void>;
}

/** The fallback: one JSON file with the logins by server. */
class CredentialFile {
  constructor(
    private readonly path: string,
    private readonly files: FileAccess,
  ) {}

  async #all(): Promise<Record<string, StoredLogin>> {
    const text = await this.files.read(this.path);
    if (text === null) return {};
    try {
      return JSON.parse(text) as Record<string, StoredLogin>;
    } catch {
      return {};
    }
  }

  async get(server: string): Promise<StoredLogin | null> {
    return (await this.#all())[account(server)] ?? null;
  }

  async set(server: string, login: StoredLogin): Promise<void> {
    const all = await this.#all();
    all[account(server)] = login;
    await this.files.write(this.path, JSON.stringify(all, null, 2) + "\n");
  }

  async delete(server: string): Promise<void> {
    const all = await this.#all();
    if (!(account(server) in all)) return;
    delete all[account(server)];
    await this.files.write(this.path, JSON.stringify(all, null, 2) + "\n");
  }
}

export interface StoreOptions {
  exec: Exec;
  /** `Deno.build.os`. Other systems use the file. */
  os: string;
  /** Path of the fallback file. */
  filePath: string;
  files: FileAccess;
}

export function createTokenStore(options: StoreOptions): TokenStore {
  const keychain = options.os === "darwin" || options.os === "linux"
    ? new Keychain(options.exec, options.os)
    : null;
  const file = new CredentialFile(options.filePath, options.files);
  return {
    async get(server) {
      return (await keychain?.get(server)) ?? (await file.get(server));
    },
    async set(server, login) {
      if (keychain !== null && await keychain.set(server, login)) {
        await file.delete(server);
        return "keychain";
      }
      await file.set(server, login);
      return "file";
    },
    async delete(server) {
      await keychain?.delete(server);
      await file.delete(server);
    },
  };
}
