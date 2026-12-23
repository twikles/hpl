import type { LiveTag } from "../../generated/LiveTag";
import type { TagKind } from "../../generated/TagKind";
import { count } from "../../format";
import { numberFormat, t, type TKey } from "../../i18n";

const KINDS: Record<TagKind, true> = {
  on_fire: true, tilt: true, revenge: true, old_friend: true, tourist: true, at_home: true,
  insomniac: true, first_blood: true, team_player: true, loner: true, reaper: true,
  demolisher: true, in_the_dark: true, marathoner: true, sprinter: true,
};

export interface Phrase {
  text: string;
  /** Le chiffre et son effectif. */
  tip: string;
}

/** La phrase de la plus marquante des étiquettes ; `null` quand il n'y en a
 * pas (une étiquette d'un serveur plus récent est ignorée). `self` : on tutoie. */
export function phrase(tags: LiveTag[], champion: string, self: boolean): Phrase | null {
  const tag = tags.find((x) => KINDS[x.kind]);
  if (!tag) return null;
  const params = {
    champion,
    n: count(tag.value),
    v: numberFormat({ maximumFractionDigits: 1 }).format(tag.value),
    games: count(tag.games),
  };
  return {
    text: t(`${self ? "tagSelf" : "tag"}.${tag.kind}` as TKey, params),
    tip: t(`tagTip.${tag.kind}` as TKey, params),
  };
}
