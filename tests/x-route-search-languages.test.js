import { expect, it } from "vitest";
import { resolveRouteLocale, routeLanguageOptions } from "../plugins/x-route-search/languages.js";

it("resolves explicit, configured, browser and upstream language in order", () => {
  const browser = { languages: ["", "ja-JP", "en"], language: "fr" };
  expect(resolveRouteLocale("en", "de-DE", browser)).toBe("en");
  expect(resolveRouteLocale("", " de-DE ", browser)).toBe("de-DE");
  expect(resolveRouteLocale("", "", browser)).toBe("ja-JP");
  expect(resolveRouteLocale("", undefined, { languages: [], language: "fr" })).toBe("fr");
  expect(resolveRouteLocale("", undefined, {})).toBeUndefined();
});

it("offers the default labels and appends unique configured languages", () => {
  const languages = routeLanguageOptions([
    { locale: "en", label: "Duplicate" },
    { locale: "fr-FR", label: "Français" },
    { locale: "" },
    { locale: "de" },
  ]);
  expect([...languages]).toEqual([
    ["", "Auto"], ["ja", "日本語"], ["en", "English"], ["fr-FR", "Français"], ["de", "de"],
  ]);
});
