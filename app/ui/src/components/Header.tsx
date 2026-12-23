import type { ReactNode } from "react";
import UpdateBanner from "./UpdateBanner";
import WindowControls from "./WindowControls";
import logo from "../assets/hpl-logo.svg";

interface Props {
  /** Barre de recherche et de navigation, au centre. */
  children?: ReactNode;
  /** Boutons à droite, avant ceux de la fenêtre. */
  actions?: ReactNode;
}

export default function Header({ children, actions }: Props) {
  return (
    <header className="header" data-tauri-drag-region>
      <img className="wordmark" src={logo} alt="HPL" data-tauri-drag-region />
      <div className="spacer" data-tauri-drag-region />
      {children}
      <div className="spacer" data-tauri-drag-region />
      <UpdateBanner />
      {actions}
      <WindowControls />
    </header>
  );
}
