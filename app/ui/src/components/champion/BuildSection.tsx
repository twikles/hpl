import { completeSkillPath, count, nameOr, pct } from "../../format";
import type { Catalog } from "../../generated/Catalog";
import type { ChampionStats } from "../../generated/ChampionStats";
import { t } from "../../i18n";
import SkillGrid from "../SkillGrid";
import { Items, Rune, Spells } from "./Icons";

/** Fragments proposés par le jeu, ligne par ligne (Data Dragon ne les publie pas). */
const SHARD_ROWS = [
  [5008, 5005, 5007],
  [5008, 5010, 5001],
  [5011, 5013, 5001],
];

interface Props {
  stats: ChampionStats;
  catalog: Catalog | null;
  onImport?: () => void;
}

/** Onglet du build principal et son panneau : runes, sorts, compétences, objets. */
export default function BuildSection({ stats, catalog, onImport }: Props) {
  const page = stats.runes.value;
  const taken = new Set(page.perkIds);
  const tree = (id: number) => catalog?.runeTrees?.find((s) => s.id === id);
  const runeRows = (styleId: number, slots: number[][], name: string) => (
    <div className="cp-tree" role="group" aria-label={name}>
      <Rune id={styleId} catalog={catalog} on />
      {slots.map((slot, i) => (
        <div className="cp-rune-row" key={i}>
          {slot.map((id) => (
            <Rune key={id} id={id} catalog={catalog} on={taken.has(id)} />
          ))}
        </div>
      ))}
    </div>
  );
  // Sans les arbres (catalogue pas encore chargé) : seules les runes prises.
  const primary = tree(page.primaryStyleId)?.slots ?? page.perkIds.slice(0, 4).map((id) => [id]);
  const secondary = tree(page.subStyleId)?.slots.slice(1) ?? page.perkIds.slice(4).map((id) => [id]);
  const head = stats.coreItems.value.slice(0, 2);
  const path = completeSkillPath(stats.skillPath.value, stats.skillMaxOrder);

  return (
    <section className="cp-build" aria-label={t("champpage.build")}>
      <div className="cp-build-tab">
        <Items ids={head} catalog={catalog} />
        <span className="cp-build-name">
          <strong>{head[0] === undefined ? t("champpage.build") : nameOr(catalog?.itemNames, head[0])}</strong>
          <small>{t("champpage.games", { n: count(stats.coreItems.games) })}</small>
        </span>
        <span className="cp-pill">{pct(stats.coreItems.winRate)}</span>
      </div>
      <div className="cp-panel">
        <div className="cp-runes">
          {runeRows(page.primaryStyleId, primary, nameOr(catalog?.runeNames, page.primaryStyleId))}
          {runeRows(page.subStyleId, secondary, nameOr(catalog?.runeNames, page.subStyleId))}
          <div className="cp-tree shards" role="group" aria-label={t("champpage.shards")}>
            {SHARD_ROWS.map((row, i) => (
              <div className="cp-rune-row" key={i}>
                {row.map((id) => (
                  <span key={id} className={page.shardIds[i] === id ? "cp-shard on" : "cp-shard"} title={nameOr(catalog?.runeNames, id)} />
                ))}
              </div>
            ))}
            <span className="sr-only">{page.shardIds.map((id) => nameOr(catalog?.runeNames, id)).join(", ")}</span>
          </div>
        </div>
        <div className="cp-mid">
          <h3>{t("build.spells")}</h3>
          <Spells ids={stats.spells.value} catalog={catalog} />
          <h3>{t("build.skills")}</h3>
          <span className="cp-order">{stats.skillMaxOrder.join(" \u203a ")}</span>
          <SkillGrid prefix={path} maxOrder={stats.skillMaxOrder} />
        </div>
        <div className="cp-mid">
          <h3>{t("champpage.boots")}</h3>
          {stats.boots ? <Items ids={[stats.boots.value]} catalog={catalog} /> : <span className="muted">{"\u2014"}</span>}
          <h3>{t("build.start")}</h3>
          <Items ids={stats.startItems.value} catalog={catalog} />
        </div>
        <div className="cp-core">
          <h3>{t("build.core")}</h3>
          <Items ids={stats.coreItems.value} catalog={catalog} arrows />
          {onImport && (
            <button type="button" className="cp-import" onClick={onImport}>
              {t("champpage.import")}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
