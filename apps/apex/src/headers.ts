// The apex Website's `_headers` (05 §13 "Web app hardening", §10.2). The apex
// serves a static landing page and the app association files, so its policy
// allows no script, no connection and no frame at all. It shares the header
// set with the web app (`apps/web/src/build/security.ts`).
import {
  headerRule,
  securityHeaders,
  serializePolicy,
} from "../../web/src/build/security.ts";

export const WELL_KNOWN = [
  "/.well-known/apple-app-site-association",
  "/.well-known/assetlinks.json",
] as const;

export const APEX_POLICY = serializePolicy({
  "default-src": ["none"],
  "style-src": ["self"],
  "img-src": ["self"],
  "base-uri": ["none"],
  "form-action": ["none"],
  "frame-ancestors": ["none"],
});

export function headersFile(): string {
  return [
    headerRule("/*", [
      ...securityHeaders(
        APEX_POLICY,
        "camera=(), geolocation=(), microphone=()",
      ),
      ["Cache-Control", "no-cache"],
    ]),
    // Apple and Google read these as JSON and do not follow redirects. Apple
    // fetches through its own CDN, so a short cache is fine.
    ...WELL_KNOWN.map((path) =>
      headerRule(path, [
        ["Content-Type", "application/json"],
        ["Cache-Control", "public, max-age=3600"],
      ])
    ),
  ].join("\n");
}
