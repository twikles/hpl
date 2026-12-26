import type { ReactNode } from "react";
import { count, pct, pct0, toned } from "../../format";
import type { Catalog } from "../../generated/Catalog";
import type { ChampionDetails } from "../../generated/ChampionDetails";
import type { ChampionStats } from "../../generated/ChampionStats";
import { t } from "../../i18n";
import { championImage, championName } from "../../profile-format";
import { tip } from "../../ui/Tips";
import { ItemIcon } from "../champion/Icons";
import GameIcon from "../GameIcon";
import Arrow from "./Arrow";
import { lateItems, type Suite, suitesOf } from "./builds";
import "./build.css";

function Step({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} className={className}>
      <span aria-hidden="true">{label}</span>
      <div>{children}</div>
    </div>
  );
}

interface Props {
  /** Départ, bottes et core à montrer, build choisi compris. */
  stats: ChampionStats;
  details: ChampionDetails | null;
  catalog: Catalog | null;
  /** Le core seul, quand un autre build se choisit juste au-dessus. */
  single?: boolean;
}

const Core = ({ ids, catalog }: { ids: readonly number[]; catalog: Catalog | null }) =>
  ids.map((id, i) => (
    <span key={id} className="bpath-it">
      {i > 0 && <Arrow />}
      <ItemIcon id={id} catalog={catalog} />
    </span>
  ));

/** Les suites jouées, toutes visibles : rien à choisir. */
function Suites({ suites, foeId, catalog }: { suites: Suite[]; foeId: number | undefined; catalog: Catalog | null }) {
  return (
    <ul className="suites" aria-label={t("draft.builds")}>
      {suites.map(({ core, games, winRate, share, duel }, i) => (
        <li key={core.join()}>
          <span className="suite-items">
            <Core ids={core} catalog={catalog} />
          </span>
          {games > 0 && (
            <span className="suite-rate" {...tip([t("champpage.games", { n: count(games) }), !toned(games) && t("uxmeta.indicative")].filter(Boolean).join(" · "))}>
              {i === 0 && (
                <span className="suite-head" aria-hidden="true">
                  {t("path.wins")}
                </span>
              )}
              <b className={toned(games) ? undefined : "thin"}>
                {pct0(winRate)} <span className="sr-only">{t("path.wins")}</span>
              </b>
              <small>{t("path.share", { share: share > 0 && share < 0.005 ? "< 1 %" : pct0(share) })}</small>
              <span className="sr-only">{t("champpage.games", { n: count(games) })}</span>
            </span>
          )}
          {duel && foeId !== undefined && (
            <span className="suite-foe" {...tip(t("livebuild.versus", { name: championName(catalog, foeId, "") }))}>
              <GameIcon src={championImage(catalog, foeId, "") || undefined} fallback={null} />
              <span className="sr-only">{t("livebuild.versus", { name: championName(catalog, foeId, "") })}</span>
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Le build dans l'ordre d'achat : départ, bottes, core, puis les objets au choix. */
export default function BuildPath({ stats, details, catalog, single = false }: Props) {
  const starts = [...new Set(stats.startItems.value)].map((id) => ({ id, n: stats.startItems.value.filter((x) => x === id).length }));
  const core = stats.coreItems.value;
  const suites = single ? [] : suitesOf(stats);
  const shown = [...core, ...suites.flatMap((s) => s.core)];
  const late = lateItems(details, stats.boots ? [...shown, stats.boots.value] : shown);
  return (
    <div className={suites.length > 0 ? "bpath has-suites" : "bpath"}>
      {starts.length > 0 && (
        <>
          <Step label={t("path.start")}>
            {starts.map(({ id, n }) => (
              <span key={id} className="bpath-it">
                <ItemIcon id={id} catalog={catalog} />
                {n > 1 && <kbd>×{n}</kbd>}
              </span>
            ))}
          </Step>
          <Arrow />
        </>
      )}
      {stats.boots && (
        <>
          <Step label={t("path.boots")}>
            <ItemIcon id={stats.boots.value} catalog={catalog} />
          </Step>
          <Arrow />
        </>
      )}
      <Step label={t("path.core")} className="is-core">
        {suites.length > 0 ? <Suites suites={suites} foeId={stats.versus?.championId} catalog={catalog} /> : <Core ids={core} catalog={catalog} />}
      </Step>
      {late.length > 0 && (
        <>
          {/* La même fin pour toutes les suites : une accolade les réunit, une flèche n'en viserait qu'une. */}
          {suites.length > 1 ? <span className="path-join" aria-hidden="true" /> : <Arrow />}
          <Step label={t("path.late")} className="is-late">
            {late.map(({ id, winRate, games }) => (
              <ItemIcon key={id} id={id} catalog={catalog} note={`${pct(winRate)} · ${t("champpage.games", { n: count(games) })}`} />
            ))}
          </Step>
        </>
      )}
    </div>
  );
}
