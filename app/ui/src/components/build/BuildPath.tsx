import type { ReactNode } from "react";
import { count, pct } from "../../format";
import type { Catalog } from "../../generated/Catalog";
import type { ChampionDetails } from "../../generated/ChampionDetails";
import type { ChampionStats } from "../../generated/ChampionStats";
import { t } from "../../i18n";
import { ItemIcon } from "../champion/Icons";
import Arrow from "./Arrow";
import { lateItems } from "./builds";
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
}

/** Le build dans l'ordre d'achat : départ, bottes, core, puis les objets au choix. */
export default function BuildPath({ stats, details, catalog }: Props) {
  const starts = [...new Set(stats.startItems.value)].map((id) => ({ id, n: stats.startItems.value.filter((x) => x === id).length }));
  const core = stats.coreItems.value;
  const late = lateItems(details, stats.boots ? [...core, stats.boots.value] : core);
  return (
    <div className="bpath">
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
        {core.map((id, i) => (
          <span key={id} className="bpath-it">
            {i > 0 && <Arrow />}
            <ItemIcon id={id} catalog={catalog} />
          </span>
        ))}
      </Step>
      {late.length > 0 && (
        <>
          <Arrow />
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
