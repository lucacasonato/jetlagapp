// The sign-in email (05 §5.3, §15.5): subject, preheader and text come from
// `messages/<locale>/email.json` in the recipient's locale. The HTML layout
// only holds placeholders for those texts.
//
// TODO(I18N-01 build step): call the compiled catalog modules instead of the
// reference runtime once the server build emits them (see `push/render.ts`).
import en from "../../../messages/en/email.json" with { type: "json" };
import type { MailMessage } from "../drivers/mailer.ts";
import { JsonPushCatalog, SOURCE_LOCALE } from "../push/render.ts";

/** The keys this file renders, written out for the i18n usage check. */
export const EMAIL_KEYS = {
  subject: "email.signin.subject",
  preheader: "email.signin.preheader",
  intro: "email.signin.intro",
  codeValidity: "email.signin.codeValidity",
  linkIntro: "email.signin.linkIntro",
  linkButton: "email.signin.linkButton",
  linkValidity: "email.signin.linkValidity",
  ignore: "email.signin.ignore",
  linkFallback: "email.signin.linkFallback",
} as const;

const catalog = new JsonPushCatalog({
  en: en as Record<string, string>,
});

/** The first locale the catalogs have: exact, then the language alone, then `en`. */
export function resolveMailLocale(locale: string | null | undefined): string {
  if (locale === null || locale === undefined) return SOURCE_LOCALE;
  const lower = locale.toLowerCase();
  const exact = catalog.locales.find((l) => l.toLowerCase() === lower);
  if (exact !== undefined) return exact;
  const language = lower.split("-")[0]!;
  return catalog.locales.find((l) => l.toLowerCase() === language) ??
    SOURCE_LOCALE;
}

/** A message from the catalog. A missing message is a build error, not a runtime one. */
export function mailText(
  locale: string,
  key: string,
  args: Record<string, unknown> = {},
): string {
  const text = catalog.format(locale, key, args, {});
  if (text === undefined) {
    throw new Error(`email catalog ${locale} cannot render ${key}`);
  }
  return text;
}

const escapeHtml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

export interface SigninMail {
  to: string;
  locale: string;
  code: string;
  /** Where the link goes. Holds the single-use token. */
  linkUrl: string;
  codeValidFor: Temporal.Duration;
  linkValidFor: Temporal.Duration;
}

export function renderSigninMail(input: SigninMail): MailMessage {
  const { locale, code, linkUrl } = input;
  const t = (key: string, args: Record<string, unknown> = {}) =>
    mailText(locale, key, args);
  const subject = t(EMAIL_KEYS.subject, { code });
  const preheader = t(EMAIL_KEYS.preheader);
  const intro = t(EMAIL_KEYS.intro);
  const codeValidity = t(EMAIL_KEYS.codeValidity, {
    validFor: input.codeValidFor,
  });
  const linkIntro = t(EMAIL_KEYS.linkIntro);
  const linkButton = t(EMAIL_KEYS.linkButton);
  const linkValidity = t(EMAIL_KEYS.linkValidity, {
    validFor: input.linkValidFor,
  });
  const ignore = t(EMAIL_KEYS.ignore);
  const fallback = t(EMAIL_KEYS.linkFallback);

  const text = [
    intro,
    code,
    codeValidity,
    linkIntro,
    linkUrl,
    linkValidity,
    ignore,
  ].join("\n\n");

  const html = `<!doctype html>
<html lang="${escapeHtml(locale)}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${
    escapeHtml(subject)
  }</title></head>
<body style="margin:0;padding:24px;background:#ffffff;color:#1a1a1a;font-family:-apple-system,Segoe UI,Roboto,sans-serif;font-size:16px;line-height:1.5">
<div style="display:none;max-height:0;overflow:hidden">${
    escapeHtml(preheader)
  }</div>
<p>${escapeHtml(intro)}</p>
<p style="font-size:32px;letter-spacing:6px;font-weight:700;font-family:ui-monospace,Menlo,Consolas,monospace">${
    escapeHtml(code)
  }</p>
<p>${escapeHtml(codeValidity)}</p>
<p>${escapeHtml(linkIntro)}</p>
<p><a href="${
    escapeHtml(linkUrl)
  }" style="display:inline-block;padding:12px 20px;background:#1a1a1a;color:#ffffff;text-decoration:none;border-radius:6px">${
    escapeHtml(linkButton)
  }</a></p>
<p style="font-size:14px;color:#555555">${escapeHtml(fallback)}<br>${
    escapeHtml(linkUrl)
  }</p>
<p style="font-size:14px;color:#555555">${escapeHtml(linkValidity)}</p>
<p style="font-size:14px;color:#555555">${escapeHtml(ignore)}</p>
</body>
</html>`;
  return { to: input.to, subject, text, html };
}
