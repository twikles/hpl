// Accès aux textes de l'interface : `t("cle")`, `t("cle", { n: 3 })` pour `{n}`.
//
// La langue est lue une fois, au démarrage de la fenêtre (copie locale du
// réglage) : les tables et formateurs construits au chargement des modules
// sont donc justes. En changer recharge la fenêtre (`applyLanguage`).
import type { Language } from "../generated/Language";
import { en } from "./en";
import { fr } from "./fr";

export type TKey = keyof typeof fr;
export type TParams = Record<string, string | number>;

const STORE = "hpl.lang";
function stored(): Language {
  try {
    return localStorage.getItem(STORE) === "en" ? "en" : "fr";
  } catch {
    return "fr";
  }
}

export const LANG: Language = stored();
/** Pour les dates et les nombres. */
export const LOCALE = LANG === "en" ? "en-GB" : "fr-FR";
const texts: Record<TKey, string> = LANG === "en" ? en : fr;
if (typeof document !== "undefined") document.documentElement.lang = LANG;

export function t(key: TKey, params?: TParams): string {
  const text = texts[key];
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => (name in params ? String(params[name]) : whole));
}

/** Faut-il le pluriel ? « 0 partie » en français, « 0 games » en anglais. */
export const plural = (n: number): boolean => (LANG === "en" ? n !== 1 : n > 1);

export const numberFormat = (options?: Intl.NumberFormatOptions) => new Intl.NumberFormat(LOCALE, options);
export const dateFormat = (options?: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(LOCALE, options);

/** Suit le réglage : garde la langue puis recharge, si elle a changé. */
export function applyLanguage(language: Language, reload: () => void = () => window.location.reload()) {
  if (language === LANG) return;
  try {
    localStorage.setItem(STORE, language);
  } catch {
    return;
  }
  // Sans stockage, recharger redonnerait la même langue, sans fin.
  if (stored() === language) reload();
}
