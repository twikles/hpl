import { tip } from "../../ui/Tips";
import { runeTitle } from "../../profile-format";
import type { ReactNode } from "react";
import { nameOr, pct, STATS_ERROR_TEXT } from "../../format";
import type { AppState } from "../../generated/AppState";
import type { Catalog } from "../../generated/Catalog";
import type { ChampionStats } from "../../generated/ChampionStats";
import { t } from "../../i18n";
import { SHARD_ROWS } from "../champion/BuildSection";
import GameIcon from "../GameIcon";
import TreeRow from "../TreeRow";

export function Imported({ on }: { on: boolean }) {
  return on ? <span className="sx-imported">{t("draft.imported")}</span> : null;
}

interface Props {
  state: AppState;
  /** Stats avec la variante choisie appliquée. */
  stats: ChampionStats | null;
  catalog: Catalog | null;
  onRetry(): void;
  /** Import : bouton, import automatique et dernier résultat. */
  tools?: ReactNode;
}

/** Centre : les deux arbres (runes prises en couleur) et les fragments. */
export default function Runes({ state, stats, catalog, onRetry, tools }: Props) {
  const { labels } = state;
  const name = (id: number) => nameOr(labels?.runeNames, id);
  const icon = (id: number) => labels?.runeIcons?.[id] ?? catalog?.runeIcons?.[id];

  if (!stats) {
    if (state.loading && !state.statsError)
      return (
        <div className="sx-skel" role="status" aria-label={t("runes.loading")}>
          {Array.from({ length: 6 }, (_, i) => (
            <span key={i} className="skel" />
          ))}
        </div>
      );
    return (
      <section className="sx-center" aria-label={t("runes.aria")}>
        <div className="notice-row">
          <p className="notice" id="import-blocked" role={state.statsError ? "alert" : "status"}>
            {state.statsError ? STATS_ERROR_TEXT[state.statsError] : t("runes.noStats")}
          </p>
          {state.statsError && (
            <button type="button" className="seg" onClick={onRetry}>
              {t("common.retry")}
            </button>
          )}
        </div>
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
    </section>
  );
}
