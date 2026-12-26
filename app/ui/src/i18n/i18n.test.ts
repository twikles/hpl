import { describe, expect, it } from "vitest";
import { fr } from "./fr";
import { t } from "./index";

// Tous les .ts/.tsx de src/ en texte brut, sauf tests, données de démo, dictionnaire et types générés.
const sources = Object.entries(
  import.meta.glob<string>(["../**/*.ts", "../**/*.tsx"], { query: "?raw", import: "default", eager: true }),
).filter(
  ([path]) =>
    !/\.test\.tsx?$/.test(path) &&
    !/(^\.\/|\/(i18n|generated)\/)/.test(path) &&
    !/\/(fixtures|demo|testing|test-setup|main-styles|scene\/styles)\.tsx?$/.test(path),
);

const ACCENT = /[àâäçéèêëîïôöùûüÿœæ«»]/i;
const WORDS =
  /\b(le|la|les|des|du|un|une|pour|dans|avec|sans|et|ou|pas|mon|ton|sur|est|aucun|aucune|chargement|réessayer|erreur|joueur|partie|parties|serveur|réglages|profil)\b/i;
/** Noms propres et sigles du jeu, identiques dans toutes les langues. */
const ALLOWED = new Set(["du", "des", "la", "le", "les", "à", "et", "HPL", "ARAM", "URF", "Clash", "Clash ARAM", "Arena", "Challenger", "Nexus Blitz", "FiddleSticks", "Escape", "ArrowLeft", "ArrowRight", "MonkeyKing", "Wukong", "Bronze", "Jungle", "Top", "Mid", "ADC", "Support"]);

/**
 * Texte à l'écran écrit en dur : littéraux de chaîne et texte JSX. Sont ignorés les
 * commentaires, `console.*`, les imports, les classes CSS (`className`) et la liste blanche.
 * Suspect : accent, mot français courant, mot capitalisé (« Fermer ») ou phrase de plusieurs mots.
 */
export function literalTexts(source: string): string[] {
  const code = source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((line) => !/^\s*\/\//.test(line) && !/console\./.test(line) && !/^\s*(import|export)\b.*\bfrom\b/.test(line))
    .join("\n");
  const found: { text: string; at: number }[] = [];
  for (const m of code.matchAll(/"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|`((?:[^`\\]|\\.)*)`/g))
    found.push({ text: m[1] ?? m[2] ?? m[3] ?? "", at: m.index });
  for (const m of code.matchAll(/(?<!=)>([^<>{}\n]+)</g)) found.push({ text: m[1] ?? "", at: m.index });
  for (const m of code.matchAll(/^\s*(?!return\b|else\b|case\b|default\b|throw\b)([A-Za-zÀ-ÿ«][^<>{}=;()`"]*)$/gm)) found.push({ text: m[1] ?? "", at: m.index });
  return found
    .filter(({ at }) => !/className/.test(code.slice(code.lastIndexOf("\n", at) + 1, at)))
    .map(({ text }) => text.replace(/\$\{[^}]*\}/g, "").trim())
    .filter((s) => !ALLOWED.has(s))
    .filter(
      (s) =>
        ACCENT.test(s) ||
        WORDS.test(s) ||
        /^[A-Z][a-z]{2,}/.test(s) ||
        /[A-Za-z]{3,}\s+[A-Za-z]{2,}/.test(s),
    );
}

describe("textes de l'interface", () => {
  it("n'a aucune chaîne française littérale dans les .tsx hors i18n/", () => {
    expect(sources.length).toBeGreaterThan(10);
    expect(sources.some(([p]) => p.endsWith("/format.ts"))).toBe(true);
    const offenders = sources.flatMap(([path, source]) => literalTexts(source).map((s) => `${path} : ${s.trim()}`));
    expect(offenders).toEqual([]);
  });

  it("le détecteur repère une chaîne française en dur", () => {
    expect(literalTexts('<p>Chargement du profil…</p>')).not.toEqual([]);
    expect(literalTexts('<button aria-label="Réessayer" />')).not.toEqual([]);
    expect(literalTexts('const x = "Aucune partie";')).not.toEqual([]);
    expect(literalTexts('<p>{t("history.empty")}</p>')).toEqual([]);
    expect(literalTexts('// Mon commentaire en français')).toEqual([]);
    for (const src of ["<p>Fermer</p>", 'const a = "Annuler";', "const b = 'Valider';", "const c = `Voir plus`;"])
      expect(literalTexts(src), src).not.toEqual([]);
    expect(literalTexts('<div className="label section-label" />')).toEqual([]);
  });
});

describe("t()", () => {
  it("renvoie le texte du dictionnaire", () => {
    expect(t("common.retry")).toBe(fr["common.retry"]);
  });

  it("remplace les paramètres {nom} et laisse les inconnus tels quels", () => {
    expect(t("time.agoMinutes", { n: 5 })).toBe("il y a 5 min");
    expect(t("settings.currentValue", { patch: "26.24" })).toBe("patch 26.24 · EUW · {bracket}");
  });
});

describe("français", () => {
  const texts = Object.entries(fr);

  it("tutoie partout", () => {
    const formal = /(?<![\p{L}])(vous|votre|vos|(?!assez|chez|nez)\p{L}+ez)(?![\p{L}])/iu;
    // « Vous » au pluriel : le joueur consulté et moi, ensemble.
    const together = ["tag.old_friend", "tagSelf.old_friend"];
    expect(texts.filter(([key, text]) => !together.includes(key) && formal.test(text)).map(([key]) => key)).toEqual([]);
  });

  it("écrit les points de ligue LP", () => {
    expect(texts.filter(([, text]) => /(?<![\p{L}])PL(?![\p{L}])/u.test(text)).map(([key]) => key)).toEqual([]);
  });
});
