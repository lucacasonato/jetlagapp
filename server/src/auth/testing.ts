// Helpers for tests of auth and of the routes that need a signed-in user: a
// database, a fake clock, a logger that keeps its lines, and `signIn`, which
// stands in for the sign-in methods of AUTH-02 and AUTH-03.
import { FakeClock } from "@jetlag/time";
import { openStorage, type Storage } from "../db/open.ts";
import { Logger } from "../log.ts";
import { type Auth, createAuth } from "./mod.ts";
import type { DeviceInfo, IssuedSession } from "./sessions.ts";

export const START = Temporal.Instant.from("2026-12-23T10:00:00Z");

export interface TestAuth {
  storage: Storage;
  clock: FakeClock;
  auth: Auth;
  logger: Logger;
  /** Every log line written so far. */
  logs: string[];
}

export function createTestAuth(): TestAuth {
  const storage = openStorage(":memory:");
  const clock = new FakeClock(START);
  const logs: string[] = [];
  const logger = new Logger({
    clock,
    level: "debug",
    sink: (line) => logs.push(line),
  });
  const auth = createAuth({ db: storage.main, clock, logger });
  return { storage, clock, auth, logger, logs };
}

/** Creates a user and signs them in on a new device. */
export async function signIn(
  test: Pick<TestAuth, "auth">,
  options: {
    userId?: string;
    displayName?: string;
    verified?: boolean;
    device?: Partial<DeviceInfo>;
  } = {},
): Promise<IssuedSession> {
  const userId = options.userId ?? test.auth.accounts.createUser({
    displayName: options.displayName ?? "Ada",
    locale: "en",
    verified: options.verified ?? true,
  });
  return await test.auth.sessions.createSession(userId, {
    platform: "ios",
    ...options.device,
  });
}
