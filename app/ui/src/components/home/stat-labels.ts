import { fr } from "../../i18n/fr";
import { t, type TKey } from "../../i18n";

/** Libellé français d'une stat Data Dragon ; la clé brute si elle n'est pas connue. */
export function statLabel(stat: string): string {
  const key = `stat.${stat}`;
  return key in fr ? t(key as TKey) : stat;
}
