// PII scrubbing for error reports, spans and anything else that leaves the app
// as text (05 §9.3, §9.4). It has no dependencies, so the web reporter runs it
// before sending and the server runs it again on receipt.
//
// What goes: query strings and fragments, URL credentials, tokens (JWT,
// bearer, long random runs, `token=` style pairs), emails, phone numbers, IP
// addresses, typed ids (`usr_01H…` becomes `usr_*`), coordinates (decimal
// pairs, numbers with 5+ decimals, `lat=`/`lng=` pairs) and, when given,
// terms such as station names. Over-scrubbing is fine. Leaking is not.

/** Limits of an error report, shared by the client reporter and the server. */
export const REPORT_LIMITS = {
  /** Reports per request. */
  batch: 20,
  /** Request body size, in bytes. */
  bodyBytes: 64 * 1024,
  /** Characters kept of a message, after scrubbing. */
  message: 500,
  /** Frames kept per report. */
  frames: 50,
  breadcrumbs: 20,
} as const;

export interface ScrubOptions {
  /**
   * Strings to remove wherever they appear, for example the station names of
   * the map in play. Matching is case-insensitive and also covers the URL
   * encoded form. Terms shorter than 3 characters are ignored.
   */
  terms?: readonly string[];
}

/** Keys that are dropped from objects, whatever their value. */
export const GEO_KEY =
  /^(lat|lng|lon|long|latitude|longitude|coords?|coordinates|geo)$|^geo[._]|(^|[._])(lat|lng|lon|latitude|longitude)(e[0-9])?$/i;

const SCHEME_URL = /[a-z][a-z0-9+.-]*:\/\/[^\s"'<>`)\]}]+/gi;
/** A query or fragment that carries `key=value` pairs, in text without a scheme. */
const BARE_QUERY = /[?#](?=[^\s"'<>]*=)[^\s"'<>]*/g;

const NAME_PARTS = "lat|lng|lon|long|latitude|longitude";
const GEO_KV = new RegExp(
  `\\b(${NAME_PARTS})(e[0-9])?\\b(["']?\\s*[:=]\\s*)[-+]?\\d+(?:\\.\\d+)?`,
  "gi",
);
const GEO_SPACED = new RegExp(
  `\\b(${NAME_PARTS})(e[0-9])?\\s+[-+]?\\d+\\.\\d+`,
  "gi",
);
const GEO_PAIR =
  /(?<![\d.])[-+]?\d{1,3}\.\d{2,}°?\s*[NSEW]?\s*(?:,|;|\/|\||%2C|%7C|\s)\s*[-+]?\d{1,3}\.\d{2,}°?\s*[NSEW]?(?!\d)/gi;
const LONG_DECIMAL = /[-+]?\d+\.\d{5,}/g;

const EMAIL =
  /[\p{L}\p{N}._%+'-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.\p{L}{2,}/gu;
const IPV4 = /(?<![\d.])\d{1,3}(?:\.\d{1,3}){3}(?![\d.]*\d)/g;
const IPV6 = /(?<![\w:])(?:[0-9a-f]{1,4}:){3,7}[0-9a-f]{1,4}(?![\w:])/gi;

/** `usr_01H…`: a short lowercase prefix, then an id. */
const PREFIXED_ID = /(?<![\w])([a-z][a-z0-9]{1,5})_[A-Za-z0-9-]{16,}(?![\w-])/g;
const JWT = /\bey[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}(?:\.[A-Za-z0-9_-]*)?/g;
const AUTH_SCHEME = /\b(Bearer|Basic|Token|Digest)\s+[A-Za-z0-9._~+/=-]{6,}/gi;
const SECRET_KV =
  /\b(access[_-]?token|refresh[_-]?token|id[_-]?token|token|secret|password|passwd|pwd|api[_-]?key|apikey|authorization|auth|otp|pin|magic|signature|sig|session|sid|cookie)\b(["']?\s*[:=]\s*["']?)(?!\[)[^\s"'&,;}]+/gi;
const PADDED_BASE64 = /[A-Za-z0-9+/_-]{16,}={1,2}/g;
const LONG_RUN = /[A-Za-z0-9_-]{20,}/g;
/** `/Users/ada/…`, `/home/ada/…` and `C:\\Users\\ada\\…`: the account name is a person's name. */
const HOME_PATH =
  /(?<![\w.])(\/(?:Users|home)\/|[A-Za-z]:\\Users\\)[^/\\\s"'<>:]+/g;
const PHONE = /(?<![\w.])\+?\(?\d[\d\s().-]{6,}\d(?!\w)/g;

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Letters-only runs are only tokens if they look random. */
function looksRandom(run: string): boolean {
  if (/\d/.test(run)) return true;
  if (run.length >= 40) return true;
  const letters = run.replace(/[^A-Za-z]/g, "");
  const upper = letters.replace(/[^A-Z]/g, "").length;
  if (upper === 0 || upper === letters.length) return false;
  const ratio = upper / letters.length;
  return ratio >= 0.3 && ratio <= 0.7;
}

function scrubTerms(text: string, terms: readonly string[]): string {
  const forms = new Set<string>();
  for (const raw of terms) {
    const term = raw.normalize("NFC").trim();
    if ([...term].length < 3) continue;
    forms.add(term);
    forms.add(encodeURIComponent(term));
    forms.add(encodeURIComponent(term).replaceAll("%20", "+"));
    forms.add(term.replaceAll(" ", "_"));
    forms.add(term.replaceAll(" ", "-"));
  }
  if (forms.size === 0) return text;
  const pattern = [...forms].sort((a, b) => b.length - a.length)
    .map(escapeRegExp).join("|");
  return text.normalize("NFC").replace(new RegExp(pattern, "giu"), "[name]");
}

/** Drops credentials, query and fragment from one URL. */
function stripUrl(url: string): string {
  const match = /^([a-z][a-z0-9+.-]*:\/\/)([^/?#]*)([^?#]*)/i.exec(url);
  if (match === null) return url.replace(/[?#].*$/s, "");
  const host = (match[2] ?? "").replace(/^.*@/, "");
  return `${match[1]}${host}${match[3]}`;
}

/** The rules that are the same for URLs and free text. */
function scrubPlain(text: string): string {
  let out = text;
  out = out.replace(GEO_KV, "$1$2$3[geo]");
  out = out.replace(GEO_SPACED, "$1 [geo]");
  out = out.replace(GEO_PAIR, "[geo]");
  out = out.replace(LONG_DECIMAL, "[num]");
  out = out.replace(HOME_PATH, "$1[user]");
  out = out.replace(EMAIL, "[email]");
  out = out.replace(IPV4, "[ip]");
  out = out.replace(IPV6, "[ip]");
  out = out.replace(PREFIXED_ID, "$1_*");
  out = out.replace(JWT, "[token]");
  out = out.replace(AUTH_SCHEME, "$1 [token]");
  out = out.replace(SECRET_KV, "$1$2[redacted]");
  out = out.replace(PADDED_BASE64, "[token]");
  out = out.replace(LONG_RUN, (run) => looksRandom(run) ? "[token]" : run);
  out = out.replace(PHONE, (m) => {
    const digits = m.replace(/\D/g, "").length;
    return digits >= 8 && !/^\d{4}-\d{2}-\d{2}$/.test(m) ? "[phone]" : m;
  });
  return out;
}

/** Scrubs free text such as an error message. */
export function scrubText(text: string, options: ScrubOptions = {}): string {
  let out = text.replace(SCHEME_URL, (url) => stripUrl(url));
  out = out.replace(BARE_QUERY, "");
  if (options.terms !== undefined) out = scrubTerms(out, options.terms);
  return scrubPlain(out);
}

/** Scrubs a URL: no credentials, query or fragment, and no tokens in the path. */
export function scrubUrl(url: string, options: ScrubOptions = {}): string {
  let out = stripUrl(url.trim());
  if (options.terms !== undefined) out = scrubTerms(out, options.terms);
  return scrubPlain(out);
}

const SAFE_SEGMENT =
  /^(?:[A-Za-z][A-Za-z_-]*|v\d{1,2}|:[A-Za-z][A-Za-z0-9_]*|\{[A-Za-z][A-Za-z0-9_]*\}|\*)$/;

/**
 * Reduces a path to a route pattern: segments that are not plain words become
 * `:id`. `/games/01HZX…/map?x=1` gives `/games/:id/map`.
 */
export function scrubRoute(route: string): string {
  const path = route.replace(/[?#].*$/s, "").replace(
    /^[a-z][a-z0-9+.-]*:\/\/[^/]*/i,
    "",
  );
  const segments = path.split("/").map((segment) => {
    if (segment === "") return segment;
    return SAFE_SEGMENT.test(segment) && segment.length <= 40 ? segment : ":id";
  });
  const out = segments.join("/");
  return (out.startsWith("/") ? out : `/${out}`).slice(0, 200);
}

/**
 * Copies a JSON-like value with every string scrubbed and every geo key
 * dropped. Used for attributes and anything that has no fixed schema.
 */
export function scrubValue(
  value: unknown,
  options: ScrubOptions = {},
  depth = 0,
): unknown {
  if (typeof value === "string") return scrubText(value, options);
  if (depth >= 8) return "[deep]";
  if (Array.isArray(value)) {
    return value.map((v) => scrubValue(v, options, depth + 1));
  }
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(value)) {
      if (!GEO_KEY.test(key)) out[key] = scrubValue(inner, options, depth + 1);
    }
    return out;
  }
  return value;
}

/** Event names only: lowercase words with dots, colons, dashes and underscores. */
export function isEventName(value: string): boolean {
  return /^[a-z][a-z0-9_.:-]{0,63}$/.test(value);
}
