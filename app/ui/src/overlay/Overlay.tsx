import { useEffect, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { subscribe } from "../bridge/core";
import GameIcon from "../components/GameIcon";
import type { OverlayItem } from "../generated/OverlayItem";
import type { OverlayState } from "../generated/OverlayState";
import { t } from "../i18n";
import "./overlay.css";

function Item({ item, note }: { item: OverlayItem; note?: string }) {
  return (
    <li className={item.owned ? "ov-item ov-owned" : "ov-item"}>
      <GameIcon src={item.icon} className="ov-icon" fallback={<span className="ov-icon" aria-hidden="true" />} />
      <span className="ov-text">
        <span className="ov-name">{item.name}</span>
        {note && <small>{note}</small>}
      </span>
      {item.owned && <span className="ov-badge">{t("overlay.owned")}</span>}
    </li>
  );
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="ov-card">
      <h2 className="label">{title}</h2>
      {children}
    </section>
  );
}

export function OverlayView({ state }: { state: OverlayState }) {
  return (
    <main className="ov">
      <header className="ov-head">
        <span className="ov-brand">HPL</span>
        <h1>{state.championName}</h1>
      </header>
      {state.start.length > 0 && (
        <Card title={t("overlay.start")}>
          <ul>{state.start.map((i, n) => <Item key={n} item={i} />)}</ul>
        </Card>
      )}
      <Card title={t("overlay.build")}>
        {state.build.length > 0 ? (
          <ul>{state.build.map((i) => <Item key={i.id} item={i} />)}</ul>
        ) : (
          <p className="muted">{t("overlay.noBuild")}</p>
        )}
      </Card>
      {state.counters.length > 0 && (
        <Card title={t("overlay.counters")}>
          <ul>{state.counters.map((c) => <Item key={c.item.id} item={c.item} note={c.reason} />)}</ul>
        </Card>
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
