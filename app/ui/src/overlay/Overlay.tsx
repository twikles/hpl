import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { subscribe } from "../bridge/core";
import GameIcon from "../components/GameIcon";
import type { Skill } from "../generated/Skill";
import type { OverlaySkill } from "../generated/OverlaySkill";
import type { OverlayItem } from "../generated/OverlayItem";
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

/** Le build dans l'ordre d'achat : départ, puis bottes, cœur, 4e et 5e. */
function Build({ state }: { state: OverlayState }) {
  const { start, boots, build, late = [] } = state;
  const next: OverlayItem[] = (boots ? [boots] : []).concat(build, late);
  const row = (label: string, items: OverlayItem[], className: string) =>
    items.length > 0 && (
      <section aria-label={label}>
        <ul className={`ov-items ${className}`}>
          {items.map((i, n) => (
            <Tile key={n} item={i} />
          ))}
        </ul>
      </section>
    );
  return (
    <div className="ov-buy">
      {row(t("overlay.start"), start, "ov-start")}
      {row(t("overlay.build"), next, "ov-next")}
    </div>
  );
}

/** Le parcours connu s'arrête au niveau 11 : aucun niveau n'est inventé. */
const LEVELS = 11;

/** L'ordre à monter en icônes, puis une lettre par niveau, que le joueur lit lui-même. */
function Skills({ order, path }: { order: OverlaySkill[]; path: Skill[] }) {
  return (
    <section aria-label={t("overlay.skills")} className="ov-skills">
      <ol className="ov-order">
        {order.map(({ key, icon }) => (
          <li key={key}>
            {icon && <GameIcon src={icon} className="ov-icon" fallback={null} />}
            <b>{key}</b>
          </li>
        ))}
      </ol>
      {path.length > 0 && (
        <ol className="ov-path">
          {path.slice(0, LEVELS).map((key, n) => (
            <li key={n} className={key === "R" ? "ov-ult" : undefined}>
              {key}
            </li>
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
  const empty = state.start.length + state.build.length === 0 && !state.boots;
  const drag = () => {
    if (state.unlocked) invoke("drag_overlay").catch((err: unknown) => console.error("drag_overlay", err));
  };
  return (
    <main className={["ov", state.solid && "ov-solid", state.unlocked && "ov-unlocked"].filter(Boolean).join(" ")} style={background(state)} onMouseDown={drag}>
      {state.unlocked && <p className="ov-note">{t("overlay.unlocked")}</p>}
      {empty ? <p className="muted">{t("overlay.noBuild")}</p> : <Build state={state} />}
      {state.skillOrder && state.skillOrder.length > 0 && <Skills order={state.skillOrder} path={state.skillPath ?? []} />}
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
