import { type Clock, FakeClock, systemClock } from "@jetlag/time";
import type { Config } from "../config.ts";
import { type BlobStore, FsBlobStore, MemoryBlobStore } from "./blob.ts";
import { type IdentityProvider, StubIdentityProvider } from "./identity.ts";
import { type Mailer, MemoryMailer, SmtpMailer } from "./mailer.ts";
import { type PushProvider, RecordingPushProvider } from "./push.ts";

export * from "./blob.ts";
export * from "./identity.ts";
export * from "./mailer.ts";
export * from "./push.ts";

export interface Drivers {
  clock: Clock;
  blob: BlobStore;
  mailer: Mailer;
  push: PushProvider;
  identity: IdentityProvider;
}

/** The config names a driver that this build doesn't have yet. */
export class DriverNotImplementedError extends Error {
  readonly code = "config.driver_not_implemented";
  constructor(variable: string, value: string) {
    super(`${variable}=${value} is valid but has no implementation yet`);
    this.name = "DriverNotImplementedError";
  }
}

export function createClock(config: Config): Clock {
  return config.drivers.clock === "sim"
    ? new FakeClock(systemClock.now())
    : systemClock;
}

/**
 * Builds the drivers the config names. Production drivers are later tasks and
 * throw `DriverNotImplementedError` until then.
 */
export function createDrivers(config: Config, clock: Clock): Drivers {
  const now = () => clock.now();
  const { drivers } = config;
  return {
    clock,
    blob: pick<BlobStore>("BLOB", drivers.blob, {
      memory: () => new MemoryBlobStore(),
      fs: () => new FsBlobStore(config.blobDir),
    }),
    mailer: pick<Mailer>("MAIL", drivers.mail, {
      memory: () => new MemoryMailer(now),
      mailpit: () => new SmtpMailer({ ...config.smtp, now }),
    }),
    push: pick("PUSH", drivers.push, {
      local: () => new RecordingPushProvider(now),
    }),
    identity: pick("IDP", drivers.idp, {
      dev: () => new StubIdentityProvider(),
    }),
  };
}

function pick<T>(
  variable: string,
  value: string,
  factories: Record<string, () => T>,
): T {
  const factory = factories[value];
  if (!factory) throw new DriverNotImplementedError(variable, value);
  return factory();
}
