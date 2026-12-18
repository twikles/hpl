import { useEffect, useState, type CSSProperties } from "react";
import type { AppState } from "../generated/AppState";
import type { Role } from "../generated/Role";
import type { Selection } from "../generated/Selection";
import { count, pct, reliability, ROLE_BUTTONS, ROLE_LABEL, winrateOffset } from "../format";
import { t } from "../i18n";
import AnimatedNumber from "./AnimatedNumber";
import Skel from "./Skeleton";

interface Props {
  state: AppState;
  selection: Selection;
  onRole(r: Role): void;
}

interface Row {
  key: string;
  value: number | null;
  format(n: number): string;
  /** Barre décorative sous la valeur. */
  bar?: { kind: "diverging"; offset: number } | { kind: "fill"; ratio: number };
}

function Portrait({ src, name }: { src: string; name: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  return (
    <div className="portrait">
      {src && !failed ? (
        <img src={src} alt="" draggable={false} onError={() => setFailed(true)} />
      ) : (
        name.slice(0, 2).toUpperCase()
      )}
    </div>
  );
}

function MiniBar({ bar }: { bar: NonNullable<Row["bar"]> }) {
  if (bar.kind === "fill") {
    return (
      <div className="mini" aria-hidden="true">
        <div className="mini-fill" style={{ "--v": bar.ratio } as CSSProperties} />
      </div>
    );
  }
  const o = bar.offset;
  return (
    <div className="mini diverging" aria-hidden="true">
      <div className={o >= 0 ? "mini-fill up" : "mini-fill down"} style={{ "--v": Math.abs(o) / 2 } as CSSProperties} />
    </div>
  );
}

export default function ChampionPanel({ state, selection, onRole }: Props) {
  const { stats, labels } = state;
  const name = labels?.championName || t("champion.fallbackName", { id: selection.championId });
  const role = state.role ?? selection.role ?? stats?.role ?? null;
  const rate = (r: number) => Math.min(1, r / 0.3);
  const rows: Row[] = [
    {
      key: t("champion.winrate"),
      value: stats?.winRate ?? null,
      format: pct,
      bar: stats ? { kind: "diverging", offset: winrateOffset(stats.winRate) } : undefined,
    },
    { key: t("champion.pickRate"), value: stats?.pickRate ?? null, format: pct, bar: stats ? { kind: "fill", ratio: rate(stats.pickRate) } : undefined },
    { key: t("champion.banRate"), value: stats?.banRate ?? null, format: pct, bar: stats ? { kind: "fill", ratio: rate(stats.banRate) } : undefined },
    { key: t("champion.games"), value: stats?.games ?? null, format: (n) => count(Math.round(n)) },
  ];
  const rel = stats ? reliability(stats.games, stats.lowData) : null;
  const skeleton = !stats && state.loading;
  const viewKey = `${selection.championId}-${role ?? "-"}-${stats ? "s" : skeleton ? "l" : "n"}`;

  return (
    <section className="col champ-col" aria-label={t("champion.aria")}>
      <div className="label">{t("champion.label", { state: selection.locked ? t("champion.locked") : t("champion.picking") })}</div>
      <div className="champ swap" key={selection.championId}>
        <Portrait src={labels?.championImage ?? ""} name={name} />
        <div>
          <h1 className="champ-name">{name}</h1>
          <div className="champ-sub">
            {selection.role ? t("champion.assigned", { role: ROLE_LABEL[selection.role] }) : t("champion.noRole")}
          </div>
        </div>
      </div>
      <div className="roles" role="group" aria-label={t("champion.role")}>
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
      <div className="swap stats-block" key={viewKey}>
        <dl className="rows" style={{ margin: 0 }}>
          {rows.map((r, i) => (
            <div className="row" key={r.key}>
              <dt>{r.key}</dt>
              <dd>
                {r.value !== null ? (
                  <AnimatedNumber value={r.value} format={r.format} />
                ) : skeleton ? (
                  <Skel w={i === 3 ? 64 : 52} h={14} />
                ) : (
                  "—"
                )}
              </dd>
              {r.bar ? <MiniBar bar={r.bar} /> : skeleton && i < 3 && <div className="mini" aria-hidden="true" />}
            </div>
          ))}
        </dl>
        {rel && (
          <div className="rel">
            <div className="rel-head">
              <span>{t("champion.reliability")}</span>
              <span className="mono">{rel.label}</span>
            </div>
            <div
              className="bar"
              role="meter"
              aria-label={t("champion.reliability")}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(rel.ratio * 100)}
              aria-valuetext={rel.label}
            >
              <div style={{ "--v": rel.ratio } as CSSProperties} />
            </div>
          </div>
        )}
        {skeleton && (
          <div className="rel" aria-hidden="true">
            <div className="rel-head">
              <Skel w={150} h={10} />
            </div>
            <Skel w="100%" h={4} />
          </div>
        )}
      </div>
    </section>
  );
}
