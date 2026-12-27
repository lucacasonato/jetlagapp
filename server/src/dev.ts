// Routes for the local stack and the E2E harness (05 §11.4, §17.6). They exist
// only with `APP_ENV=local|test` (see `start.ts`) and have no authentication.
//
//   GET    /internal/dev/clock   the server clock: `{ driver, now }`
//   POST   /internal/dev/clock   `{ advance: "PT30M" }` or `{ to: "<instant>" }`,
//                                 only with `CLOCK=sim`
//   POST   /internal/dev/probe   a client reports its state: `{ platform, state }`
//   GET    /internal/dev/probe   the reports so far, oldest first
//   DELETE /internal/dev/probe   forgets them
//   GET    /internal/dev/maps/<key>  a file of the maps store, the target of
//                                 the local map access links
//                                 (`maps/dev-access.ts`), with `Range`
//
// Probes let tools read what a WebView shows when its console isn't readable
// (the iOS simulator). The body may be `text/plain`, so the page can send it
// with `fetch(..., { mode: "no-cors" })` and needs no CORS preflight.
import { type Clock, isExactDuration } from "@jetlag/time";
import type { BlobStore } from "./drivers/blob.ts";
import type { SimTime } from "./game/time-source.ts";
import { DEV_MAPS_PREFIX, serveDevMap } from "./maps/dev-access.ts";

export interface DevRoutesOptions {
  clock: Clock;
  /** Present with `CLOCK=sim`. */
  sim?: SimTime | undefined;
  /** The maps store the local access links point into. */
  maps?: BlobStore | undefined;
}

export interface Probe {
  seq: number;
  platform: string;
  state: string;
  receivedAt: string;
}

const MAX_PROBES = 200;
const MAX_BODY = 2048;
const MAX_FIELD = 200;

/** The wire form of an instant, as in the api (`zInstant`): three fractional digits. */
const canonical = (instant: Temporal.Instant): string =>
  instant.toString({ fractionalSecondDigits: 3 });

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const bad = (code: string, status = 400): Response => json({ code }, status);

export class DevRoutes {
  readonly #clock: Clock;
  readonly #sim: SimTime | undefined;
  readonly #maps: BlobStore | undefined;
  readonly #probes: Probe[] = [];
  #seq = 0;

  constructor(options: DevRoutesOptions) {
    this.#clock = options.clock;
    this.#sim = options.sim;
    this.#maps = options.maps;
  }

  /** `null` when the path isn't a dev route. */
  async handle(request: Request): Promise<Response | null> {
    const { pathname } = new URL(request.url);
    if (pathname === "/internal/dev/clock") {
      return await this.#clockRoute(request);
    }
    if (pathname === "/internal/dev/probe") {
      return await this.#probeRoute(request);
    }
    if (this.#maps !== undefined && pathname.startsWith(DEV_MAPS_PREFIX)) {
      return await serveDevMap(this.#maps, request, pathname);
    }
    return null;
  }

  #now(): { driver: "sim" | "system"; now: string } {
    return {
      driver: this.#sim ? "sim" : "system",
      now: canonical(this.#clock.now()),
    };
  }

  async #clockRoute(request: Request): Promise<Response> {
    if (request.method === "GET") return json(this.#now());
    if (request.method !== "POST") return bad("route.method_not_allowed", 405);
    const sim = this.#sim;
    if (!sim) return bad("dev.clock_not_sim", 409);
    const body = await readJson(request);
    if (!body) return bad("request.invalid");
    try {
      if (typeof body["advance"] === "string") {
        const duration = Temporal.Duration.from(body["advance"]);
        if (!isExactDuration(duration) || duration.sign < 0) {
          return bad("request.invalid");
        }
        await sim.advance(duration);
      } else if (typeof body["to"] === "string") {
        const target = Temporal.Instant.from(body["to"]);
        if (Temporal.Instant.compare(target, sim.clock.now()) < 0) {
          return bad("request.invalid");
        }
        await sim.advanceTo(target);
      } else {
        return bad("request.invalid");
      }
    } catch (error) {
      if (error instanceof RangeError || error instanceof TypeError) {
        return bad("request.invalid");
      }
      throw error;
    }
    return json(this.#now());
  }

  async #probeRoute(request: Request): Promise<Response> {
    if (request.method === "GET") return json({ probes: this.#probes });
    if (request.method === "DELETE") {
      this.#probes.length = 0;
      return json({ probes: [] });
    }
    if (request.method !== "POST") return bad("route.method_not_allowed", 405);
    const body = await readJson(request);
    const platform = body?.["platform"];
    const state = body?.["state"];
    if (typeof platform !== "string" || typeof state !== "string") {
      return bad("request.invalid");
    }
    const probe: Probe = {
      seq: ++this.#seq,
      platform: platform.slice(0, MAX_FIELD),
      state: state.slice(0, MAX_FIELD),
      receivedAt: canonical(this.#clock.now()),
    };
    this.#probes.push(probe);
    if (this.#probes.length > MAX_PROBES) this.#probes.shift();
    return json(probe, 201);
  }
}

async function readJson(
  request: Request,
): Promise<Record<string, unknown> | null> {
  const text = (await request.text()).slice(0, MAX_BODY);
  try {
    const value: unknown = JSON.parse(text);
    return value !== null && typeof value === "object" && !Array.isArray(value)
      ? value as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
}
