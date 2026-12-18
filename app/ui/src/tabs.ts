// Registre des onglets : un écran = un fichier + une ligne ici.
import type { ComponentType } from "react";
import type { Catalog } from "./generated/Catalog";
import type { AppState } from "./generated/AppState";
import type { RiotId } from "./generated/RiotId";
import type { PlayerView } from "./player";
import History from "./screens/History";
import Profile from "./screens/Profile";
import Selection from "./screens/Selection";
import Settings from "./screens/Settings";

/** Props communes passées à l'écran de chaque onglet (il ignore celles qu'il n'utilise pas). */
export interface TabProps {
  state: AppState | null;
  player: PlayerView;
  catalog: Catalog | null;
  onSearch(id: RiotId): void;
  onBack(): void;
  onSettings(): void;
}

export interface TabDef {
  id: string;
  /** Clé du libellé affiché dans la barre d'onglets. */
  labelKey: string;
  component: ComponentType<TabProps>;
  /** L'écran lit le joueur : ses requêtes ne partent qu'à la première visite. */
  usesPlayer?: boolean;
}

export const TABS = [
  { id: "selection", labelKey: "tab.selection", component: Selection },
  { id: "profile", labelKey: "tab.profile", component: Profile, usesPlayer: true },
  { id: "history", labelKey: "tab.history", component: History, usesPlayer: true },
  { id: "settings", labelKey: "tab.settings", component: Settings },
] as const satisfies readonly TabDef[];

export type Tab = (typeof TABS)[number]["id"];

/** Libellés provisoires, remplacés par le dictionnaire i18n (P0-05). */
const LABELS: Record<string, string> = {
  "tab.selection": "Sélection",
  "tab.profile": "Profil",
  "tab.history": "Historique",
  "tab.settings": "Réglages",
};
export const tabLabel = (key: string): string => LABELS[key] ?? key;

export const usesPlayer = (id: Tab): boolean => TABS.some((t) => t.id === id && "usesPlayer" in t);
