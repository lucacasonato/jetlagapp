import type { Clock } from "@jetlag/time";
import type {
  AdminScope,
  CiScope,
  Entitlement,
  RateLimitKey,
} from "@jetlag/api";
import type { BundleService } from "../bundles/mod.ts";
import type { Maps } from "../maps/mod.ts";
import type { AnnotationService } from "../annotations/service.ts";
import type { FeedService } from "../feed/service.ts";
import type { GameApi } from "../game/api.ts";
import type { MediaService } from "../media/service.ts";
import type { RoomService } from "../rooms/service.ts";
import type { LocAck, LocUpload, StreamPage } from "@jetlag/api/realtime";
import type { AccountData, Auth, CiAuth } from "../auth/mod.ts";
import type { AdminGamesService } from "../game/admin.ts";
import type { NotificationApi } from "../push/api.ts";
import type { DeadlineSource, DeployState } from "../deploy/mod.ts";
import type { ErrorTelemetry } from "../telemetry/errors.ts";
import type { IdempotencyStore } from "./idempotency.ts";

/** A signed-in person, identified by the session behind the access token. */
export interface UserPrincipal {
  kind: "user";
  userId: string;
  sessionId: string;
  /** The install of the session. */
  deviceId: string | null;
  emailVerified: boolean;
  entitlements: readonly Entitlement[];
  /** Active `admin_users` scopes, read on every request. */
  adminScopes: readonly AdminScope[];
  /** `admin` is the session of the admin CLI: admin routes only. */
  sessionScope: "user" | "admin";
  /** The last passkey or email-code sign-in of the session (05 §5.4). */
  strongAuthAt: Temporal.Instant | null;
}

/** A token that only reaches one game's upload routes (location, courier). */
export interface ScopedTokenPrincipal {
  kind: "scopedToken";
  token: "location" | "courier";
  userId: string;
  gameId: string;
}

/**
 * A CI run that traded its GitHub Actions OIDC token for a credential
 * (SEC-07). It reaches the routes that take CI credentials with its scope and
 * nothing else.
 */
export interface CiPrincipal {
  kind: "ci";
  tokenId: string;
  scope: CiScope;
  repository: string;
  workflow: string;
  environment: string;
  ref: string;
  runId: string;
}

export type Principal = UserPrincipal | ScopedTokenPrincipal | CiPrincipal;

/** The account behind a principal. CI runs have none. */
export function userIdOf(principal: Principal | null): string | undefined {
  return principal === null || principal.kind === "ci"
    ? undefined
    : principal.userId;
}

/**
 * Turns a request into a principal, or `null` when it carries no valid
 * credentials. It must not throw for bad credentials.
 */
export interface Authenticator {
  authenticate(request: Request): Promise<Principal | null>;
}

export const anonymousAuthenticator: Authenticator = {
  authenticate: () => Promise.resolve(null),
};

export interface GameRoles {
  member: boolean;
  currentHider: boolean;
  currentSeeker: boolean;
}

/**
 * Membership lookups for `room` and `game` policies. Returns `null` when the
 * user has no access, which includes "does not exist".
 * Rooms: `RoomService.roleOf`. Games: the realtime catch-up.
 */
export interface AccessResolver {
  roomRole?(userId: string, roomId: string): Promise<"owner" | "member" | null>;
  gameRoles?(userId: string, gameId: string): Promise<GameRoles | null>;
}

export interface RateLimiter {
  /** `false` means the caller is over the limit. */
  allow(key: RateLimitKey, subject: string): Promise<boolean>;
}

/** Lets everything through. */
export const unlimitedRateLimiter: RateLimiter = {
  allow: () => Promise.resolve(true),
};

/** Reads of the viewer streams for the HTTP catch-up (05 §4.4). */
export interface StreamCatchupService {
  /**
   * Items after `from` of one of the caller's own streams. Throws the problem
   * `auth.forbidden` for any other stream, `stream.resync_required` when the
   * caller is too far behind or ahead.
   */
  page(input: {
    userId: string;
    gameId: string;
    stream: string;
    from: number;
    limit: number;
  }): Promise<StreamPage>;
}

/** Position uploads over HTTP (05 §4.4). The same ingest as the `loc` frame. */
export interface LocationUplinkService {
  /** Throws the problem `auth.forbidden` when the caller is not a player of the game. */
  upload(input: {
    userId: string;
    gameId: string;
    batch: Omit<LocUpload, "gameId">;
  }): Promise<LocAck>;
}

/** The gate's view of the process (05 §10.4). */
export interface DeployGate {
  state: DeployState;
  /** The loaded games and their deadlines. */
  games(): Iterable<DeadlineSource>;
  /** The server is draining. */
  draining(): boolean;
  /** Logs that a deploy was announced. */
  onAnnounced(pending: {
    expectedAt: Temporal.Instant;
    expectedDowntime: Temporal.Duration;
  }): void;
}

/** What the API layer needs from the rest of the server. */
export interface ApiServices {
  clock: Clock;
  version: string;
  authenticator: Authenticator;
  /** Accounts and sessions. Routes that need it answer 503 without it. */
  auth?: Auth;
  access: AccessResolver;
  rateLimiter: RateLimiter;
  idempotency: IdempotencyStore;
  /** Account deletion and export. Without it those routes answer 503. */
  accountData?: AccountData;
  /** Notification settings and the test push. Without it those routes answer 503. */
  notifications?: NotificationApi;
  /** Media uploads. Without it the media routes answer 503. */
  media?: MediaService;
  /** Rooms and invites. Without it their routes answer 503. */
  rooms?: RoomService;
  /** Maps, drafts and versions. Without it the map routes answer 503. */
  maps?: Maps;
  /** The live-update manifest. Without it the route answers 503. */
  bundles?: BundleService;
  /** Feed and chat. Without it the feed routes answer 503. */
  feed?: FeedService;
  /** Seekers' map annotations. Without it those routes answer 503. */
  annotations?: AnnotationService;
  /** The view and the intents of a game. Without it those routes answer 503. */
  games?: GameApi;
  catchup?: StreamCatchupService;
  /** Position uploads. Without it the route answers 503. */
  locations?: LocationUplinkService;
  /** Game replay reads for the admin CLI. Without it the routes answer 503. */
  adminGames?: AdminGamesService;
  /**
   * How many proxies in front of the server append to `X-Forwarded-For`
   * (05 §10.1). The client address is that many entries from the right. 0
   * means no trusted proxy: the header is ignored. Default 0.
   */
  trustedProxyHops?: number;
  /**
   * The token of the e2e harness (`Config.e2eRateLimitBypass`, local and test
   * runs only). A request that carries it is not rate limited. Unset: every
   * request is.
   */
  e2eRateLimitBypass?: string;
  /**
   * CI credentials and the audit of the routes that take them. Without it
   * those routes answer 503: a call that cannot be audited is not served.
   */
  ci?: CiAuth;
  /**
   * What the deploy gate reads and sets (05 §10.4). Without it the gate
   * routes answer 503.
   */
  deploy?: DeployGate;
  /** The deploy the gate announced, if any (05 §10.4). */
  deployPending?: () =>
    | { expectedAt: Temporal.Instant; expectedDowntime: Temporal.Duration }
    | undefined;
  /** Client error reports and the admin views of them (05 §9.4). */
  errors: ErrorTelemetry;
  /** Base URL of the problem `type` URIs. */
  problemTypeBase: string;
}

/** Facts about a request that handlers and middleware may need. */
export interface ApiContext {
  services: ApiServices;
  requestId: string;
  /** Present for the requests of an authenticated viewer. */
  principal: Principal | null;
  /** Who the rate limiter counts when nobody is signed in: the client address. */
  clientKey: string;
  http: {
    method: string;
    /** Raw `Idempotency-Key` header, or `null`. */
    idempotencyKey: string | null;
    /** SHA-256 of method, path, query and body. `null` for read-only methods. */
    fingerprint: string | null;
    /** The request headers. Read-only. */
    headers: Headers;
  };
  /** Written by the middleware, read by the HTTP edge. */
  state: RequestState;
}

export interface RequestState {
  /** The answer came from the idempotency store. */
  replayed: boolean;
  /** Router path of the matched procedure, such as `server.status`. */
  route: string | null;
  /** The error that made this a 5xx, for logging. */
  internalError: unknown;
  /** `Set-Cookie` values for the response (the web refresh cookie). */
  setCookies: string[];
}
