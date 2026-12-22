// Registre des onglets : un écran = un fichier + une ligne ici.
import type { ComponentType } from "react";
import { t, type TKey } from "./i18n";
import type { Catalog } from "./generated/Catalog";
import type { AppState } from "./generated/AppState";
import type { RiotId } from "./generated/RiotId";
import type { PlayerView } from "./player";
import Home from "./screens/Home";
import Live from "./screens/Live";
import Champion from "./screens/Champion";
import Ladder from "./screens/Ladder";
import History from "./screens/History";
import Profile from "./screens/Profile";
import Recap from "./screens/Recap";
import Selection from "./screens/Selection";
import Settings from "./screens/Settings";
import TierList from "./screens/TierList";

/** Props communes passées à l'écran de chaque onglet (il ignore celles qu'il n'utilise pas). */
export interface TabProps {
  state: AppState | null;
  player: PlayerView;
  catalog: Catalog | null;
  onSearch(id: RiotId): void;
  onBack(): void;
  onSettings(): void;
  /** Ouvre un autre écran du registre. */
  onNavigate(tab: string): void;
  /** Champion de la page « Champion » ; `null` tant qu'aucun n'a été ouvert. */
  championId: number | null;
  /** Ouvre la page d'un champion. */
  onChampion(id: number): void;
}

/** Sections du menu latéral, dans l'ordre ; une section sans écran livré n'apparaît pas. */
export const SECTIONS = [
  { id: "me", labelKey: "nav.section.me" },
  { id: "meta", labelKey: "nav.section.meta" },
  { id: "game", labelKey: "nav.section.game" },
  { id: "circle", labelKey: "nav.section.circle" },
  { id: "app", labelKey: "nav.section.app" },
] as const satisfies readonly { id: string; labelKey: TKey }[];

export type SectionId = (typeof SECTIONS)[number]["id"];

export interface TabDef {
  id: string;
  /** Section du menu latéral. */
  section: SectionId;
  /** Pictogramme (un caractère) affiché quand le menu est replié. */
  icon: string;
  /** Clé du libellé affiché dans la barre d'onglets. */
  labelKey: TKey;
  component: ComponentType<TabProps>;
  /** L'écran lit le joueur : ses requêtes ne partent qu'à la première visite. */
  usesPlayer?: boolean;
  /** Écran atteint par un lien seulement : pas d'entrée dans le menu. */
  hidden?: boolean;
  /** Entrée du menu marquée active pendant cet écran (écran atteint depuis elle). */
  parent?: string;
}

export const TABS = [
  { id: "home", section: "me", icon: "⌂", labelKey: "tab.home", component: Home, usesPlayer: true },
  { id: "selection", section: "game", icon: "◎", labelKey: "tab.selection", component: Selection },
  { id: "profile", section: "me", icon: "☺", labelKey: "tab.profile", component: Profile, usesPlayer: true },
  { id: "history", section: "me", icon: "≡", labelKey: "tab.history", component: History, usesPlayer: true },
  { id: "tierlist", section: "meta", icon: "▦", labelKey: "tab.tierlist", component: TierList },
  { id: "ladder", section: "meta", icon: "♛", labelKey: "tab.ladder", component: Ladder },
  { id: "live", section: "game", icon: "◉", labelKey: "tab.live", component: Live, usesPlayer: true },
  { id: "recap", section: "game", icon: "◆", labelKey: "tab.recap", component: Recap },
  { id: "champion", section: "meta", icon: "♞", labelKey: "tab.champion", component: Champion, hidden: true, parent: "tierlist" },
  { id: "settings", section: "app", icon: "⚙", labelKey: "tab.settings", component: Settings },
] as const satisfies readonly TabDef[];

export type Tab = (typeof TABS)[number]["id"];

export const tabLabel = (key: TKey): string => t(key);

export const usesPlayer = (id: Tab): boolean => TABS.some((t) => t.id === id && "usesPlayer" in t);
