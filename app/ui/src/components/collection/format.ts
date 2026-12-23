import { count } from "../../format";
import type { Catalog } from "../../generated/Catalog";
import type { Collection } from "../../generated/Collection";
import type { Role } from "../../generated/Role";
import type { SkinRarity } from "../../generated/SkinRarity";
import type { TierEntry } from "../../generated/TierEntry";
import { t, LANG } from "../../i18n";
import { championImage, championName, DDRAGON } from "../../profile-format";
import { fold } from "../tierlist/format";

/** Champions dont les visuels Data Dragon ne suivent pas la casse de la clé. */
export const ART_KEYS: Record<string, string> = { Fiddlesticks: "FiddleSticks" };

/**
 * Visuel vertical (écran de chargement) sur Data Dragon. La clé du champion vient de l'URL
 * de son portrait ; un identifiant de skin vaut `championId * 1000 + numéro`.
 */
export function loadingArt(catalog: Catalog | null, championId: number, skinId: number): string | undefined {
  return championArt("loading", catalog, championId, skinId);
}

function championArt(kind: "loading" | "splash", catalog: Catalog | null, championId: number, skinId: number): string | undefined {
  const key = catalog?.championImages[championId]?.match(/\/champion\/([A-Za-z0-9]+)\.png$/)?.[1];
  const num = skinId - championId * 1000;
  if (!key || num < 0 || num >= 1000) return undefined;
  return `${DDRAGON}/cdn/img/champion/${kind}/${ART_KEYS[key] ?? key}_${num}.jpg`;
}

export type View = "skins" | "champions";
export type Status = "all" | "owned" | "missing";
export type Availability = "current" | "legacy";

/** Raretés, de la plus courante à la plus rare. */
export const RARITIES: readonly SkinRarity[] = [
  "standard",
  "rare",
  "epic",
  "legendary",
  "mythic",
  "ultimate",
  "exalted",
  "transcendent",
];
export const AVAILABILITIES: readonly Availability[] = ["current", "legacy"];

export const rarityLabel = (r: SkinRarity): string => t(`collection.rarity.${r}`);

export interface Item {
  id: number;
  championId: number;
  name: string;
  /** Nom du champion (le sien pour un champion). */
  champion: string;
  owned: boolean;
  rarity: SkinRarity | null;
  line: string | null;
  legacy: boolean | null;
  worlds: boolean;
  /** Prix actuel en boutique, en RP. */
  price: number | null;
  acquiredAt: number | null;
  image: string | undefined;
  /** Grande illustration (visionneuse). */
  splash: string | undefined;
  /** Portrait du champion, si le visuel échoue. */
  portrait: string | undefined;
}

export function items(collection: Collection, view: View, catalog: Catalog | null): Item[] {
  const lcuNames = new Map(collection.champions.map((c) => [c.id, c.name]));
  const nameOf = (id: number) => championName(catalog, id, lcuNames.get(id) ?? "");
  const portraitOf = (id: number) => championImage(catalog, id, "");
  if (view === "champions") {
    return collection.champions.map((c) => ({
      id: c.id,
      championId: c.id,
      name: nameOf(c.id),
      champion: nameOf(c.id),
      owned: c.owned,
      rarity: null,
      line: null,
      legacy: null,
      worlds: false,
      price: null,
      acquiredAt: c.acquiredAtMs,
      image: loadingArt(catalog, c.id, c.id * 1000),
      splash: championArt("splash", catalog, c.id, c.id * 1000),
      portrait: portraitOf(c.id),
    }));
  }
  return collection.skins.map((s) => ({
    id: s.id,
    championId: s.championId,
    name: s.name,
    champion: nameOf(s.championId),
    owned: s.owned,
    rarity: s.rarity,
    line: s.line,
    legacy: s.legacy,
    worlds: s.worlds,
    price: s.priceRp,
    acquiredAt: s.acquiredAtMs,
    image: loadingArt(catalog, s.championId, s.id),
    splash: championArt("splash", catalog, s.championId, s.id),
    portrait: portraitOf(s.championId),
  }));
}

export interface Filters {
  query: string;
  status: Status;
  /** `""` = tous. */
  champion: string;
  line: string;
  worlds: boolean;
  /** Cases cochées ; aucune = pas de filtre. */
  rarities: readonly SkinRarity[];
  availability: readonly Availability[];
  role: Role | null;
}

export const NO_FILTERS: Filters = {
  query: "",
  status: "all",
  champion: "",
  line: "",
  worlds: false,
  rarities: [],
  availability: [],
  role: null,
};

/** Nombre de filtres en service. */
export const activeCount = (f: Filters): number =>
  [f.query.trim() !== "", f.status !== "all", f.champion !== "", f.line !== "", f.worlds, f.rarities.length > 0, f.availability.length > 0, f.role !== null].filter(Boolean).length;

export const availabilityOf = (i: Item): Availability | null => (i.legacy === null ? null : i.legacy ? "legacy" : "current");

/** La recherche ignore accents et casse, sur le nom et sur celui du champion. */
export function filterItems(list: readonly Item[], f: Filters, roles: ReadonlyMap<number, ReadonlySet<Role>> | null): Item[] {
  const q = fold(f.query.trim());
  return list.filter((i) => {
    const availability = availabilityOf(i);
    return (
      (f.status === "all" || i.owned === (f.status === "owned")) &&
      (f.champion === "" || String(i.championId) === f.champion) &&
      (f.line === "" || i.line === f.line) &&
      (!f.worlds || i.worlds) &&
      (f.rarities.length === 0 || (i.rarity !== null && f.rarities.includes(i.rarity))) &&
      (f.availability.length === 0 || (availability !== null && f.availability.includes(availability))) &&
      (f.role === null || !roles || (roles.get(i.championId)?.has(f.role) ?? false)) &&
      (q === "" || fold(i.name).includes(q) || fold(i.champion).includes(q))
    );
  });
}

export interface Tally {
  owned: number;
  total: number;
  label: string;
}

/** Possédés et total par valeur ; les skins sans valeur sont ignorés. */
export function tally(list: readonly Item[], value: (i: Item) => string | null, label: (i: Item, v: string) => string): Map<string, Tally> {
  const out = new Map<string, Tally>();
  for (const item of list) {
    const v = value(item);
    if (v === null) continue;
    let entry = out.get(v);
    if (!entry) out.set(v, (entry = { owned: 0, total: 0, label: label(item, v) }));
    entry.total += 1;
    if (item.owned) entry.owned += 1;
  }
  return out;
}

export type SortBy = "acquired" | "name" | "champion" | "rarity" | "price";
export type SortDir = "asc" | "desc";
/** Sens proposé en choisissant un tri : le plus récent, le plus rare et le plus cher d'abord. */
export const DEFAULT_DIR: Record<SortBy, SortDir> = { acquired: "desc", name: "asc", champion: "asc", rarity: "desc", price: "desc" };

const byName = (a: Item, b: Item) => a.name.localeCompare(b.name, LANG);

const SORT_VALUE: Record<"acquired" | "rarity" | "price", (i: Item) => number | null> = {
  acquired: (i) => i.acquiredAt,
  rarity: (i) => (i.rarity === null ? null : RARITIES.indexOf(i.rarity)),
  price: (i) => i.price,
};

/** Une valeur inconnue reste à la fin dans les deux sens ; à égalité, par nom. */
export function sortItems(list: readonly Item[], by: SortBy, dir: SortDir): Item[] {
  const sign = dir === "asc" ? 1 : -1;
  return [...list].sort((a, b) => {
    if (by === "name") return sign * byName(a, b);
    if (by === "champion") return sign * a.champion.localeCompare(b.champion, LANG) || a.id - b.id;
    const x = SORT_VALUE[by](a);
    const y = SORT_VALUE[by](b);
    if (x === null || y === null) return x === y ? byName(a, b) : x === null ? 1 : -1;
    return sign * (x - y) || byName(a, b);
  });
}

export type GroupBy = "none" | "year" | "champion" | "line" | "rarity";

export interface Group {
  key: string;
  /** `""` : pas de titre (aucun groupement). */
  title: string;
  owned: number;
  items: Item[];
}

/** Clé de rangement et titre d'un groupe ; `rank` place les groupes entre eux. */
function place(item: Item, by: GroupBy, dir: SortDir): { key: string; title: string; rank: number } {
  if (by === "champion") return { key: item.champion, title: item.champion, rank: 0 };
  if (by === "line") {
    return item.line === null
      ? { key: "", title: t("collection.group.noLine"), rank: 1 }
      : { key: item.line, title: item.line, rank: 0 };
  }
  if (by === "rarity") {
    return item.rarity === null
      ? { key: "", title: t("collection.group.noRarity"), rank: RARITIES.length }
      : { key: item.rarity, title: rarityLabel(item.rarity), rank: RARITIES.indexOf(item.rarity) };
  }
  if (by === "year") {
    if (item.acquiredAt !== null) {
      const year = new Date(item.acquiredAt).getFullYear();
      return { key: String(year), title: t("collection.group.year", { year }), rank: dir === "asc" ? year : -year };
    }
    return item.owned
      ? { key: "undated", title: t("collection.group.undated"), rank: 1e4 }
      : { key: "missing", title: t("collection.group.missing"), rank: 1e4 + 1 };
  }
  return { key: "", title: "", rank: 0 };
}

/** Les cartes gardent l'ordre reçu à l'intérieur de chaque groupe. */
export function groupItems(list: readonly Item[], by: GroupBy, dir: SortDir): Group[] {
  const groups = new Map<string, Group & { rank: number }>();
  for (const item of list) {
    const { key, title, rank } = place(item, by, dir);
    let group = groups.get(key);
    if (!group) groups.set(key, (group = { key, title, rank, owned: 0, items: [] }));
    group.items.push(item);
    if (item.owned) group.owned += 1;
  }
  return [...groups.values()].sort((a, b) => a.rank - b.rank || a.title.localeCompare(b.title, LANG));
}

export const rp = (n: number): string => t("collection.rp", { n: count(n) });

/**
 * Somme des prix actuels en boutique des skins possédés (ce n'est pas ce qui a été payé).
 * `null` quand le client ne donne aucun prix.
 */
export function shopValue(skins: Collection["skins"]): { rp: number; unpriced: number } | null {
  if (!skins.some((s) => s.priceRp !== null)) return null;
  const owned = skins.filter((s) => s.owned);
  return {
    rp: owned.reduce((sum, s) => sum + (s.priceRp ?? 0), 0),
    unpriced: owned.filter((s) => s.priceRp === null).length,
  };
}

export function rolesByChampion(entries: readonly TierEntry[]): Map<number, Set<Role>> {
  const out = new Map<number, Set<Role>>();
  for (const e of entries) out.set(e.championId, (out.get(e.championId) ?? new Set<Role>()).add(e.role));
  return out;
}
