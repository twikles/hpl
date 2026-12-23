import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { subscribe } from "../bridge/core";
import GameIcon from "../components/GameIcon";
import type { OverlayItem } from "../generated/OverlayItem";
import type { OverlayState } from "../generated/OverlayState";
import { t } from "../i18n";
import "./overlay.css";

const number = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 });

/** « +1,2k », « -800 », « 0 ». */
const short = (n: number) =>
  (n > 0 ? "+" : "") + (Math.abs(n) >= 1000 ? `${number.format(n / 1000)}k` : number.format(n));

/** Icône seule ; le nom reste lisible par les lecteurs d'écran. */
function Tile({ item, next }: { item: OverlayItem; next?: boolean }) {
  const classes = ["ov-tile", item.owned && "ov-owned", next && "ov-next"];
  return (
    <li className={classes.filter(Boolean).join(" ")}>
      <GameIcon src={item.icon} className="ov-icon" fallback={<span className="ov-icon" />} />
      <span className="sr-only">{item.name}{item.owned && `, ${t("overlay.owned")}`}</span>
    </li>
  );
}

export function OverlayPanel({ state }: { state: OverlayState }) {
  const next = state.build.find((i) => !i.owned);
  // Le départ ne sert qu'avant le premier objet du build.
  const started = state.build.some((i) => i.owned);
  const build = started ? state.build : [...state.start, ...state.build];
  return (
    <main className="ov">
      {build.length > 0 ? (
        <section aria-label={t("overlay.build")}>
          <ul className="ov-items">{build.map((i, n) => <Tile key={n} item={i} next={i === next} />)}</ul>
          {state.missingGold !== null && (
            <p className="ov-gold">
              {state.missingGold > 0 ? t("overlay.missing", { gold: number.format(state.missingGold) }) : t("overlay.ready")}
            </p>
          )}
        </section>
      ) : (
        <p className="muted">{t("overlay.noBuild")}</p>
      )}
      {state.counters.length > 0 && (
        <section className="ov-counters" aria-label={t("overlay.counters")}>
          <ul className="ov-items">{state.counters.map((c) => <Tile key={c.item.id} item={c.item} />)}</ul>
        </section>
      )}
      {state.matchups.length > 0 && (
        <section aria-label={`${t("overlay.matchups")} (${t("overlay.estimate")})`}>
          <ul className="ov-matchups">
            {state.matchups.map((m) => (
              <li key={m.role} className={m.mine ? "ov-mine" : undefined}>
                <GameIcon src={m.allyIcon} className="ov-face" fallback={<span className="ov-face" />} />
                <span className="sr-only">{m.allyName} / {m.enemyName}</span>
                <span className={m.diff < 0 ? "ov-diff ov-behind" : "ov-diff"}>{short(m.diff)}</span>
                <GameIcon src={m.enemyIcon} className="ov-face" fallback={<span className="ov-face" />} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}

/** Repère posé sur la barre de sorts : seule la compétence à monter est marquée. */
export function SkillMarker({ state }: { state: OverlayState }) {
  const skills = state.skills;
  if (!skills?.next) return null;
  return (
    <main className="ov-bar">
      {(["Q", "W", "E", "R"] as const).map((k) => (
        <div key={k} className={skills.ready ? "ov-slot ov-up" : "ov-slot"}>
          {skills.next === k && (
            <>
              <span className="ov-arrow">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 15l7-7 7 7" /></svg>
              </span>
              <span className="ov-ring"><span className="sr-only">{`${t("overlay.levelNow")} ${k}`}</span></span>
            </>
          )}
        </div>
      ))}
    </main>
  );
}

export default function Overlay({ kind }: { kind: unknown }) {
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
  return kind === "skills" ? <SkillMarker state={state} /> : <OverlayPanel state={state} />;
}
