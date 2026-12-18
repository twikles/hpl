import type { AppState } from "../generated/AppState";
import type { Role } from "../generated/Role";
import type { Selection } from "../generated/Selection";
import { count, pct, reliability, ROLE_BUTTONS, ROLE_LABEL } from "../format";

interface Props {
  state: AppState;
  selection: Selection;
  onRole(r: Role): void;
}

export default function ChampionPanel({ state, selection, onRole }: Props) {
  const { stats, labels } = state;
  const name = labels?.championName || `Champion ${selection.championId}`;
  const role = state.role ?? selection.role ?? stats?.role ?? null;
  const rows: [string, string][] = [
    ["Winrate", stats ? pct(stats.winRate) : "—"],
    ["Taux de pick", stats ? pct(stats.pickRate) : "—"],
    ["Taux de ban", stats ? pct(stats.banRate) : "—"],
    ["Parties analysées", stats ? count(stats.games) : "—"],
  ];
  const rel = stats ? reliability(stats.games, stats.lowData) : null;

  return (
    <section className="col" aria-label="Champion">
      <div className="label">Champion · {selection.locked ? "verrouillé" : "en sélection"}</div>
      <div className="champ">
        <div className="portrait">
          {labels?.championImage ? <img src={labels.championImage} alt="" /> : name.slice(0, 2).toUpperCase()}
        </div>
        <div>
          <h1 className="champ-name">{name}</h1>
          <div className="champ-sub">
            {selection.role ? `rôle assigné : ${ROLE_LABEL[selection.role]}` : "aucun rôle assigné"}
          </div>
        </div>
      </div>
      <div className="roles" role="group" aria-label="Rôle">
        {ROLE_BUTTONS.map((b) => (
          <button
            key={b.role}
            type="button"
            className="seg"
            aria-pressed={role === b.role}
            title={ROLE_LABEL[b.role]}
            onClick={() => onRole(b.role)}
          >
            {b.short}
          </button>
        ))}
      </div>
      <dl className="rows" style={{ margin: 0 }}>
        {rows.map(([k, v]) => (
          <div className="row" key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      {rel && (
        <div>
          <div className="rel-head">
            <span>Fiabilité de l'échantillon</span>
            <span className="mono">{rel.label}</span>
          </div>
          <div
            className="bar"
            role="meter"
            aria-label="Fiabilité de l'échantillon"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(rel.ratio * 100)}
            aria-valuetext={rel.label}
          >
            <div style={{ width: `${rel.ratio * 100}%` }} />
          </div>
        </div>
      )}
    </section>
  );
}
