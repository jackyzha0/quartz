import enUS from "./locales/en-US"

export type AIChatStrings = (typeof enUS)["components"]["aiChat"]

// Add further locales here (see docs: making plugins → Internationalization).
// Locales without a translation fall back to en-US.
const locales: Record<string, typeof enUS> = {
  "en-US": enUS,
}

export function i18n(locale: string) {
  return locales[locale] ?? enUS
}
