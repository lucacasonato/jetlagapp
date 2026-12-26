// Helpers for tests of auth and of the routes that need a signed-in user: a
// database, a fake clock, a logger that keeps its lines, and `signIn`, which
// stands in for the sign-in methods of AUTH-02 and AUTH-03.
import { FakeClock } from "@jetlag/time";
import { type AuthConfig, DEV_AUTH } from "../config.ts";
import { openStorage, type Storage } from "../db/open.ts";
import type { IdentityProvider } from "../drivers/identity.ts";
import { MemoryMailer } from "../drivers/mailer.ts";
import { DevAttestationVerifier } from "./attestation.ts";
import { Logger } from "../log.ts";
import { type Auth, createAuth, type SignInOptions } from "./mod.ts";
import type { StepUpMethod } from "@jetlag/api";
import type { DeviceInfo, IssuedSession } from "./sessions.ts";

/** Two keys, so tests can rotate. Not secret. */
export const TEST_PEPPERS = {
  keys: {
    k1: "dGVzdC1wZXBwZXItb25lLXRlc3QtcGVwcGVyLW9uZS0wMDAwMDA",
    k2: "dGVzdC1wZXBwZXItdHdvLXRlc3QtcGVwcGVyLXR3by0wMDAwMDA",
  },
  current: "k1",
};

export const START = Temporal.Instant.from("2026-12-23T10:00:00Z");

export interface TestAuth {
  storage: Storage;
  clock: FakeClock;
  auth: Auth;
  logger: Logger;
  /** Every log line written so far. */
  logs: string[];
  /** Keeps the emails that sign-in sends. */
  mailer: MemoryMailer;
}

export function createTestAuth(
  options: {
    policyLimits?: SignInOptions["policyLimits"];
    identity?: (clock: FakeClock) => IdentityProvider;
    /** Replaces `DEV_AUTH`, for tests of the send guard's settings. */
    config?: AuthConfig;
    attestation?: SignInOptions["attestation"];
  } = {},
): TestAuth {
  const storage = openStorage(":memory:");
  const clock = new FakeClock(START);
  const logs: string[] = [];
  const logger = new Logger({
    clock,
    level: "debug",
    sink: (line) => logs.push(line),
  });
  const mailer = new MemoryMailer(() => clock.now());
  const auth = createAuth({
    db: storage.main,
    clock,
    logger,
    unlock: TEST_PEPPERS,
    signIn: {
      mailer,
      config: options.config ?? DEV_AUTH,
      attestation: options.attestation ?? new DevAttestationVerifier(),
      // Tests of other routes fire many requests at one frozen instant.
      policyLimits: options.policyLimits ?? "off",
    },
    ...(options.identity === undefined
      ? {}
      : { identity: options.identity(clock) }),
  });
  return { storage, clock, auth, logger, logs, mailer };
}

/**
 * Creates a user and signs them in on a new device. Like the email and
 * passkey sign-ins, the session counts as freshly authenticated unless
 * `strongAuth` is `null` (social sign-in).
 */
export async function signIn(
  test: Pick<TestAuth, "auth">,
  options: {
    userId?: string;
    displayName?: string;
    verified?: boolean;
    device?: Partial<DeviceInfo>;
    strongAuth?: StepUpMethod | null;
  } = {},
): Promise<IssuedSession> {
  const userId = options.userId ?? test.auth.accounts.createUser({
    displayName: options.displayName ?? "Ada",
    locale: "en",
    verified: options.verified ?? true,
  });
  return await test.auth.sessions.createSession(
    userId,
    { platform: "ios", ...options.device },
    {},
    options.strongAuth === null ? undefined : options.strongAuth ?? "email",
  );
}
