import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { subscribe } from "../bridge/core";
import GameIcon from "../components/GameIcon";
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

export function OverlayPanel({ state }: { state: OverlayState }) {
  const build = [...state.start, ...state.build];
  return (
    <main className="ov">
      {build.length > 0 ? (
        <section aria-label={t("overlay.build")}>
          <ul className="ov-items">{build.map((i, n) => <Tile key={n} item={i} />)}</ul>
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
