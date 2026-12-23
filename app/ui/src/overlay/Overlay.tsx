import { Fragment, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { subscribe } from "../bridge/core";
import GameIcon from "../components/GameIcon";
import Icon from "../components/Icon";
import type { OverlayItem } from "../generated/OverlayItem";
import type { OverlayState } from "../generated/OverlayState";
import { t } from "../i18n";
import "./overlay.css";

const gold = new Intl.NumberFormat("fr-FR");
const signed = new Intl.NumberFormat("fr-FR", { signDisplay: "exceptZero" });

/** Tuile d'un objet : icône seule, prix dessous. Le nom reste lisible par les lecteurs d'écran. */
function Tile({ item, next, small }: { item: OverlayItem; next?: boolean; small?: boolean }) {
  const classes = ["ov-tile", small && "ov-small", item.owned && "ov-owned", next && "ov-next"];
  return (
    <li className={classes.filter(Boolean).join(" ")}>
      <span className="ov-frame">
        <GameIcon src={item.icon} className="ov-icon" fallback={<span className="ov-icon" />} />
        {item.owned && (
          <span className="ov-check">
            <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 6.5l2.5 2.5 4.5-5.5" /></svg>
          </span>
        )}
      </span>
      <span className="sr-only">{item.name}{item.owned && `, ${t("overlay.owned")}`}</span>
      {!small && item.gold > 0 && <span className="ov-gold">{gold.format(item.gold)}</span>}
    </li>
  );
}

export function OverlayView({ state }: { state: OverlayState }) {
  const next = state.build.find((i) => !i.owned);
  // Le départ ne sert qu'avant le premier objet du build.
  const showStart = state.start.length > 0 && !state.build.some((i) => i.owned);
  return (
    <main className="ov">
      {state.skills && (
        <section className="ov-row" aria-label={t("overlay.skills")}>
          <div className="ov-title">
            <h2>{t("overlay.skills")}</h2>
            <span className="ov-order">{state.skills.maxOrder.join(" › ")}</span>
          </div>
          <ul className="ov-skills">
            {(["Q", "W", "E", "R"] as const).map((k) => (
              <li key={k} className={state.skills?.next === k ? (state.skills.ready ? "ov-skill ov-up" : "ov-skill ov-soon") : "ov-skill"}>{k}</li>
            ))}
          </ul>
          {state.skills.next && (
            <p className="ov-buy">
              <span>{state.skills.ready ? t("overlay.levelNow") : t("overlay.next")}</span> {state.skills.next}
            </p>
          )}
        </section>
      )}
      <section className="ov-row" aria-label={t("overlay.build")}>
        <div className="ov-title">
          <h2>{t("overlay.build")}</h2>
          {showStart && (
            <ul className="ov-start" aria-label={t("overlay.start")}>
              {state.start.map((i, n) => <Tile key={n} item={i} small />)}
            </ul>
          )}
        </div>
        {state.build.length > 0 ? (
          <ul className="ov-path">
            {state.build.map((i, n) => (
              <Fragment key={i.id}>
                {n > 0 && <li className="ov-arrow" aria-hidden="true"><Icon name="forward" /></li>}
                <Tile item={i} next={i === next} />
              </Fragment>
            ))}
          </ul>
        ) : (
          <p className="muted">{t("overlay.noBuild")}</p>
        )}
        {next && (
          <p className="ov-buy">
            <span>{t("overlay.next")}</span> {next.name}
            {state.missingGold !== null && (
              <strong>{state.missingGold > 0 ? t("overlay.missing", { gold: gold.format(state.missingGold) }) : t("overlay.ready")}</strong>
            )}
          </p>
        )}
      </section>
      {state.counters.length > 0 && (
        <section className="ov-row ov-counters" aria-label={t("overlay.counters")}>
          <div className="ov-title">
            <h2>{t("overlay.counters")}</h2>
          </div>
          <ul className="ov-path">{state.counters.map((c) => <Tile key={c.item.id} item={c.item} />)}</ul>
        </section>
      )}
      {state.matchups.length > 0 && (
        <section className="ov-row" aria-label={t("overlay.matchups")}>
          <div className="ov-title">
            <h2>{t("overlay.matchups")}</h2>
            <small className="muted">{t("overlay.estimate")}</small>
          </div>
          <ul className="ov-matchups">
            {state.matchups.map((m) => (
              <li key={m.role} className={m.mine ? "ov-mine" : undefined}>
                <GameIcon src={m.allyIcon} className="ov-face" fallback={<span className="ov-face" />} />
                <span className="sr-only">{m.allyName} / {m.enemyName}</span>
                <span className={m.diff < 0 ? "ov-diff ov-behind" : "ov-diff"}>{signed.format(m.diff)}</span>
                <GameIcon src={m.enemyIcon} className="ov-face" fallback={<span className="ov-face" />} />
              </li>
            ))}
          </ul>
        </section>
      )}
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
  return state && <OverlayView state={state} />;
}
