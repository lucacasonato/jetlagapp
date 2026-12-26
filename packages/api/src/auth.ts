// Sign-in routes: email code, magic link and passkeys (05 §4.2, §5.3).
import { zInstant } from "@jetlag/time";
import { z } from "zod";
import { zDeviceId, zLocale, zSignedIn } from "./account.ts";
import { problemErrors, route } from "./contract.ts";

export const EMAIL_MAX = 254;
export const PASSKEY_NAME_MAX = 50;

export const zEmail = z.email().max(EMAIL_MAX);
export const zEmailCode = z.string().regex(/^\d{6}$/);

/**
 * What a client shows to send a code (SEC-02). Both kinds answer a challenge
 * from `POST /v1/auth/email/challenge`. The web solves the proof of work.
 * Native shells send the token of App Attest (iOS) or Play Integrity
 * (Android) that covers the challenge text.
 */
export const zSendProof = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("pow"),
    challenge: z.string().max(512),
    /** The counter that solves the challenge, in decimal. */
    answer: z.string().max(20),
  }),
  z.object({
    kind: z.literal("attestation"),
    challenge: z.string().max(512),
    platform: z.enum(["ios", "android"]),
    token: z.string().min(1).max(16384),
    /** The App Attest key id. Not used on Android. */
    keyId: z.string().max(256).optional(),
  }),
]);
export type SendProof = z.infer<typeof zSendProof>;

/** WebAuthn JSON from `@simplewebauthn`. The server validates its shape. */
const zWebAuthnJson = z.record(z.string(), z.unknown());

export const emailRoutes = {
  challenge: route({
    method: "POST",
    path: "/v1/auth/email/challenge",
    summary: "Get a challenge to answer before a sign-in code is sent",
    tags: ["auth"],
    // The same for every address. It only binds the challenge to the address.
    policy: { kind: "public", rateLimit: "public.sensitive" },
    noIdempotency: true,
    input: z.object({ email: zEmail }),
    output: z.object({
      /** Opaque. Valid once, for this address, until `expiresAt`. */
      challenge: z.string(),
      /** Leading zero bits that a proof of work needs. */
      difficulty: z.number().int().min(0).max(32),
      expiresAt: zInstant,
    }),
    errors: problemErrors("rate_limit.exceeded", "server.unavailable"),
  }),
  start: route({
    method: "POST",
    path: "/v1/auth/email/start",
    summary: "Send a sign-in code and link to an email address",
    tags: ["auth"],
    // The answer is the same for known and unknown addresses.
    policy: { kind: "public", rateLimit: "public.sensitive" },
    input: z.object({
      email: zEmail,
      purpose: z.enum(["signin"]),
      /** Language of the email and of a new account. */
      locale: zLocale.optional(),
      deviceId: zDeviceId.optional(),
      /** Required: the web answers with a proof of work, native with an attestation. */
      proof: zSendProof.optional(),
    }),
    output: z.object({
      challengeId: z.string(),
      /** When the code stops working. The link lasts five minutes longer. */
      expiresAt: zInstant,
    }),
    errors: problemErrors(
      "auth.proof_required",
      "auth.proof_invalid",
      "auth.sends_paused",
      "rate_limit.exceeded",
      "server.unavailable",
    ),
  }),
  verify: route({
    method: "POST",
    path: "/v1/auth/email/verify",
    summary: "Trade the emailed code or link token for a session",
    tags: ["auth"],
    policy: { kind: "public", rateLimit: "public.sensitive" },
    secretOutput: true,
    input: z.object({
      challengeId: z.string().max(64),
      code: zEmailCode.optional(),
      linkToken: z.string().max(200).optional(),
      deviceId: zDeviceId.optional(),
    }).refine((v) => (v.code === undefined) !== (v.linkToken === undefined), {
      message: "send either code or linkToken",
    }),
    output: zSignedIn,
    errors: problemErrors(
      "auth.code_invalid",
      "auth.code_expired",
      "rate_limit.exceeded",
    ),
  }),
  link: route({
    method: "GET",
    path: "/v1/auth/email/link/{token}",
    summary: "Look up the challenge behind a magic link",
    tags: ["auth"],
    // Reading changes nothing, so mail scanners that open links do no harm.
    // The client confirms, then calls verify with the token.
    policy: { kind: "public", rateLimit: "public.sensitive" },
    input: z.object({ token: z.string().max(200) }),
    output: z.object({ challengeId: z.string() }),
    errors: problemErrors("auth.link_invalid", "rate_limit.exceeded"),
  }),
};

const zPasskeyOptions = z.object({
  challengeId: z.string(),
  options: zWebAuthnJson,
});

export const passkeyRoutes = {
  registerOptions: route({
    method: "POST",
    path: "/v1/auth/passkey/register/options",
    summary: "Options for creating a passkey",
    tags: ["auth"],
    policy: { kind: "user", verified: true, rateLimit: "user.default" },
    output: zPasskeyOptions,
  }),
  register: route({
    method: "POST",
    path: "/v1/auth/passkey/register/verify",
    summary: "Store the passkey that the authenticator created",
    tags: ["auth"],
    policy: { kind: "user", verified: true, rateLimit: "user.default" },
    input: z.object({
      challengeId: z.string().max(64),
      response: zWebAuthnJson,
      name: z.string().trim().max(PASSKEY_NAME_MAX).optional(),
    }),
    output: z.object({
      passkeyId: z.string(),
      name: z.string(),
      createdAt: zInstant,
    }),
    errors: problemErrors("auth.passkey_invalid"),
  }),
  authenticateOptions: route({
    method: "POST",
    path: "/v1/auth/passkey/authenticate/options",
    summary: "Options for signing in with a passkey",
    tags: ["auth"],
    policy: { kind: "public", rateLimit: "public.sensitive" },
    output: zPasskeyOptions,
  }),
  authenticate: route({
    method: "POST",
    path: "/v1/auth/passkey/authenticate/verify",
    summary: "Sign in with the passkey assertion",
    tags: ["auth"],
    policy: { kind: "public", rateLimit: "public.sensitive" },
    secretOutput: true,
    input: z.object({
      challengeId: z.string().max(64),
      response: zWebAuthnJson,
      deviceId: zDeviceId.optional(),
    }),
    output: zSignedIn,
    errors: problemErrors("auth.passkey_invalid"),
  }),
};

/** Output of the step-up routes: until when the session counts as fresh. */
const zStepUp = z.object({ validUntil: zInstant });

/**
 * Re-authentication of a signed-in user (05 §5.4). The ceremonies are the
 * sign-in ones: ask for an email code with `/auth/email/start` or passkey
 * options with `/auth/passkey/authenticate/options`, then send the answer
 * here. The session stays the same. Social sign-in is not a method.
 */
export const stepUpRoutes = {
  email: route({
    method: "POST",
    path: "/v1/auth/step-up/email",
    summary: "Prove a fresh sign-in with the emailed code or link token",
    tags: ["auth"],
    policy: { kind: "user", verified: true, rateLimit: "user.default" },
    // A replayed answer would not renew anything.
    noIdempotency: true,
    input: z.object({
      challengeId: z.string().max(64),
      code: zEmailCode.optional(),
      linkToken: z.string().max(200).optional(),
    }).refine((v) => (v.code === undefined) !== (v.linkToken === undefined), {
      message: "send either code or linkToken",
    }),
    output: zStepUp,
    errors: problemErrors(
      "auth.code_invalid",
      "auth.code_expired",
      "rate_limit.exceeded",
    ),
  }),
  passkey: route({
    method: "POST",
    path: "/v1/auth/step-up/passkey",
    summary: "Prove a fresh sign-in with a passkey of the signed-in account",
    tags: ["auth"],
    policy: { kind: "user", verified: true, rateLimit: "user.default" },
    noIdempotency: true,
    input: z.object({
      challengeId: z.string().max(64),
      response: zWebAuthnJson,
    }),
    output: zStepUp,
    errors: problemErrors("auth.passkey_invalid"),
  }),
};
