import type { Ability } from "../../generated/Ability";
import { nameOr } from "../../format";
import type { Catalog } from "../../generated/Catalog";
import type { ChampionDetails } from "../../generated/ChampionDetails";
import type { ChampionStats } from "../../generated/ChampionStats";
import { t } from "../../i18n";
import BuildCard, { buildHint } from "../build/BuildCard";
import BuildPath from "../build/BuildPath";
import { buildsOf, suitesOf, withBuild } from "../build/builds";
import { Rune, SkillOrder, Spells } from "./Icons";

/** Fragments proposés par le jeu, ligne par ligne (Data Dragon ne les publie pas). */
export const SHARD_ROWS = [
  [5008, 5005, 5007],
  [5008, 5010, 5001],
  [5011, 5013, 5001],
];

interface Props {
  stats: ChampionStats;
  catalog: Catalog | null;
  onImport?: () => void;
  /** Sorts du champion, pour les icônes de l'ordre à monter. */
  kit?: readonly Ability[];
  /** Pour les objets au choix après le core. */
  details?: ChampionDetails | null;
  /** Build choisi parmi ceux du serveur. */
  picked?: number;
  onPick?: (index: number) => void;
  suite?: number;
  onPickSuite?: (index: number) => void;
}

/** Les builds joués au choix et leur panneau : runes, sorts et compétences, objets dans l'ordre d'achat. */
export default function BuildSection({ stats: base, catalog, onImport, kit = [], details = null, picked = 0, onPick, suite, onPickSuite }: Props) {
  const builds = buildsOf(base);
  const active = builds[picked] ? picked : 0;
  const stats = withBuild(base, active);
  // Un seul build : ses suites d'objets disent déjà tout ce que dirait la carte.
  const single = builds.length > 1;
  const suites = !single && suitesOf(stats).length > 0;
  const page = stats.runes.value;
  const taken = new Set(page.perkIds);
  const tree = (id: number) => catalog?.runeTrees?.find((s) => s.id === id);
  const runeRows = (styleId: number, rows: number[][], cls: string) => (
    <div className={`fx-tree ${cls}`} role="group" aria-label={nameOr(catalog?.runeNames, styleId)}>
      {rows.map((row, i) => (
        <div className="cp-rune-row" key={i}>
          {row.map((id) => (
            <Rune key={id} id={id} catalog={catalog} on={taken.has(id)} />
          ))}
        </div>
      ))}
    </div>
  );
  // Sans les arbres (catalogue pas encore chargé) : seules les runes prises.
  const primary = tree(page.primaryStyleId)?.slots ?? page.perkIds.slice(0, 4).map((id) => [id]);
  const secondary = tree(page.subStyleId)?.slots.slice(1) ?? page.perkIds.slice(4).map((id) => [id]);

  return (
    <section className="cp-build" aria-label={t("champpage.build")}>
      <div className="fx-build-head" hidden={suites && !onImport}>
        {!suites && (
          <ul className="bcards" aria-label={t("draft.builds")}>
            {builds.map((b, i) => (
              <li key={i}>
                {builds.length === 1 ? (
                  <div className="bcard">
                    <BuildCard build={b} all={builds} catalog={catalog} baseline={base.coreBaseline} />
                  </div>
                ) : (
                  <button type="button" className="bcard" aria-pressed={active === i} {...buildHint(b, catalog, base.coreBaseline)} onClick={() => onPick?.(i)}>
                    <BuildCard build={b} all={builds} catalog={catalog} baseline={base.coreBaseline} />
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        {onImport && (
          <button type="button" className="cp-import" onClick={onImport}>
            {t("champpage.import")}
          </button>
        )}
      </div>
      <div className="fx-panel">
        <div className="fx-runes">
          {runeRows(page.primaryStyleId, primary, "primary")}
          <div>
            {runeRows(page.subStyleId, secondary, "sub")}
            <div className="fx-tree shards" role="group" aria-label={t("champpage.shards")}>
              {SHARD_ROWS.map((row, i) => (
                <div className="cp-rune-row" key={i}>
                  {row.map((id) => (
                    <Rune key={id} id={id} catalog={catalog} on={page.shardIds[i] === id} />
                  ))}
                </div>
              ))}
            </div>
          </div>
        </div>
        <div className="fx-mid">
          <h3>{t("build.spells")}</h3>
          <Spells ids={stats.spells.value} catalog={catalog} />
          <h3>{t("build.skills")}</h3>
          <SkillOrder order={stats.skillMaxOrder} kit={kit} label={t("champpage.order")} />
        </div>
        <BuildPath single={single} stats={stats} details={details} catalog={catalog} suite={suite} onPickSuite={onPickSuite} />
      </div>
    </section>
  );
}
