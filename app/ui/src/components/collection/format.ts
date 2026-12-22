import type { Catalog } from "../../generated/Catalog";
import type { Collection } from "../../generated/Collection";
import type { Role } from "../../generated/Role";
import type { SkinRarity } from "../../generated/SkinRarity";
import type { TierEntry } from "../../generated/TierEntry";
import { t } from "../../i18n";
import { championImage, championName, DDRAGON } from "../../profile-format";
import { fold } from "../tierlist/format";

/** Champions dont les vignettes Data Dragon ne suivent pas la casse de la clé. */
const TILE_KEYS: Record<string, string> = { Fiddlesticks: "FiddleSticks" };

/**
 * Vignette carrée d'un skin sur Data Dragon. La clé du champion vient de l'URL de son
 * portrait ; un identifiant de skin vaut `championId * 1000 + numéro`.
 */
export function skinTile(catalog: Catalog | null, championId: number, skinId: number): string | undefined {
  const key = catalog?.championImages[championId]?.match(/\/champion\/([A-Za-z0-9]+)\.png$/)?.[1];
  const num = skinId - championId * 1000;
  if (!key || num < 0 || num >= 1000) return undefined;
  return `${DDRAGON}/cdn/img/champion/tiles/${TILE_KEYS[key] ?? key}_${num}.jpg`;
}

export type View = "champions" | "skins";
export type Status = "all" | "owned" | "missing";

/** Raretés, de la plus courante à la plus rare. */
export const RARITIES: readonly SkinRarity[] = [
  "standard",
  "rare",
  "epic",
  "legendary",
  "mythic",
  "ultimate",
  "transcendent",
  "exalted",
];

export const rarityLabel = (r: SkinRarity): string => t(`collection.rarity.${r}`);

export interface Item {
  id: number;
  championId: number;
  name: string;
  /** Nom du champion d'un skin ; `null` pour un champion. */
  champion: string | null;
  owned: boolean;
  rarity: SkinRarity | null;
  line: string | null;
  legacy: boolean | null;
  image: string | undefined;
  /** Portrait du champion, si la vignette échoue. */
  portrait: string | undefined;
}

/** Champions (par nom) ou skins (par champion, puis numéro), avec leurs images. */
export function items(collection: Collection, view: View, catalog: Catalog | null): Item[] {
  const lcuNames = new Map(collection.champions.map((c) => [c.id, c.name]));
  const nameOf = (id: number) => championName(catalog, id, lcuNames.get(id) ?? "");
  const portraitOf = (id: number) => championImage(catalog, id, "");
  if (view === "champions") {
    return collection.champions
      .map((c) => ({
        id: c.id,
        championId: c.id,
        name: nameOf(c.id),
        champion: null,
        owned: c.owned,
        rarity: null,
        line: null,
        legacy: null,
        image: portraitOf(c.id),
        portrait: undefined,
      }))
      .sort((a, b) => a.name.localeCompare(b.name, "fr"));
  }
  return collection.skins
    .map((s) => ({
      id: s.id,
      championId: s.championId,
      name: s.name,
      champion: nameOf(s.championId),
      owned: s.owned,
      rarity: s.rarity,
      line: s.line,
      legacy: s.legacy,
      image: skinTile(catalog, s.championId, s.id),
      portrait: portraitOf(s.championId),
    }))
    .sort((a, b) => a.champion.localeCompare(b.champion, "fr") || a.id - b.id);
}

/** Filtres propres aux skins, dans l'ordre affiché. */
export const FACETS = ["champion", "line", "rarity", "availability"] as const;
export type Facet = (typeof FACETS)[number];
/** Valeur choisie par filtre ; `""` = toutes. */
export type Picks = Record<Facet, string>;
export const NO_PICKS: Picks = { champion: "", line: "", rarity: "", availability: "" };

const AVAILABILITY = ["current", "legacy"] as const;

/** Valeur d'un skin pour un filtre ; `null` quand le client ne la donne pas. */
const FACET_VALUE: Record<Facet, (i: Item) => string | null> = {
  champion: (i) => String(i.championId),
  line: (i) => i.line,
  rarity: (i) => i.rarity,
  availability: (i) => (i.legacy === null ? null : i.legacy ? "legacy" : "current"),
};

const facetLabel = (facet: Facet, value: string, item: Item): string => {
  if (facet === "champion") return item.champion ?? item.name;
  if (facet === "rarity") return rarityLabel(value as SkinRarity);
  if (facet === "availability") return t(`collection.availability.${value as (typeof AVAILABILITY)[number]}`);
  return value;
};

/** Filtres dont les valeurs ont un ordre à eux ; les autres suivent l'alphabet. */
const FACET_ORDER: Partial<Record<Facet, readonly string[]>> = { rarity: RARITIES, availability: AVAILABILITY };

export interface Option {
  value: string;
  label: string;
  owned: number;
  total: number;
}

/** Valeurs d'un filtre avec, pour chacune, possédés et total sur tous les skins. */
export function facetOptions(skins: readonly Item[], facet: Facet): Option[] {
  const found = new Map<string, Option>();
  for (const item of skins) {
    const value = FACET_VALUE[facet](item);
    if (value === null) continue;
    let option = found.get(value);
    if (!option) found.set(value, (option = { value, label: facetLabel(facet, value, item), owned: 0, total: 0 }));
    option.total += 1;
    if (item.owned) option.owned += 1;
  }
  const order = FACET_ORDER[facet];
  return [...found.values()].sort((a, b) =>
    order ? order.indexOf(a.value) - order.indexOf(b.value) : a.label.localeCompare(b.label, "fr"),
  );
}

export interface Criteria {
  query: string;
  status: Status;
  role: Role | null;
  picks: Picks;
  /** Postes joués par champion (tier list du serveur). */
  roles: ReadonlyMap<number, ReadonlySet<Role>> | null;
}

/** La recherche ignore accents et casse, sur le nom et sur celui du champion. */
export function select(list: readonly Item[], { query, status, role, picks, roles }: Criteria): Item[] {
  const q = fold(query.trim());
  return list.filter(
    (i) =>
      (status === "all" || i.owned === (status === "owned")) &&
      FACETS.every((f) => picks[f] === "" || FACET_VALUE[f](i) === picks[f]) &&
      (role === null || !roles || (roles.get(i.championId)?.has(role) ?? false)) &&
      (q === "" || fold(i.name).includes(q) || (i.champion !== null && fold(i.champion).includes(q))),
  );
}

/**
 * Somme des prix actuels en boutique des skins possédés (ce n'est pas ce qui a été payé).
 * `null` quand le client ne donne aucun prix.
 */
export function shopValue(skins: Collection["skins"]): { rp: number; priced: number; unpriced: number } | null {
  if (!skins.some((s) => s.priceRp !== null)) return null;
  const owned = skins.filter((s) => s.owned);
  const priced = owned.filter((s) => s.priceRp !== null);
  return {
    rp: priced.reduce((sum, s) => sum + s.priceRp!, 0),
    priced: priced.length,
    unpriced: owned.length - priced.length,
  };
}

export function rolesByChampion(entries: readonly TierEntry[]): Map<number, Set<Role>> {
  const out = new Map<number, Set<Role>>();
  for (const e of entries) out.set(e.championId, (out.get(e.championId) ?? new Set<Role>()).add(e.role));
  return out;
}
