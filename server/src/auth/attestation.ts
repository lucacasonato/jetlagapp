// Device attestation for email sends from the native apps (SEC-02, 05 §13 A3).
// App Attest (iOS) and Play Integrity (Android) tell the server that the call
// comes from the real app on a real device. The token has to cover the
// challenge text of `POST /v1/auth/email/challenge`: on iOS it is the client
// data hash of the assertion, on Android the integrity request's nonce.
//
// The real verifiers need credentials from the product owner (Apple team and
// bundle ids, a Google Cloud project with the Play Integrity API). Until then
// production runs the rejecting verifier, and native clients send the proof
// of work that the web sends.
// TODO(SEC-02b): the App Attest and Play Integrity verifiers.

import { devAttestationToken } from "@jetlag/api";

export type AttestationPlatform = "ios" | "android";

export interface AttestationInput {
  platform: AttestationPlatform;
  /** Opaque to the guard: the attestation or integrity token. */
  token: string;
  /** App Attest key id. Absent on Android. */
  keyId?: string | undefined;
  /** The challenge the token has to cover. */
  challenge: string;
}

export interface AttestationVerifier {
  /** `true` only for a token that is valid and covers `challenge`. Never throws for a bad token. */
  verify(input: AttestationInput): Promise<boolean>;
}

/** Refuses everything. The default wherever no verifier is configured. */
export const rejectingAttestationVerifier: AttestationVerifier = {
  verify: () => Promise.resolve(false),
};

export { devAttestationToken };

/**
 * A stand-in for local runs and tests (`APP_ENV=local|test`): accepts the
 * token of `devAttestationToken` for the same platform and challenge.
 */
export class DevAttestationVerifier implements AttestationVerifier {
  verify(input: AttestationInput): Promise<boolean> {
    return Promise.resolve(
      input.token === devAttestationToken(input.platform, input.challenge),
    );
  }
}
