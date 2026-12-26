import { tip } from "../../ui/Tips";
import Icon from "../Icon";
import { count, nameOr, pct, toned } from "../../format";
import type { Ability } from "../../generated/Ability";
import type { Catalog } from "../../generated/Catalog";
import type { ChampionDetails } from "../../generated/ChampionDetails";
import type { ChampionStats } from "../../generated/ChampionStats";
import { t, type TKey } from "../../i18n";
import { Items, Rune, SkillOrder, Spells } from "./Icons";
import { Fragment } from "react";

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
  /** Objets par emplacement (1er à 5e), pour les options de fin de build. */
  slots?: ChampionDetails["itemSlots"];
}

export type BuildTone = "up" | "down" | null;

/**
 * Couleur d'un taux de build : son écart à la moyenne du champion sur les mêmes
 * parties à trois objets (les builds finis gagnent plus que 50 %). Neutre sans
 * cette moyenne, à égalité ou sur un petit échantillon.
 */
export function buildTone(winRate: number, games: number, baseline: number | undefined): BuildTone {
  // Comparés tels qu'ils s'écrivent, au dixième de point.
  const written = (rate: number) => Math.round(rate * 1000);
  if (baseline === undefined || !toned(games) || written(winRate) === written(baseline)) return null;
  return winRate > baseline ? "up" : "down";
}

/** La même chose en toutes lettres ; `null` sans moyenne. */
export function baselineNote(tone: BuildTone, baseline: number | undefined): string | null {
  if (baseline === undefined) return null;
  const average = t("uxmeta.baseline", { rate: pct(baseline) });
  return tone ? `${t(tone === "up" ? "uxmeta.above" : "uxmeta.below")} · ${average}` : average;
}

/** Repère lisible sans la couleur. */
export const ToneMark = ({ tone }: { tone: BuildTone }) => tone && <span aria-hidden="true">{tone === "up" ? "▲ " : "▼ "}</span>;

/** « 38 parties », suivi de « indicatif » quand l'échantillon est petit. */
export const gamesNote = (games: number): string =>
  `${t("champpage.games", { n: count(games) })}${toned(games) ? "" : ` · ${t("uxmeta.indicative")}`}`;

/** Options montrées pour le 4e puis le 5e objet. */
const OPTIONS: readonly [TKey, number][] = [["champpage.fourth", 2], ["champpage.fifth", 3]];

/** Onglet du build principal et son panneau : runes, sorts et compétences, bottes et départ, chemin d'objets. */
export default function BuildSection({ stats, catalog, onImport, kit = [], slots = [] }: Props) {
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
  const head = stats.coreItems.value.slice(0, 2);
  const tone = buildTone(stats.coreItems.winRate, stats.coreItems.games, stats.coreBaseline);

  return (
    <section className="cp-build" aria-label={t("champpage.build")}>
      <div className="fx-build-head">
        <div className="fx-build-tab">
          <Items ids={head} catalog={catalog} />
          <span className="fx-build-name">
            <strong>{head[0] === undefined ? t("champpage.build") : `${nameOr(catalog?.runeNames, page.perkIds[0]!)} · ${nameOr(catalog?.itemNames, head[0])}`}</strong>
            <small>{gamesNote(stats.coreItems.games)}</small>
          </span>
          <span className={tone === "up" ? "cp-pill" : tone === "down" ? "cp-pill down" : "cp-pill plain"} {...tip(baselineNote(tone, stats.coreBaseline))}>
            <ToneMark tone={tone} />
            {pct(stats.coreItems.winRate)}
            {stats.coreBaseline !== undefined && <span className="sr-only">{baselineNote(tone, stats.coreBaseline)}</span>}
          </span>
        </div>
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
          <h3>{t("fiche.spells")}</h3>
          <Spells ids={stats.spells.value} catalog={catalog} />
          <h3>{t("champpage.skillOrder")}</h3>
          <SkillOrder order={stats.skillMaxOrder} kit={kit} label={t("champpage.order")} />
        </div>
        <div className="fx-mid narrow">
          <h3>{t("champpage.boots")}</h3>
          {stats.boots ? <Items ids={[stats.boots.value]} catalog={catalog} /> : <span className="muted">{"\u2014"}</span>}
          <h3>{t("fiche.start")}</h3>
          <Items ids={stats.startItems.value} catalog={catalog} />
        </div>
        <div>
          <h3 className="fx-path-title">{t("build.core")}</h3>
          <div className="fx-path">
            <Items ids={stats.coreItems.value} catalog={catalog} arrows />
            {OPTIONS.map(([label, most], i) => {
              const rows = (slots[3 + i] ?? []).filter((r) => !stats.coreItems.value.includes(r.value)).slice(0, most);
              if (rows.length === 0) return null;
              return (
                <Fragment key={label}>
                  <span className="cp-chev" aria-hidden="true">
                    <Icon name="chevronRight" size={11} />
                  </span>
                  <div className="fx-late" role="group" aria-label={t(label)}>
                    {rows.map((r) => (
                      // Un pourcentage ne va pas sans son effectif : les deux dans la bulle.
                      <span key={r.value} {...tip(`${pct(r.winRate)} · ${t("champpage.games", { n: count(r.games) })}`)}>
                        <Items ids={[r.value]} catalog={catalog} />
                        <span className="sr-only">
                          {pct(r.winRate)} {t("champpage.games", { n: count(r.games) })}
                        </span>
                      </span>
                    ))}
                  </div>
                </Fragment>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
