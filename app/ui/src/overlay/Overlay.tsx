import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { subscribe } from "../bridge/core";
import GameIcon from "../components/GameIcon";
import type { OverlayItem } from "../generated/OverlayItem";
import type { OverlayState } from "../generated/OverlayState";
import { t } from "../i18n";
import "./overlay.css";

const number = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 });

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
