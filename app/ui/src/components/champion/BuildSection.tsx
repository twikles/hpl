import { tip } from "../../ui/Tips";
import CopyImage from "../CopyImage";
import { championImage, championName } from "../../profile-format";
import { completeSkillPath, count, nameOr, pct, toned, ROLE_LABEL } from "../../format";
import type { Ability } from "../../generated/Ability";
import type { Catalog } from "../../generated/Catalog";
import type { ChampionDetails } from "../../generated/ChampionDetails";
import type { ChampionStats } from "../../generated/ChampionStats";
import { t } from "../../i18n";
import SkillGrid from "../SkillGrid";
import TreeRow from "../TreeRow";
import { Items, Rune, Spells } from "./Icons";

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

/** Options montrées pour chacun des 4e et 5e objets. */
const OPTIONS = 3;

/** Onglet du build principal et son panneau : runes, sorts, compétences, objets. */
export default function BuildSection({ stats, catalog, onImport, kit = [], slots = [] }: Props) {
  const page = stats.runes.value;
  const taken = new Set(page.perkIds);
  const tree = (id: number) => catalog?.runeTrees?.find((s) => s.id === id);
  const runeRows = (styleId: number, slots: number[][], name: string) => (
    <div className="cp-tree" role="group" aria-label={name}>
      {catalog?.runeTrees?.length ? <TreeRow chosen={styleId} catalog={catalog} /> : <Rune id={styleId} catalog={catalog} on />}
      {/* La rangée ne dit rien aux lecteurs d'écran : le nom du groupe le fait. */}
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
  const tone = buildTone(stats.coreItems.winRate, stats.coreItems.games, stats.coreBaseline);

  return (
    <section className="cp-build" aria-label={t("champpage.build")}>
      <div className="cp-build-tab">
        <Items ids={head} catalog={catalog} />
        <span className="cp-build-name">
          <strong>{head[0] === undefined ? t("champpage.build") : `${nameOr(catalog?.runeNames, page.perkIds[0]!)} · ${nameOr(catalog?.itemNames, head[0])}`}</strong>
          <small>{gamesNote(stats.coreItems.games)}</small>
        </span>
        <span className={tone === "up" ? "cp-pill" : tone === "down" ? "cp-pill down" : "cp-pill plain"} {...tip(baselineNote(tone, stats.coreBaseline))}>
          <ToneMark tone={tone} />
          {pct(stats.coreItems.winRate)}
          {stats.coreBaseline !== undefined && <span className="sr-only">{baselineNote(tone, stats.coreBaseline)}</span>}
        </span>
        <CopyImage
          card={() => ({
            title: `${championName(catalog, stats.championId, "")} \u00b7 ${ROLE_LABEL[stats.role]}`,
            subtitle: `${t("champpage.patchChip", { patch: stats.patch })} \u00b7 ${t("champpage.games", { n: count(stats.coreItems.games) })} \u00b7 ${pct(stats.coreItems.winRate)}`,
            image: championImage(catalog, stats.championId, ""),
            rows: [
              [t("runes.title"), page.perkIds.map((id) => nameOr(catalog?.runeNames, id)).slice(0, 4).join(", ")],
              ["", page.perkIds.map((id) => nameOr(catalog?.runeNames, id)).slice(4).join(", ")],
              [t("build.spells"), stats.spells.value.map((id) => nameOr(catalog?.spellNames, id)).join(", ")],
              [t("build.skills"), stats.skillMaxOrder.join(" > ")],
              [t("build.start"), stats.startItems.value.map((id) => nameOr(catalog?.itemNames, id)).join(", ")],
              [t("build.core"), stats.coreItems.value.map((id) => nameOr(catalog?.itemNames, id)).join(" > ")],
            ],
          })}
        />
      </div>
      <div className="cp-panel">
        <div className="cp-runes">
          {runeRows(page.primaryStyleId, primary, nameOr(catalog?.runeNames, page.primaryStyleId))}
          {runeRows(page.subStyleId, secondary, nameOr(catalog?.runeNames, page.subStyleId))}
          <div className="cp-tree shards" role="group" aria-label={t("champpage.shards")}>
            {SHARD_ROWS.map((row, i) => (
              <div className="cp-rune-row" key={i}>
                {row.map((id) => (
                  <Rune key={id} id={id} catalog={catalog} on={page.shardIds[i] === id} />
                ))}
              </div>
            ))}
          </div>
        </div>
        <div className="cp-mid">
          <h3>{t("build.spells")}</h3>
          <Spells ids={stats.spells.value} catalog={catalog} />
          <h3>{t("build.skills")}</h3>
          <ol className="cp-order" aria-label={t("champpage.order")}>
            {stats.skillMaxOrder.map((key) => {
              const ability = kit.find((a) => a.key === key);
              return (
                <li key={key} {...tip(ability?.name)}>
                  {ability && <img src={ability.image} alt="" width="28" height="28" />}
                  <strong>{key}</strong>
                  {ability && <span className="sr-only">{ability.name}</span>}
                </li>
              );
            })}
          </ol>
          <SkillGrid prefix={path} maxOrder={stats.skillMaxOrder} kit={kit} />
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
          {(["champpage.fourth", "champpage.fifth"] as const).map((label, i) => {
            const rows = (slots[3 + i] ?? []).slice(0, OPTIONS);
            if (rows.length === 0) return null;
            return (
              <div key={label} className="cp-late" role="group" aria-label={t(label)}>
                <h3>{t(label)}</h3>
                {rows.map((r) => (
                  <span key={r.value} className="cp-late-item">
                    <Items ids={[r.value]} catalog={catalog} />
                    <small>{pct(r.winRate)}</small>
                    <small>{t("champpage.games", { n: count(r.games) })}</small>
                  </span>
                ))}
              </div>
            );
          })}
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
