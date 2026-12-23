import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { subscribe } from "../bridge/core";
import GameIcon from "../components/GameIcon";
import type { Skill } from "../generated/Skill";
import type { OverlayItem } from "../generated/OverlayItem";
import type { OverlayObjective } from "../generated/OverlayObjective";
import type { OverlayMatchup } from "../generated/OverlayMatchup";
import type { OverlayState } from "../generated/OverlayState";
import { t } from "../i18n";
import "./overlay.css";

/** Icône seule ; le nom reste lisible par les lecteurs d'écran. */
function Tile({ item }: { item: OverlayItem }) {
  return (
    <li className="ov-tile">
      <GameIcon src={item.icon} className="ov-icon" fallback={<span className="ov-icon" />} />
      <span className="sr-only">{item.name}</span>
    </li>
  );
}

const decimal = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 });
/** « +1,2k », « -800 », « 0 ». */
const short = (n: number) => (n > 0 ? "+" : "") + (Math.abs(n) >= 1000 ? `${decimal.format(n / 1000)}k` : decimal.format(n));

/** Écart d'or par voie : une estimation, et c'est écrit. */
function Gold({ matchups }: { matchups: OverlayMatchup[] }) {
  return (
    <section aria-label={`${t("overlay.gold")} (${t("overlay.goldEstimate")})`}>
      <ul className="ov-matchups">
        {matchups.map((m) => (
          <li key={m.role} className={m.mine ? "ov-mine" : undefined}>
            <GameIcon src={m.allyIcon} className="ov-face" fallback={<span className="ov-face" />} />
            <span className="sr-only">
              {m.allyName} / {m.enemyName}
            </span>
            <span className={m.diff < 0 ? "ov-diff ov-behind" : "ov-diff"}>{short(m.diff)}</span>
            <GameIcon src={m.enemyIcon} className="ov-face" fallback={<span className="ov-face" />} />
          </li>
        ))}
      </ul>
      <p className="ov-note">{t("overlay.goldNote")}</p>
    </section>
  );
}

/** « 2:05 ». */
const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

/** Effets du Nashor et de l'ancestral : le décompte avance entre deux lectures du jeu. */
function Objectives({ objectives }: { objectives: OverlayObjective[] }) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    setElapsed(0);
    const id = setInterval(() => setElapsed((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [objectives]);
  const running = objectives.filter((o) => o.remainingS > elapsed);
  if (running.length === 0) return null;
  return (
    <section aria-label={t("overlay.objectives")}>
      <ul className="ov-objectives">
        {running.map((o) => (
          <li key={o.kind} className={o.ally ? "ov-ally" : "ov-enemy"}>
            <div className="ov-objective">
            <span>{t(o.kind === "baron" ? "overlay.baron" : "overlay.elder")}</span>
            <span className="ov-team">{t(o.ally ? "overlay.ally" : "overlay.enemy")}</span>
            <strong>{clock(o.remainingS - elapsed)}</strong>
            </div>
            <ul className="ov-holders">
              {o.players.map((p) => (
                <li key={p.name} className={p.has ? undefined : "ov-lost"}>
                  <GameIcon src={p.icon} className="ov-face" fallback={<span className="ov-face" />} />
                  <span className="sr-only">
                    {p.name} : {t(p.has ? "overlay.hasBuff" : "overlay.noBuff")}
                  </span>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Runes et sorts, en rangée d'icônes. */
function Row({ label, items }: { label: string; items: OverlayItem[] }) {
  return (
    <section aria-label={label}>
      <ul className="ov-items">
        {items.map((i, n) => (
          <Tile key={n} item={i} />
        ))}
      </ul>
    </section>
  );
}

function Skills({ order, path }: { order: Skill[]; path: Skill[] }) {
  return (
    <section aria-label={t("overlay.skills")}>
      <p className="ov-order">{order.join(" > ")}</p>
      {path.length > 0 && (
        <ol className="ov-path">
          {path.map((s, n) => (
            <li key={n}>{s}</li>
          ))}
        </ol>
      )}
    </section>
  );
}

/** Fond : opaque, ou translucide à l'opacité choisie. */
function background(state: OverlayState): React.CSSProperties | undefined {
  if (state.solid) return undefined;
  return state.opacity ? { background: `color-mix(in srgb, var(--bg) ${state.opacity}%, transparent)` } : undefined;
}

export function OverlayPanel({ state }: { state: OverlayState }) {
  const build = [...state.start, ...state.build];
  const drag = () => {
    if (state.unlocked) invoke("drag_overlay").catch((err: unknown) => console.error("drag_overlay", err));
  };
  return (
    <main className={["ov", state.solid && "ov-solid", state.unlocked && "ov-unlocked"].filter(Boolean).join(" ")} style={background(state)} onMouseDown={drag}>
      {state.unlocked && <p className="ov-note">{t("overlay.unlocked")}</p>}
      {state.objectives && state.objectives.length > 0 && <Objectives objectives={state.objectives} />}
      {state.buildHidden ? null : build.length > 0 ? (
        <section aria-label={t("overlay.build")}>
          <ul className="ov-items">{build.map((i, n) => <Tile key={n} item={i} />)}</ul>
        </section>
      ) : (
        <p className="muted">{t("overlay.noBuild")}</p>
      )}
      {state.spells && state.spells.length > 0 && <Row label={t("overlay.spells")} items={state.spells} />}
      {state.runes && state.runes.length > 0 && <Row label={t("overlay.runes")} items={state.runes} />}
      {state.skillOrder && state.skillOrder.length > 0 && <Skills order={state.skillOrder} path={state.skillPath ?? []} />}
      {state.matchups && state.matchups.length > 0 && <Gold matchups={state.matchups} />}
    </main>
  );
}

export default function Overlay() {
  const [state, setState] = useState<OverlayState | null>(null);
  useEffect(() => {
    document.documentElement.classList.add("ov-root");
    const stop = subscribe<OverlayState>("hpl://overlay", setState);
    invoke<OverlayState | null>("get_overlay")
      .then((s) => setState((current) => current ?? s))
      .catch((err: unknown) => console.error("get_overlay", err));
    return stop;
  }, []);
  if (!state) return null;
  return <OverlayPanel state={state} />;
}
