import type { ReactNode } from "react";
import { t } from "../i18n";
import UpdateBanner from "./UpdateBanner";
import WindowControls from "./WindowControls";
import type { AppState } from "../generated/AppState";
import type { GameflowPhase } from "../generated/GameflowPhase";
import logo from "../assets/hpl-logo.svg";

interface Props {
  state: AppState | null;
  /** Barre de recherche et de navigation, au centre. */
  children?: ReactNode;
}

/** Libellé du statut du client ; `null` pour une phase non modélisée. */
export function statusLabel(connected: boolean, phase: GameflowPhase | undefined): string | null {
  if (!connected) return t("status.closed");
  switch (phase) {
    case "idle":
    case "lobby":
      return t("status.home");
    case "matchmaking":
      return t("status.queue");
    case "readyCheck":
      return t("status.found");
    case "champSelect":
      return t("status.select");
    case "inProgress":
      return t("status.inGame");
    case "endOfGame":
      return t("status.endOfGame");
    default:
      return null;
  }
}

export default function Header({ state, children }: Props) {
  const connected = state !== null && state.lcu !== "disconnected";
  // Simple pastille : le détail (patch, tranche) est dans les Réglages.
  const conn = connected ? t("header.connected") : t("status.closed");
  const status = statusLabel(connected, state?.phase);
  const tip = status ? (connected ? `${conn} · ${status}` : status) : conn;
  return (
    <header className="header" data-tauri-drag-region>
      <img className="wordmark" src={logo} alt="HPL" data-tauri-drag-region />
      <div className="spacer" data-tauri-drag-region />
      {children}
      <div className="spacer" data-tauri-drag-region />
      <UpdateBanner />
      <span className="conn" role="img" aria-label={conn} title={tip}>
        <span className={connected ? "dot on" : "dot"} aria-hidden="true" />
      </span>
      <WindowControls />
    </header>
  );
}
