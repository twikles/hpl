import { tip } from "../../ui/Tips";
import { runeTitle } from "../../profile-format";
import type { ReactNode } from "react";
import { completeSkillPath, count, nameOr, pct, STATS_ERROR_TEXT } from "../../format";
import type { Ability } from "../../generated/Ability";
import type { AppState } from "../../generated/AppState";
import type { Catalog } from "../../generated/Catalog";
import type { ChampionStats } from "../../generated/ChampionStats";
import type { Skill } from "../../generated/Skill";
import { t } from "../../i18n";
import { SHARD_ROWS } from "../champion/BuildSection";
import GameIcon from "../GameIcon";
import { SkillIcon } from "../SkillGrid";
import TreeRow from "../TreeRow";

export function Imported({ on }: { on: boolean }) {
  return on ? <span className="sx-imported">{t("draft.imported")}</span> : null;
}

const KEYS: Skill[] = ["Q", "W", "E", "R"];

function Skills({ stats, kit }: { stats: ChampionStats; kit: Ability[] }) {
  const path = completeSkillPath(stats.skillPath.value, stats.skillMaxOrder);
  return (
    <div className="sx-skills">
      <header className="sx-head">
        <h3>{t("draft.skillOrder")}</h3>
        <small>{t("champpage.games", { n: count(stats.skillPath.games) })}</small>
      </header>
      <p className="sx-order">
        {stats.skillMaxOrder.map((k, i) => {
          const ability = kit.find((a) => a.key === k);
          return (
            <span key={k} {...tip(ability?.name)}>
              {i > 0 && <i aria-hidden="true">›</i>}
              <GameIcon src={ability?.image} fallback={null} />
              <strong>{k}</strong>
            </span>
          );
        })}
      </p>
      <div className="sx-levels" role="img" aria-label={t("skills.aria", { path: path.join(" ") })}>
        {KEYS.map((k) => (
          <div key={k}>
            <span>
              <SkillIcon ability={kit.find((a) => a.key === k)} />
              {k}
            </span>
            {path.map((s, i) => (
              <span key={i} className={s === k ? "on" : undefined}>
                {s === k ? i + 1 : ""}
              </span>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

interface Props {
  state: AppState;
  /** Stats avec la variante choisie appliquée. */
  stats: ChampionStats | null;
  catalog: Catalog | null;
  kit: Ability[];
  onRetry(): void;
  /** Import : bouton, import automatique et dernier résultat. */
  tools?: ReactNode;
}

/** Centre : les deux arbres (runes prises en couleur), les fragments et les compétences. */
export default function Runes({ state, stats, catalog, kit, onRetry, tools }: Props) {
  const { labels } = state;
  const name = (id: number) => nameOr(labels?.runeNames, id);
  const icon = (id: number) => labels?.runeIcons?.[id] ?? catalog?.runeIcons?.[id];

  if (!stats) {
    const blocked = state.statsError ? STATS_ERROR_TEXT[state.statsError] : state.loading ? t("runes.loading") : t("runes.noStats");
    return (
      <section className="sx-center" aria-label={t("runes.aria")}>
        {tools && <header className="sx-runes-head">{tools}</header>}
        <div className="notice-row">
          <p className="notice" id="import-blocked" role={state.statsError ? "alert" : "status"}>
            {blocked}
          </p>
          {state.statsError && (
            <button type="button" className="seg" onClick={onRetry}>
              {t("common.retry")}
            </button>
          )}
        </div>
        {state.loading && !state.statsError && (
          <div className="sx-skel-trees" aria-hidden="true">
            {Array.from({ length: 12 }, (_, i) => (
              <span key={i} className="skel" />
            ))}
          </div>
        )}
      </section>
    );
  }

  const page = stats.runes.value;
  const taken = new Set(page.perkIds);
  const tree = (style: number, perks: number[], primary: boolean) => {
    const known = catalog?.runeTrees?.find((s) => s.id === style)?.slots;
    // L'arbre secondaire ne propose pas de rune clé ; sans catalogue, seulement les runes prises.
    const slots = known ? known.slice(primary ? 0 : 1) : perks.map((id) => [id]);
    const rows = slots.map((slot) => slot.slice());
    // Une rune prise absente de l'arbre connu reste visible.
    for (const id of perks) if (!rows.some((r) => r.includes(id))) rows.push([id]);
    return (
      <div className={primary ? "sx-tree primary" : "sx-tree"}>
        <TreeRow chosen={style} catalog={catalog} icon={icon} without={primary ? undefined : page.primaryStyleId} />
        <h4 className="sr-only">
          {!catalog?.runeTrees?.length && <GameIcon src={icon(style)} fallback={null} />}
          {name(style)}
        </h4>
        {rows.map((row, i) => (
          <div className={primary && i === 0 ? "sx-slot key" : "sx-slot"} key={i}>
            {row.map((id) => (
              <span key={id} className={taken.has(id) ? "sx-rune on" : "sx-rune"} {...tip(runeTitle(catalog, id, taken.has(id) ? name(id) : nameOr(catalog?.runeNames, id)))}>
                <GameIcon src={icon(id)} fallback={<span className="sx-dot" />} />
                {taken.has(id) && <span className="sr-only">{name(id)}</span>}
              </span>
            ))}
          </div>
        ))}
      </div>
    );
  };

  return (
    <section className="sx-center" aria-label={t("runes.aria")}>
      <header className="sx-runes-head">
        <h3>{t("runes.title")}</h3>
        <Imported on={state.lastImport?.result.runes === "ok"} />
        <small className="sr-only">{t("runes.meta", { wr: pct(stats.runes.winRate), share: pct(stats.games ? stats.runes.games / stats.games : 0) })}</small>
        {tools}
      </header>
      {(stats.fromPreviousPatch || stats.lowData) && (
        <div className="flags">
          {stats.fromPreviousPatch && (
            <div className="banner" role="note">
              {t("runes.previousPatch")} <span className="mono muted">· {stats.patch}</span>
            </div>
          )}
          {stats.lowData && <span className="badge">{t("runes.lowData")}</span>}
        </div>
      )}
      <div className="sx-trees">
        {tree(page.primaryStyleId, page.perkIds.slice(0, 4), true)}
        <div>
          {tree(page.subStyleId, page.perkIds.slice(4), false)}
          <div className="sx-shards">
            <span className="label sr-only">{t("runes.shards")}</span>
            {SHARD_ROWS.map((row, i) => {
              const chosen = page.shardIds[i];
              // Un fragment pris absent de la grille connue reste visible.
              const ids = chosen !== undefined && !row.includes(chosen) ? [...row.slice(0, 2), chosen] : row;
              return (
                <div className="sx-shard-row" key={i}>
                  {ids.map((id) => (
                    <span key={id} className={id === chosen ? "sx-rune on" : "sx-rune"} {...tip(id === chosen ? name(id) : nameOr(catalog?.runeNames, id))}>
                      <GameIcon src={icon(id)} fallback={<span className="sx-dot" />} />
                      {id === chosen && <span className="sr-only">{name(id)}</span>}
                    </span>
                  ))}
                </div>
              );
            })}
          </div>
        </div>
      </div>
      <Skills stats={stats} kit={kit} />
    </section>
  );
}
