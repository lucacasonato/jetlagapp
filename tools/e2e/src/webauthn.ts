// WebAuthn virtual authenticator for Playwright (05 §17.3, §11.4).
//
// It uses the DevTools protocol, so only Chromium has it. WebKit and Firefox
// have no equivalent in Playwright; passkey flows run in the Chromium project
// only.
//
// Simulators and emulators: native passkeys can't run against `localhost`
// (they need an associated domain and Digital Asset Links on a public host,
// 05 §17.3), so nothing is virtualised there. The native shells sign in with
// an email code or the dev sign-in entry, and native passkeys are tested on
// staging.
import type { CDPSession, Page } from "@playwright/test";

export interface VirtualCredential {
  credentialId: string;
  rpId?: string;
  isResidentCredential: boolean;
  signCount: number;
  userHandle?: string;
}

export class VirtualAuthenticator {
  readonly #session: CDPSession;
  readonly #id: string;

  private constructor(session: CDPSession, id: string) {
    this.#session = session;
    this.#id = id;
  }

  /**
   * Adds a platform authenticator that holds resident keys, verifies the user
   * and answers every prompt at once, like a phone with Face ID.
   */
  static async attach(
    page: Page,
    options: { userVerified?: boolean } = {},
  ): Promise<VirtualAuthenticator> {
    if (page.context().browser()?.browserType().name() !== "chromium") {
      throw new Error("The virtual authenticator needs Chromium");
    }
    const session = await page.context().newCDPSession(page);
    await session.send("WebAuthn.enable");
    const { authenticatorId } = await session.send(
      "WebAuthn.addVirtualAuthenticator",
      {
        options: {
          protocol: "ctap2",
          transport: "internal",
          hasResidentKey: true,
          hasUserVerification: true,
          isUserVerified: options.userVerified ?? true,
          automaticPresenceSimulation: true,
        },
      },
    );
    return new VirtualAuthenticator(session, authenticatorId);
  }

  async credentials(): Promise<VirtualCredential[]> {
    const { credentials } = await this.#session.send(
      "WebAuthn.getCredentials",
      { authenticatorId: this.#id },
    );
    return credentials;
  }

  /** Makes the next user verification fail or pass (a wrong or right face). */
  async setUserVerified(verified: boolean): Promise<void> {
    await this.#session.send("WebAuthn.setUserVerified", {
      authenticatorId: this.#id,
      isUserVerified: verified,
    });
  }

  async dispose(): Promise<void> {
    await this.#session.send("WebAuthn.removeVirtualAuthenticator", {
      authenticatorId: this.#id,
    });
    await this.#session.send("WebAuthn.disable");
    await this.#session.detach();
  }
}
