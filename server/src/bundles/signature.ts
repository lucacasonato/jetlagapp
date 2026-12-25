// Bundle signatures (05 §1.5): RSASSA-PKCS1-v1_5 over the SHA-256 of the zip,
// base64. This is what the Capawesome plugin verifies on the device.
import { createHash, createVerify } from "node:crypto";

export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** `false` for a wrong signature and for a key that cannot verify. */
export function verifyBundleSignature(
  publicKeyPem: string,
  bytes: Uint8Array,
  signatureBase64: string,
): boolean {
  try {
    return createVerify("RSA-SHA256").update(bytes).verify(
      publicKeyPem,
      signatureBase64,
      "base64",
    );
  } catch {
    return false;
  }
}
