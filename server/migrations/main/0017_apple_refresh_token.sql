-- The Apple refresh token from a sign-in, kept to revoke it when the account
-- is deleted (05 §5.6, Apple 5.1.1(v)). Sealed with AES-GCM under a key
-- derived from AUTH_SECRET, never stored in the clear. `apple_client_id` is
-- the app or Services ID the token was issued to; revoking needs the same one.
-- The row goes with the account (`data-inventory.ts`).
ALTER TABLE oauth_identities ADD COLUMN apple_refresh_token_sealed TEXT;
ALTER TABLE oauth_identities ADD COLUMN apple_client_id TEXT;
