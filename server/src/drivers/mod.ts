import { type Clock, FakeClock, systemClock } from "@jetlag/time";
import { type Config, ConfigError } from "../config.ts";
import { type BlobStore, FsBlobStore, MemoryBlobStore } from "./blob.ts";
import { S3BlobStore } from "./s3-blob.ts";
import { S3ObjectStorage } from "./s3.ts";
import type { IdentityProvider } from "./identity.ts";
import { devAppleClient, devIssuerConfigs } from "./identity-dev.ts";
import {
  APPLE_ISSUER,
  GOOGLE_ISSUER,
  JoseIdentityProvider,
} from "./identity-jose.ts";
import {
  type AttestationVerifier,
  DevAttestationVerifier,
  rejectingAttestationVerifier,
} from "../auth/attestation.ts";
import { KeyedHasher } from "../auth/keyed.ts";
import type { Logger } from "../log.ts";
import { type Mailer, MemoryMailer, SmtpMailer } from "./mailer.ts";
import { BrevoMailer } from "./mailer-brevo.ts";
import { type PushProvider, RecordingPushProvider } from "./push.ts";
import { ApnsPushProvider } from "./push-apns.ts";
import { FcmPushProvider } from "./push-fcm.ts";
import { denoCommandRunner, LocalPushProvider } from "./push-local.ts";
import { RoutingPushProvider } from "./push-router.ts";
import { WebPushProvider } from "./push-web.ts";

export * from "./blob.ts";
export * from "./identity.ts";
export * from "./identity-dev.ts";
export * from "./identity-jose.ts";
export * from "./mailer.ts";
export * from "./mailer-brevo.ts";
export * from "./push.ts";
export * from "./push-apns.ts";
export * from "./push-fcm.ts";
export * from "./push-local.ts";
export * from "./push-router.ts";
export * from "./push-web.ts";
export * from "./s3-blob.ts";

export interface Drivers {
  clock: Clock;
  blob: BlobStore;
  mailer: Mailer;
  push: PushProvider;
  identity: IdentityProvider;
  /** Checks App Attest and Play Integrity tokens on native email sends. */
  attestation: AttestationVerifier;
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
export function createDrivers(
  config: Config,
  clock: Clock,
  logger?: Logger,
): Drivers {
  const now = () => clock.now();
  const { drivers } = config;
  return {
    clock,
    blob: pick<BlobStore>("BLOB", drivers.blob, {
      memory: () => new MemoryBlobStore(),
      fs: () => new FsBlobStore(config.blobDir),
      s3: () => createS3BlobStore(config, clock),
    }),
    mailer: pick<Mailer>("MAIL", drivers.mail, {
      memory: () => new MemoryMailer(now),
      mailpit: () =>
        new SmtpMailer({
          ...config.smtp,
          now,
          ...(config.mailFrom !== undefined && { from: config.mailFrom }),
        }),
      brevo: () => createBrevoMailer(config, logger),
    }),
    push: pick("PUSH", drivers.push, {
      // Tests must not start `xcrun` or `adb`.
      local: () =>
        config.appEnv === "test"
          ? new RecordingPushProvider(now)
          : new LocalPushProvider({ now, run: denoCommandRunner }),
      sandbox: () => createPushProvider(config, now, logger),
      real: () => createPushProvider(config, now, logger),
    }),
    identity: createIdentityProvider(config, clock),
    attestation: createAttestationVerifier(config),
  };
}

/**
 * Local and test runs accept the dev token. Anywhere else the verifier
 * refuses everything until the real ones exist (native clients send a proof of
 * work meanwhile). `config.attestation` holds the credentials they will use.
 * TODO(SEC-02b): App Attest and Play Integrity verifiers.
 */
export function createAttestationVerifier(config: Config): AttestationVerifier {
  return config.appEnv === "local" || config.appEnv === "test"
    ? new DevAttestationVerifier()
    : rejectingAttestationVerifier;
}

/**
 * Verifies Apple and Google ID tokens. `IDP=real` trusts the providers
 * themselves. `IDP=dev` trusts the dev issuer, and only with `APP_ENV=local`
 * or `test`: anywhere else it trusts nothing, so every sign-in is unavailable.
 */
export function createIdentityProvider(
  config: Config,
  clock: Clock,
): IdentityProvider {
  const { identity } = config;
  return pick<IdentityProvider>("IDP", config.drivers.idp, {
    real: () =>
      new JoseIdentityProvider({
        clock,
        providers: {
          apple: { ...APPLE_ISSUER, audiences: identity.apple },
          google: { ...GOOGLE_ISSUER, audiences: identity.google },
        },
        ...(identity.appleSignIn && { apple: identity.appleSignIn }),
      }),
    dev: () => {
      const trusted = config.appEnv === "local" || config.appEnv === "test";
      return new JoseIdentityProvider({
        clock,
        providers: trusted ? devIssuerConfigs(identity.devIssuerUrl) : {},
        ...(trusted && { apple: devAppleClient(identity.devIssuerUrl) }),
      });
    },
  });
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

/**
 * APNs, FCM and Web Push from the credentials in the config. A provider is
 * built only when its credentials are set (`parseConfig` refuses a partly set
 * group). A platform without one is disabled: the server logs one warning for
 * it and its pushes are skipped. `sandbox` sends APNs to the sandbox host.
 */
export function createPushProvider(
  config: Config,
  now: () => Temporal.Instant,
  logger?: Logger,
): PushProvider {
  const { apns, fcm, vapid } = config.push;
  const disabled = (platform: string, variables: string[]) =>
    logger?.warn("push.provider_disabled", { platform, variables });
  if (!apns) disabled("ios", ["APNS_KEY", "APNS_KEY_ID", "APNS_TEAM_ID"]);
  if (!fcm) disabled("android", ["FCM_SERVICE_ACCOUNT"]);
  if (!vapid) {
    disabled("web", ["VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT"]);
  }
  return new RoutingPushProvider({
    ...(apns && {
      ios: new ApnsPushProvider({
        config: apns,
        now,
        defaultEnvironment: config.drivers.push === "real"
          ? "production"
          : "sandbox",
      }),
    }),
    ...(fcm && { android: new FcmPushProvider({ config: fcm, now }) }),
    ...(vapid && { web: new WebPushProvider({ config: vapid, now }) }),
  });
}

/**
 * `MAIL=brevo`. Logged recipients are keyed hashes: with the sign-in key
 * when the server has one, else a key that lives as long as the process.
 */
export function createBrevoMailer(
  config: Config,
  logger?: Logger,
): BrevoMailer {
  if (config.brevo === undefined) {
    throw new ConfigError([{
      code: "config.invalid",
      variable: "BREVO_API_KEY",
      message: "required when MAIL=brevo",
    }]);
  }
  const hasher = new KeyedHasher(
    config.auth?.secret ?? crypto.randomUUID() + crypto.randomUUID(),
  );
  return new BrevoMailer({
    config: config.brevo,
    ...(logger && { logger }),
    hashAddress: async (address) =>
      (await hasher.hex("mail.addr", address.toLowerCase())).slice(0, 16),
  });
}

/** `BLOB=s3`: the general blob store, in the bucket of the `S3_*` variables. */
export function createS3BlobStore(config: Config, clock: Clock): S3BlobStore {
  const { s3 } = config;
  if (s3 === undefined) {
    throw new ConfigError(
      ["S3_ENDPOINT", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"].map((
        variable,
      ) => ({
        code: "config.invalid" as const,
        variable,
        message: "required when BLOB=s3",
      })),
    );
  }
  const { caFile, ...rest } = s3;
  return new S3BlobStore(
    new S3ObjectStorage({
      ...rest,
      ...(caFile === undefined
        ? {}
        : { caCert: Deno.readTextFileSync(caFile) }),
    }, clock),
  );
}
