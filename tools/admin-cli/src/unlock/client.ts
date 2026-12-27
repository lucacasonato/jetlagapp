// The admin API as seen by the CLI. Rows go over TLS to the server, which
// normalises and hashes them. The CLI never holds the pepper (05 §6.4).
import type {
  AdminEventPageWire,
  AdminGameWire,
  AdminSeedWire,
  AdminStateWire,
  Edition,
  EndLoadGamesReport,
  EndLoadGamesRequest,
  GeoReportWire,
  ImportFixtureReport,
  ImportFixtureRequest,
  ImportReport,
  ImportRow,
  Position,
  ProblemParams,
} from "@jetlag/api";

/** A problem answer of the server: a code and params, no text. */
export class AdminApiError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    readonly params: ProblemParams = {},
  ) {
    super(code);
    this.name = "AdminApiError";
  }
}

export interface AdminClientOptions {
  baseUrl: string;
  /** The admin session. Without it only the sign-in calls work. */
  token?: string;
  fetch?: typeof fetch;
}

export interface DeviceStart {
  deviceCode: string;
  userCode: string;
  expiresAt: Temporal.Instant;
  interval: Temporal.Duration;
}

export interface AdminLogin {
  accessToken: string;
  accessExpiresAt: Temporal.Instant;
  scopes: string[];
}

/** Plain HTTP is only for a server on this machine. */
export function assertSecureUrl(raw: string): URL {
  const url = new URL(raw);
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1" ||
    url.hostname === "[::1]";
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) {
    throw new Error("url.insecure");
  }
  return url;
}

/** A UUID v7, which the API takes as an `Idempotency-Key`. */
export function uuidV7(now: Temporal.Instant): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let ms = BigInt(now.epochMilliseconds);
  for (let i = 5; i >= 0; i--) {
    bytes[i] = Number(ms & 0xffn);
    ms >>= 8n;
  }
  bytes[6] = (bytes[6]! & 0x0f) | 0x70;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(
    "",
  );
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${
    hex.slice(16, 20)
  }-${hex.slice(20)}`;
}

/** The body of an answer, or the problem it carries. */
async function answer<T>(response: Response): Promise<T> {
  if (!response.ok) {
    let code = "server.unexpected";
    let params: ProblemParams = {};
    try {
      const problem = await response.json() as {
        code?: string;
        params?: ProblemParams;
      };
      if (typeof problem.code === "string") code = problem.code;
      if (problem.params !== undefined) params = problem.params;
    } catch {
      // Not a problem body. The status says enough.
    }
    throw new AdminApiError(code, response.status, params);
  }
  return await response.json() as T;
}

export class AdminClient {
  readonly #base: URL;
  readonly #token: string | undefined;
  readonly #fetch: typeof fetch;

  constructor(options: AdminClientOptions) {
    this.#base = assertSecureUrl(options.baseUrl);
    this.#token = options.token;
    this.#fetch = options.fetch ?? fetch;
  }

  async #post<T>(path: string, body: unknown): Promise<T> {
    const response = await this.#fetch(new URL(path, this.#base), {
      method: "POST",
      headers: {
        ...(this.#token === undefined
          ? {}
          : { authorization: `Bearer ${this.#token}` }),
        "content-type": "application/json",
        "idempotency-key": uuidV7(Temporal.Now.instant()),
      },
      body: JSON.stringify(body),
    });
    return await answer<T>(response);
  }

  async #get<T>(
    path: string,
    query: Record<string, string | number | undefined> = {},
  ): Promise<T> {
    const url = new URL(path, this.#base);
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }
    const response = await this.#fetch(url, {
      method: "GET",
      headers: { authorization: `Bearer ${this.#token}` },
    });
    return await answer<T>(response);
  }

  /** Asks for a device code pair. Nothing is signed in yet. */
  async deviceStart(): Promise<DeviceStart> {
    const body = await this.#post<{
      deviceCode: string;
      userCode: string;
      expiresAt: string;
      interval: string;
    }>("/v1/auth/admin/device", {});
    return {
      deviceCode: body.deviceCode,
      userCode: body.userCode,
      expiresAt: Temporal.Instant.from(body.expiresAt),
      interval: Temporal.Duration.from(body.interval),
    };
  }

  /** The admin session of an approved device code. Throws while it is pending. */
  async deviceToken(deviceCode: string): Promise<AdminLogin> {
    const body = await this.#post<{
      accessToken: string;
      accessExpiresAt: string;
      scopes: string[];
    }>("/v1/auth/admin/device/token", { deviceCode });
    return {
      accessToken: body.accessToken,
      accessExpiresAt: Temporal.Instant.from(body.accessExpiresAt),
      scopes: body.scopes,
    };
  }

  /** Ends the admin session on the server. */
  async logout(): Promise<void> {
    await this.#post("/admin/auth/logout", {});
  }

  /** Previews (`dryRun`) or applies the bank of one edition. */
  importBank(
    edition: Edition,
    rows: readonly ImportRow[],
    dryRun: boolean,
  ): Promise<ImportReport> {
    return this.#post("/admin/unlock/imports", { edition, rows, dryRun });
  }

  retire(
    editionId: string,
    entries: readonly Position[],
    reason: string,
  ): Promise<{ changed: number }> {
    return this.#post(
      `/admin/unlock/editions/${encodeURIComponent(editionId)}/entries/retire`,
      { entries, reason },
    );
  }

  activate(
    editionId: string,
    entries: readonly Position[],
  ): Promise<{ changed: number }> {
    return this.#post(
      `/admin/unlock/editions/${
        encodeURIComponent(editionId)
      }/entries/activate`,
      { entries },
    );
  }

  setEdition(
    editionId: string,
    active: boolean,
  ): Promise<{ editionId: string; active: boolean; activeEntries: number }> {
    return this.#post(
      `/admin/unlock/editions/${encodeURIComponent(editionId)}/state`,
      { active },
    );
  }

  // -- games -----------------------------------------------------------------

  #game(gameId: string, tail = ""): string {
    return `/admin/games/${encodeURIComponent(gameId)}${tail}`;
  }

  game(gameId: string): Promise<AdminGameWire> {
    return this.#get(this.#game(gameId));
  }

  eventsPage(
    gameId: string,
    cursor: string | undefined,
    limit: number,
  ): Promise<AdminEventPageWire> {
    return this.#get(this.#game(gameId, "/events"), { cursor, limit });
  }

  gameState(gameId: string): Promise<AdminStateWire> {
    return this.#get(this.#game(gameId, "/state"));
  }

  gameSeed(gameId: string): Promise<AdminSeedWire> {
    return this.#get(this.#game(gameId, "/seed"));
  }

  geoCheck(gameId: string): Promise<GeoReportWire> {
    return this.#get(this.#game(gameId, "/geo-check"));
  }

  // -- maps ------------------------------------------------------------------

  /** Publishes a prebuilt map bundle (or checks it, with `dryRun`). */
  importFixture(request: ImportFixtureRequest): Promise<ImportFixtureReport> {
    return this.#post("/admin/maps/import-fixture", request);
  }

  /** Lists (`dryRun`) or ends the open games of one load test run. */
  endLoadGames(request: EndLoadGamesRequest): Promise<EndLoadGamesReport> {
    return this.#post("/admin/load-games/end", request);
  }
}
