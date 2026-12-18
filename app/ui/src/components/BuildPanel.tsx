import type { ChampionStats } from "../generated/ChampionStats";
import type { Labels } from "../generated/Labels";
import { initials, nameOr } from "../format";
import SkillGrid from "./SkillGrid";

interface Props {
  stats: ChampionStats | null;
  labels: Labels | null;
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

export default function BuildPanel({ stats, labels }: Props) {
  if (!stats) {
    return (
      <section className="col build" aria-label="Build">
        {["Sorts", "Départ", "Build principal", "Compétences"].map((s) => (
          <div key={s}>
            <div className="label section-label">{s}</div>
            <div className="dash">—</div>
          </div>
        ))}
      </section>
    );
  }
  const item = (id: number) => nameOr(labels?.itemNames, id);
  const start = grouped(stats.startItems.value);
  return (
    <section className="col build" aria-label="Build">
      <div>
        <div className="label section-label">Sorts</div>
        <div className="spells">
          {stats.spells.value.map((id, i) => (
            <div className="spell" key={i}>
              {nameOr(labels?.spellNames, id)}
            </div>
          ))}
        </div>
      </div>
      <div>
        <div className="label section-label">Départ</div>
        <div className="start">
          {start.map(([id, n]) => (
            <div className="icon" key={id} title={item(id)} aria-hidden="true">
              {initials(item(id))}
              {n > 1 && <span className="n">×{n}</span>}
            </div>
          ))}
          <span className="start-text">
            {start.map(([id, n]) => (n > 1 ? `${item(id)} ×${n}` : item(id))).join(", ")}
          </span>
        </div>
      </div>
      <div>
        <div className="label section-label">Build principal</div>
        <ol className="core">
          {stats.coreItems.value.map((id, i) => (
            <li key={`${id}-${i}`}>
              <span className="idx" aria-hidden="true">
                {i + 1}
              </span>
              <span className="nm">{item(id)}</span>
              {stats.coreTimingsMin[i] !== undefined && <span className="t">{stats.coreTimingsMin[i]} min</span>}
            </li>
          ))}
          {stats.boots && (
            <li>
              <span className="idx" aria-hidden="true">
                B
              </span>
              <span className="nm">{item(stats.boots.value)}</span>
              <span className="t">bottes</span>
            </li>
          )}
        </ol>
      </div>
      <SkillGrid prefix={stats.skillPath.value} maxOrder={stats.skillMaxOrder} />
    </section>
  );
}
