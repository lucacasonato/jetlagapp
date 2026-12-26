// Sign in with Apple and Google on this device (05 §5.3, §17.4). Whatever runs
// the provider's sheet, the result is an ID token that the api checks against
// a nonce it issued. Apple's `authorizationCode` goes along: the server trades
// it for a refresh token that it needs to revoke on account deletion.
//
// - The shells: `bridge.auth.signInWithApple` and `signInWithGoogle`.
//   TODO(NAT-06): no shell reports `auth.apple.v1` or `auth.google.v1` yet.
// - The dev issuer (local and staging): a full-page trip to its account
//   chooser, which comes back to `/auth/social/callback` with the token in the
//   URL fragment.
// - Google on the web: the same trip to Google's own endpoint (the OpenID
//   Connect implicit flow, which needs no script).
// - Apple on the web: Apple's JS script and its popup, because the redirect
//   flow only returns the email address with `form_post`.
import type { JetlagBridge } from "@jetlag/bridge";
import type { SocialConfig } from "../config.ts";

export type SocialProviderId = "apple" | "google";

export interface SocialCredential {
  idToken: string;
  /** Apple only. */
  authorizationCode?: string;
  /** Apple only gives the name to the app, once. */
  displayName?: string;
}

export interface SocialDriver {
  /** The providers this device can offer. */
  providers(): readonly SocialProviderId[];
  /**
   * Starts a sign-in. `nonce` is what the server issued and `nonceHash` its
   * SHA-256 as lower-case hex, which the provider signs into the token.
   * `"redirected"`: the page is leaving for the provider and the callback
   * screen finishes the sign-in.
   */
  start(
    provider: SocialProviderId,
    nonce: string,
    nonceHash: string,
  ): Promise<SocialCredential | "redirected">;
}

/** The provider's sheet was closed without a choice. */
export class SocialCancelled extends Error {
  constructor() {
    super("cancelled");
    this.name = "SocialCancelled";
  }
}

/** SHA-256 of `text` as lower-case hex (what Apple and Google put in `nonce`). */
export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return [...new Uint8Array(digest)].map((byte) =>
    byte.toString(16).padStart(2, "0")
  ).join("");
}

// --- The trip to a provider and back -------------------------------------

const PENDING_KEY = "jl.social";
/** How long a trip to a provider may take before its record is stale. */
export const PENDING_TTL = Temporal.Duration.from({ minutes: 15 });

export interface PendingSocial {
  provider: SocialProviderId;
  /** The server's nonce, as issued. */
  nonce: string;
  /** Ties the callback to this tab's request. */
  state: string;
  startedAt: string;
}

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function savePending(
  pending: PendingSocial,
  store: Store | undefined,
): void {
  try {
    store?.setItem(PENDING_KEY, JSON.stringify(pending));
  } catch {
    // Without storage the callback cannot finish: it shows the error state.
  }
}

/** The record of the trip, removed. `undefined` when none or stale. */
export function takePending(
  now: Temporal.Instant,
  store: Store | undefined,
): PendingSocial | undefined {
  try {
    const text = store?.getItem(PENDING_KEY);
    store?.removeItem(PENDING_KEY);
    if (text === null || text === undefined) return undefined;
    const value = JSON.parse(text) as Partial<PendingSocial> | null;
    if (
      value === null || typeof value !== "object" ||
      (value.provider !== "apple" && value.provider !== "google") ||
      typeof value.nonce !== "string" || typeof value.state !== "string" ||
      typeof value.startedAt !== "string"
    ) return undefined;
    const expires = Temporal.Instant.from(value.startedAt).add(PENDING_TTL);
    if (Temporal.Instant.compare(now, expires) > 0) return undefined;
    return value as PendingSocial;
  } catch {
    return undefined;
  }
}

export interface CallbackResult {
  idToken: string;
  state: string;
  authorizationCode?: string;
}

/** Reads `#id_token=…&state=…&code=…` of the callback URL. */
export function parseCallbackFragment(
  hash: string,
): CallbackResult | undefined {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const idToken = params.get("id_token");
  const state = params.get("state");
  if (idToken === null || idToken === "" || state === null || state === "") {
    return undefined;
  }
  const code = params.get("code");
  return {
    idToken,
    state,
    ...(code === null || code === "" ? {} : { authorizationCode: code }),
  };
}

/** The URL of the account chooser or consent page for a trip. */
export function authorizeUrl(
  provider: SocialProviderId,
  config: SocialConfig,
  options: { nonceHash: string; state: string; redirectUri: string },
): string | undefined {
  if (config.devIssuerUrl !== undefined) {
    const url = new URL(`${config.devIssuerUrl}/${provider}/authorize`);
    url.searchParams.set("nonce", options.nonceHash);
    url.searchParams.set("state", options.state);
    url.searchParams.set("redirect_uri", options.redirectUri);
    return url.toString();
  }
  if (provider === "google" && config.googleClientId !== undefined) {
    const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    url.searchParams.set("client_id", config.googleClientId);
    url.searchParams.set("redirect_uri", options.redirectUri);
    url.searchParams.set("response_type", "id_token");
    url.searchParams.set("scope", "openid email profile");
    url.searchParams.set("nonce", options.nonceHash);
    url.searchParams.set("state", options.state);
    url.searchParams.set("prompt", "select_account");
    return url.toString();
  }
  return undefined;
}

export interface WebSocialDeps {
  config: SocialConfig;
  /** `https://app/auth/social/callback`. */
  redirectUri: string;
  storage: Store | undefined;
  /** Leaves the page for `url`. */
  navigate: (url: string) => void;
  now: () => Temporal.Instant;
  randomState: () => string;
  /** Apple's script. Replaceable in tests. */
  apple?: AppleJs;
}

/** What the page needs of Apple's `AppleID.auth`. */
export interface AppleJs {
  signIn(options: {
    clientId: string;
    redirectUri: string;
    state: string;
    nonceHash: string;
  }): Promise<{ idToken: string; code?: string; displayName?: string }>;
}

export function webSocial(deps: WebSocialDeps): SocialDriver {
  const { config } = deps;
  const dev = config.devIssuerUrl !== undefined;
  const available = (provider: SocialProviderId): boolean =>
    dev ||
    (provider === "apple"
      ? config.appleClientId !== undefined
      : config.googleClientId !== undefined);
  return {
    providers: () => (["apple", "google"] as const).filter((p) => available(p)),
    async start(provider, nonce, nonceHash) {
      const state = deps.randomState();
      if (!dev && provider === "apple") {
        const clientId = config.appleClientId;
        if (clientId === undefined) throw new Error("apple not configured");
        const apple = deps.apple ?? appleJs;
        const result = await apple.signIn({
          clientId,
          redirectUri: deps.redirectUri,
          state,
          nonceHash,
        });
        return {
          idToken: result.idToken,
          ...(result.code === undefined
            ? {}
            : { authorizationCode: result.code }),
          ...(result.displayName === undefined
            ? {}
            : { displayName: result.displayName }),
        };
      }
      const url = authorizeUrl(provider, config, {
        nonceHash,
        state,
        redirectUri: deps.redirectUri,
      });
      if (url === undefined) throw new Error(`${provider} not configured`);
      savePending({
        provider,
        nonce,
        state,
        startedAt: deps.now().toString(),
      }, deps.storage);
      deps.navigate(url);
      return "redirected";
    },
  };
}

/** The shells' native sheets (05 §5.3). */
export function bridgeSocial(bridge: JetlagBridge): SocialDriver {
  return {
    providers: () => [
      ...(bridge.capabilities.has("auth.apple.v1") ? ["apple" as const] : []),
      ...(bridge.capabilities.has("auth.google.v1") ? ["google" as const] : []),
    ],
    async start(provider, _nonce, nonceHash) {
      if (provider === "apple") {
        const result = await bridge.auth.signInWithApple(nonceHash);
        const name = [result.fullName?.givenName, result.fullName?.familyName]
          .filter((part): part is string => part !== undefined && part !== "")
          .join(" ");
        return {
          idToken: result.idToken,
          authorizationCode: result.authorizationCode,
          ...(name === "" ? {} : { displayName: name }),
        };
      }
      const result = await bridge.auth.signInWithGoogle(nonceHash);
      return { idToken: result.idToken };
    },
  };
}

/** The shell's sheets when it has them, the web flows otherwise. */
export function socialFor(
  bridge: JetlagBridge,
  web: SocialDriver,
): SocialDriver {
  const native = bridgeSocial(bridge);
  return native.providers().length > 0 ? native : web;
}

// --- Sign in with Apple JS -----------------------------------------------

const APPLE_SCRIPT =
  "https://appleid.cdn-apple.com/appleauth/static/jsapi/appleid/1/en_US/appleid.auth.js";

interface AppleIdGlobal {
  auth: {
    init(options: Record<string, unknown>): void;
    signIn(): Promise<{
      authorization: { code?: string; id_token: string; state?: string };
      user?: { name?: { firstName?: string; lastName?: string } };
    }>;
  };
}

let appleScript: Promise<void> | undefined;

function loadAppleScript(): Promise<void> {
  appleScript ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = APPLE_SCRIPT;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      appleScript = undefined;
      reject(new Error("apple script"));
    };
    document.head.append(script);
  });
  return appleScript;
}

const appleJs: AppleJs = {
  async signIn(options) {
    await loadAppleScript();
    const apple = (globalThis as { AppleID?: AppleIdGlobal }).AppleID;
    if (apple === undefined) throw new Error("apple script");
    apple.auth.init({
      clientId: options.clientId,
      scope: "name email",
      redirectURI: options.redirectUri,
      state: options.state,
      nonce: options.nonceHash,
      usePopup: true,
    });
    try {
      const result = await apple.auth.signIn();
      const name = [
        result.user?.name?.firstName,
        result.user?.name?.lastName,
      ].filter((part): part is string => part !== undefined && part !== "")
        .join(" ");
      return {
        idToken: result.authorization.id_token,
        ...(result.authorization.code === undefined
          ? {}
          : { code: result.authorization.code }),
        ...(name === "" ? {} : { displayName: name }),
      };
    } catch (error) {
      const code = (error as { error?: unknown } | null)?.error;
      if (
        code === "popup_closed_by_user" || code === "user_cancelled_authorize"
      ) {
        throw new SocialCancelled();
      }
      throw error;
    }
  },
};
