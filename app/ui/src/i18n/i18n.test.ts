import { describe, expect, it } from "vitest";
import { fr } from "./fr";
import { t } from "./index";

// Tous les .tsx de src/ en texte brut, sauf tests, dictionnaire et types générés.
const sources = Object.entries(
  import.meta.glob<string>("../**/*.tsx", { query: "?raw", import: "default", eager: true }),
).filter(([path]) => !path.endsWith(".test.tsx") && !path.includes("/i18n/") && !path.includes("/generated/"));

const ACCENT = /[àâäçéèêëîïôöùûüÿœæ«»]/i;
const WORDS =
  /\b(le|la|les|des|du|un|une|pour|dans|avec|sans|et|ou|pas|mon|ton|sur|est|aucun|aucune|chargement|réessayer|erreur|joueur|partie|parties|serveur|réglages|profil)\b/i;

/** Texte à l'écran écrit en dur : texte JSX et littéraux de chaîne, commentaires et `console.*` exclus. */
export function literalTexts(source: string): string[] {
  const code = source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((line) => !/^\s*\/\//.test(line) && !/console\./.test(line))
    .join("\n");
  const found: string[] = [];
  for (const m of code.matchAll(/"([^"\\\n]*)"|'([^'\\\n]*)'|`([^`\\]*)`/g)) found.push(m[1] ?? m[2] ?? m[3] ?? "");
  for (const m of code.matchAll(/(?<!=)>([^<>{}\n]+)</g)) found.push(m[1] ?? "");
  for (const m of code.matchAll(/^\s*([A-Za-zÀ-ÿ«][^<>{}=;()`"]*)$/gm)) found.push(m[1] ?? "");
  return found.filter((s) => ACCENT.test(s) || WORDS.test(s));
}

describe("textes de l'interface", () => {
  it("n'a aucune chaîne française littérale dans les .tsx hors i18n/", () => {
    expect(sources.length).toBeGreaterThan(10);
    const offenders = sources.flatMap(([path, source]) => literalTexts(source).map((s) => `${path} : ${s.trim()}`));
    expect(offenders).toEqual([]);
  });

  it("le détecteur repère une chaîne française en dur", () => {
    expect(literalTexts('<p>Chargement du profil…</p>')).not.toEqual([]);
    expect(literalTexts('<button aria-label="Réessayer" />')).not.toEqual([]);
    expect(literalTexts('const x = "Aucune partie";')).not.toEqual([]);
    expect(literalTexts('<p>{t("history.empty")}</p>')).toEqual([]);
    expect(literalTexts('// Mon commentaire en français')).toEqual([]);
  });
});

describe("t()", () => {
  it("renvoie le texte du dictionnaire", () => {
    expect(t("common.retry")).toBe(fr["common.retry"]);
  });

  it("remplace les paramètres {nom} et laisse les inconnus tels quels", () => {
    expect(t("time.agoMinutes", { n: 5 })).toBe("il y a 5 min");
    expect(t("header.patch", { autre: 1 })).toBe("patch {patch}");
  });
});
