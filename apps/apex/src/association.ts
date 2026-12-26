// The files that tie the apex domain to the apps (05 §5, §13 "Auth and
// sessions"): the iOS `apple-app-site-association` (universal links and
// passkeys), the Android `assetlinks.json` (app links and passkeys) and the
// `android:apk-key-hash:` origins that the api accepts for passkeys
// (`PASSKEY_ORIGINS`).

export interface AppAssociation {
  /** 10 characters, from the Apple Developer account. */
  appleTeamId: string;
  iosBundleId: string;
  androidPackage: string;
  androidCertSha256: {
    /** The Play app-signing certificate: what installs from the store carry. */
    release: string;
    /** The upload certificate: internal and sideloaded builds carry it. */
    upload: string;
  };
}

/** Paths that open the app: invite links and magic links (05 §10.2). */
export const APP_LINK_PATHS = ["/join/*", "/l/*"] as const;

const TEAM_ID = /^[A-Z0-9]{10}$/;
const SHA256 = /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/;

export function parseAssociation(value: unknown): AppAssociation {
  const v = value as Partial<AppAssociation> | null;
  const fail = (what: string): never => {
    throw new Error(`app-association.json: ${what}`);
  };
  if (v === null || typeof v !== "object") fail("not an object");
  const { appleTeamId, iosBundleId, androidPackage, androidCertSha256 } = v!;
  if (typeof appleTeamId !== "string" || !TEAM_ID.test(appleTeamId)) {
    fail("appleTeamId must be 10 upper-case letters or digits");
  }
  for (
    const [name, id] of [["iosBundleId", iosBundleId], [
      "androidPackage",
      androidPackage,
    ]] as const
  ) {
    if (
      typeof id !== "string" || !/^[A-Za-z][\w]*(\.[A-Za-z][\w]*)+$/.test(id)
    ) {
      fail(`${name} must be a reverse-domain id`);
    }
  }
  for (const name of ["release", "upload"] as const) {
    const hash = androidCertSha256?.[name];
    if (typeof hash !== "string" || !SHA256.test(hash)) {
      fail(
        `androidCertSha256.${name} must be 32 upper-case hex bytes joined by ":"`,
      );
    }
  }
  return v as AppAssociation;
}

/** Values the product owner has not filled in yet. */
export function placeholders(a: AppAssociation): string[] {
  const found: string[] = [];
  if (/^(.)\1{9}$/.test(a.appleTeamId)) found.push("appleTeamId");
  for (const name of ["release", "upload"] as const) {
    if (/^[0:]+$/.test(a.androidCertSha256[name])) {
      found.push(`androidCertSha256.${name}`);
    }
  }
  return found;
}

/** `/.well-known/apple-app-site-association`. */
export function appleAppSiteAssociation(a: AppAssociation): object {
  const appId = `${a.appleTeamId}.${a.iosBundleId}`;
  return {
    applinks: {
      details: [
        {
          appIDs: [appId],
          components: APP_LINK_PATHS.map((path) => ({ "/": path })),
        },
      ],
    },
    webcredentials: { apps: [appId] },
  };
}

/** `/.well-known/assetlinks.json`. */
export function assetLinks(a: AppAssociation): object[] {
  return [
    {
      relation: [
        "delegate_permission/common.handle_all_urls",
        "delegate_permission/common.get_login_creds",
      ],
      target: {
        namespace: "android_app",
        package_name: a.androidPackage,
        sha256_cert_fingerprints: [
          a.androidCertSha256.release,
          a.androidCertSha256.upload,
        ],
      },
    },
  ];
}

/**
 * The WebAuthn origin of the Android app for a signing certificate:
 * `android:apk-key-hash:` and the base64url (no padding) of the SHA-256.
 */
export function apkKeyHash(fingerprint: string): string {
  if (!SHA256.test(fingerprint)) {
    throw new Error("a SHA-256 fingerprint is 32 upper-case hex bytes");
  }
  const bytes = Buffer.from(fingerprint.replaceAll(":", ""), "hex");
  return `android:apk-key-hash:${bytes.toString("base64url")}`;
}

/** The Android part of `PASSKEY_ORIGINS`: release and upload certificate. */
export function androidPasskeyOrigins(a: AppAssociation): string[] {
  return [a.androidCertSha256.release, a.androidCertSha256.upload].map(
    apkKeyHash,
  );
}
