export function routeLanguageOptions(extra) {
  const languages = new Map([["", "Auto"], ["ja", "日本語"], ["en", "English"]]);
  if (Array.isArray(extra)) {
    for (const item of extra) {
      const locale = languageTag(item?.locale);
      if (locale && !languages.has(locale)) {
        languages.set(locale, typeof item.label === "string" && item.label.trim() ? item.label.trim() : locale);
      }
    }
  }
  return languages;
}

function languageTag(value) {
  return typeof value === "string" ? value.trim() || undefined : undefined;
}

export function resolveRouteLocale(selected, configured, browser = globalThis.navigator) {
  return languageTag(selected)
    ?? languageTag(configured)
    ?? Array.from(browser?.languages ?? [], languageTag).find(Boolean)
    ?? languageTag(browser?.language);
}
