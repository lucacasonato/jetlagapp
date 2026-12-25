// The Apple refresh token at rest (05 §5.6). It is kept only to revoke it when
// the account is deleted. It is sealed with AES-GCM under a key derived from
// `AUTH_SECRET`, with the identity row's id as salt and as authenticated data,
// so a copy of the database does not hold it in the clear and a sealed value
// cannot be moved to another row. Rotating `AUTH_SECRET` makes stored tokens
// unreadable: deletion then records that it could not revoke them.
import { seal, unseal } from "./seal.ts";

const INFO = new TextEncoder().encode("jetlag/apple-refresh-token/v1");

const aad = (identityId: string) => `oauth_identities:${identityId}`;

export function sealAppleToken(
  secret: string,
  identityId: string,
  token: string,
): Promise<string> {
  return seal(secret, identityId, aad(identityId), token, INFO);
}

/** The token, or `null` if the secret or the row are not the ones it was sealed for. */
export function openAppleToken(
  secret: string,
  identityId: string,
  sealed: string,
): Promise<string | null> {
  return unseal(secret, identityId, aad(identityId), sealed, INFO);
}
