// TODO(CLI-01): goes away with the placeholder. A check of the sign-in bridge
// (NAT-06): the buttons call `bridge.auth` and send the answer to the api, the
// way the sign-in screen does. In debug builds with the dev issuer (05 §17.4)
// the Apple and Google buttons open its account chooser. Built in with
// `JETLAG_AUTH_CHECK=1` (the local api) or `JETLAG_AUTH_CHECK=<api url>`.
// Every result is a line of text that a flow or a hand check reads.
import type { JetlagBridge } from "@jetlag/bridge";

interface SignedIn {
  accessToken: string;
  hasPasskey: boolean;
  isNewUser: boolean;
  emailVerified?: boolean;
}

const hex = (bytes: ArrayBuffer): string =>
  [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join(
    "",
  );

/** The server accepts only UUIDv7 idempotency keys (the app's client has the same helper). */
function uuidv7(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let ms = Date.now();
  for (let i = 5; i >= 0; i--) {
    bytes[i] = ms % 256;
    ms = Math.floor(ms / 256);
  }
  bytes[6] = (bytes[6]! & 0x0f) | 0x70;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const h = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${
    h.slice(16, 20)
  }-${h.slice(20)}`;
}

export async function runAuthCheck(
  bridge: JetlagBridge,
  base: string,
  say: (line: string) => void,
): Promise<void> {
  const hello = await bridge.hello();
  const client =
    `${hello.platform}/1 (bridge ${hello.bridgeVersion.major}.${hello.bridgeVersion.minor})`;
  let session: SignedIn | null = null;

  async function api<T>(
    path: string,
    body?: unknown,
    token?: string,
  ): Promise<T> {
    const response = await fetch(`${base}${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-client": client,
        "idempotency-key": uuidv7(),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body ?? {}),
    });
    const json = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(`${path} ${response.status} ${JSON.stringify(json)}`);
    }
    return json as T;
  }

  const result = document.createElement("p");
  result.id = "auth-result";
  result.textContent = `auth capabilities ${
    ["auth.passkey.v1", "auth.apple.v1", "auth.google.v1"].filter((c) =>
      bridge.capabilities.has(c)
    ).join(",")
  }`;
  const show = (text: string) => {
    result.textContent = text;
    say(text);
  };

  /**
   * When the page can't reach the api (the Android WebView blocks `http://`
   * from its `https://localhost` page), the bridge call still runs against a
   * nonce made here, and the token's claims are checked instead of the server.
   */
  function bridgeOnly(
    provider: string,
    hash: string,
    idToken: string,
  ): void {
    const b64 = idToken.split(".")[1]!.replaceAll("-", "+").replaceAll(
      "_",
      "/",
    );
    const claims = JSON.parse(atob(b64)) as { sub?: string; nonce?: string };
    show(
      `auth ${provider} bridge-only ok sub=${claims.sub} nonceMatches=${
        claims.nonce === hash
      }`,
    );
  }

  async function social(provider: "apple" | "google"): Promise<void> {
    let nonce: string;
    let online = true;
    try {
      nonce = (await api<{ nonce: string }>("/v1/auth/social/nonce")).nonce;
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
      online = false;
      nonce = hex(crypto.getRandomValues(new Uint8Array(32)).buffer);
    }
    // The provider puts this into the ID token, which the server compares
    // with the hash of the nonce it issued.
    const hash = hex(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(nonce)),
    );
    if (provider === "apple") {
      const apple = await bridge.auth.signInWithApple(hash);
      if (!online) {
        return bridgeOnly("apple", hash, apple.idToken);
      }
      const signedIn = await api<SignedIn>("/v1/auth/apple", {
        idToken: apple.idToken,
        nonce,
        authorizationCode: apple.authorizationCode,
        ...(apple.fullName
          ? {
            displayName: [apple.fullName.givenName, apple.fullName.familyName]
              .filter(Boolean).join(" "),
          }
          : {}),
      });
      session = signedIn;
      show(
        `auth apple ok new=${signedIn.isNewUser} emailVerified=${signedIn.emailVerified} code=${
          apple.authorizationCode.length > 0
        }`,
      );
    } else {
      const google = await bridge.auth.signInWithGoogle(hash);
      if (!online) {
        return bridgeOnly("google", hash, google.idToken);
      }
      const signedIn = await api<SignedIn>("/v1/auth/google", {
        idToken: google.idToken,
        nonce,
      });
      session = signedIn;
      show(
        `auth google ok new=${signedIn.isNewUser} emailVerified=${signedIn.emailVerified}`,
      );
    }
  }

  async function passkeyCreate(): Promise<void> {
    if (!session) throw new Error("sign in first");
    const { challengeId, options } = await api<
      { challengeId: string; options: Record<string, unknown> }
    >("/v1/auth/passkey/register/options", undefined, session.accessToken);
    const response = await bridge.auth.passkeyCreate(options);
    await api("/v1/auth/passkey/register/verify", {
      challengeId,
      response,
    }, session.accessToken);
    show("auth passkey created");
  }

  async function passkeyGet(): Promise<void> {
    let challengeId = "";
    let options: Record<string, unknown>;
    try {
      ({ challengeId, options } = await api<
        { challengeId: string; options: Record<string, unknown> }
      >("/v1/auth/passkey/authenticate/options"));
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
      // No api (see `bridgeOnly`): ask the platform with made-up options.
      options = {
        rpId: "jetlag.example",
        challenge: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
        userVerification: "preferred",
        allowCredentials: [],
      };
      await bridge.auth.passkeyGet(options, "modal");
      return show("auth passkey bridge-only ok");
    }
    const response = await bridge.auth.passkeyGet(options, "modal");
    const signedIn = await api<SignedIn>(
      "/v1/auth/passkey/authenticate/verify",
      {
        challengeId,
        response,
      },
    );
    session = signedIn;
    show(`auth passkey signed in new=${signedIn.isNewUser}`);
  }

  const actions: [string, string, () => Promise<void>][] = [
    ["auth-apple", "Continue with Apple", () => social("apple")],
    ["auth-google", "Continue with Google", () => social("google")],
    ["auth-passkey-create", "Create a passkey", passkeyCreate],
    ["auth-passkey-get", "Sign in with a passkey", passkeyGet],
  ];
  const box = document.createElement("div");
  for (const [id, label, run] of actions) {
    const button = document.createElement("button");
    button.id = id;
    button.textContent = label;
    button.style.cssText =
      "display:block;margin:8px 0;padding:10px;font:inherit";
    button.addEventListener("click", () => {
      show(`auth ${id} started`);
      run().catch((error) => {
        const code = (error as { code?: string }).code;
        show(
          `auth ${id} failed${code ? ` code=${code}` : ""}: ${
            (error as Error).message
          }`,
        );
      });
    });
    box.append(button);
  }
  document.body.prepend(box, result);
  say(result.textContent!);
}
