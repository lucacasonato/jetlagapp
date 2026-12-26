# Email send abuse controls (SEC-02)

05 §13 A3, security review F-06. A sign-in code costs money and can be used to
spam a third party, so `POST /v1/auth/email/start` needs three things beyond the
per-address, per-network and per-device limits of AUTH-02.

## The flow

1. The client calls `POST /v1/auth/email/challenge` with the address. The answer
   is `{ challenge, difficulty, expiresAt }` and is the same for known and
   unknown addresses. The challenge is a signed token (HMAC over a random nonce,
   an expiry and the difficulty, keyed with the address hash), valid for two
   minutes, for that address only, once.
2. The client answers it in `proof` on `auth/email/start`:
   - Any client: `{ kind: "pow", challenge, answer }`. `answer` is a counter so
     that `SHA-256(SHA-256(challenge) || counter as 8 bytes, big endian)` starts
     with `difficulty` zero bits (`packages/api/src/pow.ts`). The web app solves
     it in a Web Worker (`packages/client/src/email-proof.ts`,
     `apps/web/src/lib/controllers/sign-in.ts`). The native shells run the same
     web app, so they send the same proof.
   - iOS and Android, later:
     `{ kind: "attestation", challenge, platform,
     token, keyId? }`. The
     token has to cover the challenge text. The server checks it with an
     `AttestationVerifier` (`server/src/auth/attestation.ts`). It has to come
     from the platform of `X-Client`.
3. A missing proof answers `auth.proof_required`. A wrong, expired, replayed or
   differently-addressed one, or an attestation from another platform than the
   client's, answers `auth.proof_invalid`. A proof is spent together with the
   send limits in one step, so a send that a limit refuses keeps its proof, and
   two sends cannot use one proof.
4. The global circuit breaker (below) can still refuse with `auth.sends_paused`
   (503, `params.retryAfter` in seconds).

The proof of work only slows a script down. The breaker is what caps the cost.

## Circuit breaker

Sends are counted across all addresses in `rate_events` (bucket `sendglobal`).
When `EMAIL_BREAKER_MAX` sends happened inside `EMAIL_BREAKER_WINDOW_MINUTES`,
the next send trips the breaker: it is refused, sends stay refused for
`EMAIL_BREAKER_COOLDOWN_MINUTES`, and the count starts at zero afterwards. The
state lives in SQLite, so a restart keeps it open. Only mails that went out
count, not refused attempts.

**The alert** is a log line at level `error`: `auth.send_breaker_open` (`count`,
`max`, `window`, `cooldown`), plus an `email.breaker_tripped` row in
`security_audit`. Query it with
`logs{service=api @event=auth.send_breaker_open}` and page on it from the log
monitor (`deploy/railway/observability.md`). No address is logged. To close the
breaker early, delete its rows:
`DELETE FROM rate_events WHERE bucket IN ('sendbreaker', 'sendglobal')`.

## Variables

| Variable                         | Default                        | Meaning                                                |
| -------------------------------- | ------------------------------ | ------------------------------------------------------ |
| `EMAIL_POW_BITS`                 | 17 (10 for `local` and `test`) | Leading zero bits, 0 to 28. Each bit doubles the work. |
| `EMAIL_POW_TTL_SECONDS`          | 120                            | How long a challenge can be answered, 10 to 600.       |
| `EMAIL_BREAKER_MAX`              | 600                            | Sends in the window that trip the breaker.             |
| `EMAIL_BREAKER_WINDOW_MINUTES`   | 60                             | Counting window, up to 1440.                           |
| `EMAIL_BREAKER_COOLDOWN_MINUTES` | 30                             | How long sends stay refused, up to 1440.               |

17 bits is about 130,000 hashes on average: 0.1 to 0.2 s on a laptop and about
half a second in a worker on a mid-range phone (the single-block loop in
`pow.ts` runs near 1.5 million hashes per second in Node on an M-series Mac).
Pick `EMAIL_BREAKER_MAX` from real traffic: it should sit well above the busiest
legitimate hour (a game starting with many new players) and well below what the
email provider bills for.

## Native attestation (product owner, SEC-02b)

Until the real verifiers exist, native clients send the proof of work and the
attestation path is unused. Outside `APP_ENV=local|test` the verifier refuses
every attestation. What the product owner supplies for the real ones:

| Variable                     | Meaning                                                                  |
| ---------------------------- | ------------------------------------------------------------------------ |
| `APP_ATTEST_APP_ID`          | `<Apple team id>.<bundle id>` of the iOS app (App Attest app id).        |
| `PLAY_INTEGRITY_PACKAGE`     | Android package name.                                                    |
| `PLAY_INTEGRITY_CREDENTIALS` | Service account JSON of the Google Cloud project with Play Integrity on. |

The server reads them into `config.attestation` and uses none of them yet. Local
and test runs accept the token
`dev-attest.v1.<platform>.<sha256 hex of
the challenge>` (`devAttestationToken`
in `@jetlag/api`).

### TODO(SEC-02b)

- Bridge: add capability `auth.attest.v1` and a method
  `auth.attest(challenge: string): Promise<{ platform: "ios" | "android";
  token: string; keyId?: string }>`
  to `packages/bridge/src/protocol.ts`. iOS uses `DCAppAttestService` (generate
  a key once and keep its id in the keychain, attest it once with the server's
  challenge, then `generateAssertion` with `SHA-256(challenge)` as the client
  data hash). Android uses the Play Integrity API with `SHA-256(challenge)` as
  the request hash. Web does not advertise the capability.
- Client: a `SendProver` that calls `bridge.auth.attest` and returns
  `{ kind: "attestation", ... }`, used instead of `powProver` where the
  capability exists.
- Server: the two verifiers behind `AttestationVerifier`, chosen in
  `createAttestationVerifier` (`server/src/drivers/mod.ts`). Then decide whether
  native clients must send one (reject `pow` from `ios` and `android`).
