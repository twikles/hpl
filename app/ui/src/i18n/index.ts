// Accès aux textes de l'interface : `t("cle")`, `t("cle", { n: 3 })` pour `{n}`.
import { fr } from "./fr";

export type TKey = keyof typeof fr;
export type TParams = Record<string, string | number>;

export function t(key: TKey, params?: TParams): string {
  const text: string = fr[key];
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => (name in params ? String(params[name]) : whole));
}
