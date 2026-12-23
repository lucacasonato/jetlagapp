import {
  Decrypter,
  Encrypter,
  generateIdentity,
  identityToRecipient,
} from "age-encryption";

/** Encrypts `plain` for every recipient (`age1...`). */
export async function encrypt(
  plain: Uint8Array,
  recipients: readonly string[],
): Promise<Uint8Array> {
  if (recipients.length === 0) throw new Error("No age recipient configured");
  const encrypter = new Encrypter();
  for (const recipient of recipients) encrypter.addRecipient(recipient);
  return await encrypter.encrypt(plain);
}

/** Decrypts with an identity (`AGE-SECRET-KEY-1...`). */
export async function decrypt(
  cipher: Uint8Array,
  identity: string,
): Promise<Uint8Array> {
  const decrypter = new Decrypter();
  decrypter.addIdentity(identity);
  return await decrypter.decrypt(cipher);
}

/** A fresh keypair. The identity goes to the password manager, never to the server. */
export async function newKeyPair(): Promise<
  { identity: string; recipient: string }
> {
  const identity = await generateIdentity();
  return { identity, recipient: await identityToRecipient(identity) };
}
