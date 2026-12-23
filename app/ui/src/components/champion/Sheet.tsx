import type { BaseStats } from "../../generated/BaseStats";
import type { Catalog } from "../../generated/Catalog";
import { numberFormat, t, type TKey } from "../../i18n";

const whole = numberFormat({ maximumFractionDigits: 0 });
const fine = numberFormat({ maximumFractionDigits: 3 });
/** Niveau 18 : la croissance de Riot vaut exactement 17 fois le gain par niveau à ce niveau. */
const LEVELS = 17;

const ROWS: readonly [TKey, (s: BaseStats) => [number, number | null]][] = [
  ["sheet.hp", (s) => [s.hp, s.hp + LEVELS * s.hpPerLevel]],
  ["sheet.mp", (s) => [s.mp, s.mp + LEVELS * s.mpPerLevel]],
  ["sheet.armor", (s) => [s.armor, s.armor + LEVELS * s.armorPerLevel]],
  ["sheet.mr", (s) => [s.magicResist, s.magicResist + LEVELS * s.magicResistPerLevel]],
  ["sheet.ad", (s) => [s.attackDamage, s.attackDamage + LEVELS * s.attackDamagePerLevel]],
  ["sheet.as", (s) => [s.attackSpeed, s.attackSpeed * (1 + (LEVELS * s.attackSpeedPerLevel) / 100)]],
  ["sheet.ms", (s) => [s.moveSpeed, null]],
  ["sheet.range", (s) => [s.range, null]],
];

const TAGS: Record<string, TKey> = {
  Assassin: "sheet.tag.Assassin",
  Fighter: "sheet.tag.Fighter",
  Mage: "sheet.tag.Mage",
  Marksman: "sheet.tag.Marksman",
  Support: "sheet.tag.Support",
  Tank: "sheet.tag.Tank",
};

/** Fiche d'un champion : rôles et statistiques de base, d'après Data Dragon. Les sorts sont en tête de page. */
export default function Sheet({ championId, catalog }: { championId: number; catalog: Catalog | null }) {
  const stats = catalog?.championStats?.[championId];
  if (!stats) return null;
  const value = (v: number) => (v < 10 ? fine : whole).format(v);
  return (
    <section className="card sheet" aria-label={t("sheet.title")}>
      <h2>{t("sheet.title")}</h2>
      <p className="muted">{[...stats.tags.map((tag) => (TAGS[tag] ? t(TAGS[tag]) : tag)), stats.resource].filter(Boolean).join(" · ")}</p>
      <table className="sheet-stats">
        <thead>
          <tr>
            <th scope="col">{t("sheet.stat")}</th>
            <th scope="col">{t("sheet.level", { n: 1 })}</th>
            <th scope="col">{t("sheet.level", { n: LEVELS + 1 })}</th>
          </tr>
        </thead>
        <tbody>
          {ROWS.map(([label, of]) => {
            const [first, last] = of(stats);
            return (
              <tr key={label}>
                <th scope="row">{t(label)}</th>
                <td>{value(first)}</td>
                <td>{last === null ? "\u2014" : value(last)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
