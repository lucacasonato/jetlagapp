import type { GalleryLocale } from "./globals.ts";
import { pseudoAccented, pseudoMirrored } from "./pseudo.ts";

// Demo messages for the locale toggle.
// TODO(I18N-01): switch to the real catalogs and the MF2 runtime; stories then
// take text from `@jetlag/fixtures` only (04 §6.5).

type MessageSet = Readonly<Record<string, string>>;

const EN: MessageSet = {
  "demo.pill.label": "Ask a question",
  "demo.pill.hint": "Hiders have five minutes to answer.",
};

const SOURCES: Readonly<Record<"en" | "de" | "ar" | "ja", MessageSet>> = {
  en: EN,
  de: {
    "demo.pill.label": "Frage stellen",
    "demo.pill.hint":
      "Die Versteckenden haben fünf Minuten Zeit zum Antworten.",
  },
  ar: {
    "demo.pill.label": "اطرح سؤالاً",
    "demo.pill.hint": "أمام المختبئين خمس دقائق للإجابة.",
  },
  ja: {
    "demo.pill.label": "質問する",
    "demo.pill.hint": "隠れる側には回答まで5分あります。",
  },
};

export function translate(locale: GalleryLocale, key: string): string {
  switch (locale) {
    case "en-XA":
      return pseudoAccented(EN[key] ?? key);
    case "ar-XB":
      return pseudoMirrored(EN[key] ?? key);
    default:
      return SOURCES[locale][key] ?? key;
  }
}
