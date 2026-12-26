import type { ReactNode } from "react";
import WindowControls from "./WindowControls";
import logo from "../assets/hpl-logo.svg";

interface Props {
  /** Onglets, à côté du logo. */
  nav?: ReactNode;
  /** Barre de recherche et de navigation, au centre. */
  children?: ReactNode;
  /** Boutons à droite, avant ceux de la fenêtre. */
  actions?: ReactNode;
}

export default function Header({ nav, children, actions }: Props) {
  return (
    <header className="header" data-tauri-drag-region>
      <img className="wordmark" src={logo} alt="HPL" data-tauri-drag-region />
      {nav}
      <div className="spacer" data-tauri-drag-region />
      {children}
      {actions}
      <WindowControls />
    </header>
  );
}
