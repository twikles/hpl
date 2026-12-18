import type { CSSProperties } from "react";
import type { ChampionStats } from "../generated/ChampionStats";
import type { Labels } from "../generated/Labels";
import { initials, nameOr } from "../format";
import { t } from "../i18n";
import GameIcon from "./GameIcon";
import Skel from "./Skeleton";
import SkillGrid from "./SkillGrid";

interface Props {
  stats: ChampionStats | null;
  labels: Labels | null;
  loading?: boolean;
  /** Change à chaque champion / rôle : rejoue l'entrée du contenu. */
  viewKey?: string;
}

/** Regroupe les objets identiques en gardant l'ordre : [1056, 2003, 2003] → [[1056,1],[2003,2]]. */
function grouped(ids: number[]): [number, number][] {
  const out: [number, number][] = [];
  for (const id of ids) {
    const last = out.find(([x]) => x === id);
    if (last) last[1] += 1;
    else out.push([id, 1]);
  }
  return out;
}

const SECTIONS = [t("build.spells"), t("build.start"), t("build.core"), t("build.skills")];

function BuildSkeleton() {
  return (
    <>
      <div>
        <div className="label section-label">{t("build.spells")}</div>
        <div className="spells">
          <Skel h={42} r={8} style={{ flex: 1 }} />
          <Skel h={42} r={8} style={{ flex: 1 }} />
        </div>
      </div>
      <div>
        <div className="label section-label">{t("build.start")}</div>
        <div className="start">
          <Skel w={44} h={44} r={8} />
          <Skel w={44} h={44} r={8} />
          <Skel w={140} h={12} style={{ marginLeft: 4 }} />
        </div>
      </div>
      <div>
        <div className="label section-label">{t("build.core")}</div>
        <div className="core">
          {[0, 1, 2, 3].map((i) => (
            <Skel key={i} h={48} r={8} />
          ))}
        </div>
      </div>
      <div>
        <div className="label section-label">{t("build.skills")}</div>
        <Skel w="100%" h={60} r={4} />
      </div>
    </>
  );
}

export default function BuildPanel({ stats, labels, loading = false, viewKey }: Props) {
  if (!stats) {
    return (
      <section className="col build" aria-label={t("build.aria")}>
        <div className="swap build-body" key={`${viewKey}-${loading ? "l" : "n"}`}>
          {loading ? (
            <BuildSkeleton />
          ) : (
            SECTIONS.map((s) => (
              <div key={s}>
                <div className="label section-label">{s}</div>
                <div className="dash">—</div>
              </div>
            ))
          )}
        </div>
      </section>
    );
  }
  const item = (id: number) => nameOr(labels?.itemNames, id);
  const itemIcon = (id: number) => labels?.itemIcons?.[id];
  const start = grouped(stats.startItems.value);
  const core: { id: number; badge: string; note?: string }[] = stats.coreItems.value.map((id, i) => ({
    id,
    badge: String(i + 1),
    note: stats.coreTimingsMin[i] !== undefined ? t("build.minutes", { n: stats.coreTimingsMin[i] ?? 0 }) : undefined,
  }));
  if (stats.boots) core.push({ id: stats.boots.value, badge: "B", note: t("build.boots") });

  return (
    <section className="col build" aria-label={t("build.aria")}>
      <div className="swap build-body" key={`${viewKey}-s`}>
        <div>
          <div className="label section-label">{t("build.spells")}</div>
          <div className="spells">
            {stats.spells.value.map((id, i) => (
              <div className="spell" key={i}>
                <GameIcon src={labels?.spellIcons?.[id]} fallback={null} className="spell-icon" />
                <span>{nameOr(labels?.spellNames, id)}</span>
              </div>
            ))}
          </div>
        </div>
        <div>
          <div className="label section-label">{t("build.start")}</div>
          <div className="start">
            {start.map(([id, n]) => (
              <div className="icon" key={id} title={item(id)} aria-hidden="true">
                <GameIcon src={itemIcon(id)} fallback={initials(item(id))} />
                {n > 1 && <span className="n">×{n}</span>}
              </div>
            ))}
            <span className="start-text">
              {start.map(([id, n]) => (n > 1 ? `${item(id)} ×${n}` : item(id))).join(", ")}
            </span>
          </div>
        </div>
        <div>
          <div className="label section-label">{t("build.core")}</div>
          <ol className="core">
            {core.map((c, i) => (
              <li key={`${c.id}-${i}`} style={{ "--i": i } as CSSProperties}>
                <span className="idx" aria-hidden="true">
                  <GameIcon src={itemIcon(c.id)} fallback={null} />
                  <span className="badge-n">{c.badge}</span>
                </span>
                <span className="nm">{item(c.id)}</span>
                {c.note && <span className="t">{c.note}</span>}
              </li>
            ))}
          </ol>
        </div>
        <SkillGrid prefix={stats.skillPath.value} maxOrder={stats.skillMaxOrder} />
      </div>
    </section>
  );
}
