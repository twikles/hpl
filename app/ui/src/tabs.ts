// Registre des onglets : un écran = un fichier + une ligne ici.
import type { Theme } from "./theme-choice";
import type { SettingsPage } from "./settings-pages";
import type { Role } from "./generated/Role";
import type { ComponentType } from "react";
import type { IconName } from "./components/Icon";
import type { OpenMatch } from "./components/match/match-data";
import { t, type TKey } from "./i18n";
import type { Catalog } from "./generated/Catalog";
import type { AppState } from "./generated/AppState";
import type { RiotId } from "./generated/RiotId";
import type { PlayerView } from "./player";
import Home from "./screens/Home";
import Live from "./screens/Live";
import Champion from "./screens/Champion";
import Collection from "./screens/Collection";
import Compare from "./screens/Compare";
import Matchups from "./screens/Matchups";
import Ladder from "./screens/Ladder";
import History from "./screens/History";
import Profile from "./screens/Profile";
import Recap from "./screens/Recap";
import Selection from "./screens/Selection";
import Settings from "./screens/Settings";
import Studio from "./screens/Studio";
import TierList from "./screens/TierList";

/** Vue des Classements, gardée d'un écran à l'autre : le retour arrière la retrouve. */
export interface LadderView {
  otp: boolean;
  /** Champion demandé par sa page. */
  only: number | null;
  query: string;
}

export const LADDER_VIEW: LadderView = { otp: false, only: null, query: "" };

export type TierTab = "ranked" | "aram" | "flex" | "duo";

/** Props communes passées à l'écran de chaque onglet (il ignore celles qu'il n'utilise pas). */
export interface TabProps {
  state: AppState | null;
  player: PlayerView;
  catalog: Catalog | null;
  onSearch(id: RiotId): void;
  onBack(): void;
  onSettings(page?: SettingsPage): void;
  /** Page des réglages demandée par un autre écran. */
  settingsTarget?: { page: SettingsPage } | null;
  onSettingsPage?(page: SettingsPage): void;
  /** Ouvre un autre écran du registre. */
  onNavigate(tab: string): void;
  ladder?: LadderView;
  onLadder?(view: LadderView): void;
  /** Onglet de la tier list, gardé d'un écran à l'autre. */
  tierTab?: TierTab;
  onTierTab?(tab: TierTab): void;
  /** Champion dont la page montre l'ARAM (les autres montrent le classé). */
  aramFor?: number | null;
  onAramFor?(championId: number | null): void;
  /** Affichage sombre ou clair (Réglages). */
  theme?: Theme;
  onTheme?(theme: Theme): void;
  /** Ouvre l'onglet OTP des Classements sur ce champion. */
  onOtps?(championId: number): void;
  /** Le menu a demandé mon Lens : le profil l'ouvre puis le dit. */
  lensAsked?: boolean;
  onLensShown?(): void;
  /** Champion de la page « Champion » ; `null` tant qu'aucun n'a été ouvert. */
  championId: number | null;
  /** La page Champion a été ouverte depuis la Sélection. */
  fromSelection?: boolean;
  /** Voie demandée avec la page champion (depuis la sélection). */
  championRole?: Role | null;

  /** Ouvre la page d'un champion. */
  onChampion(id: number, role?: Role): void;
  /** Ouvre la page Matchups sur ce champion, et sur cet adversaire s'il est donné. */
  onMatchups(championId: number, opponentId?: number): void;
  /** Adversaire du duel affiché par la page Matchups. */
  opponentId?: number | null;
  /** L'adversaire a été changé sur la page Matchups. */
  onOpponent?(opponentId: number): void;
  /** Partie ouverte en détail ; `null` : aucune. */
  match: OpenMatch | null;
  /** Ouvre le détail d'une partie (dans l'Historique), ou le referme. */
  onMatch(match: OpenMatch | null): void;
}

/** Sections du menu latéral, dans l'ordre ; une section sans écran livré n'apparaît pas. */
export const SECTIONS = [
  { id: "hpl", labelKey: "nav.section.hpl" },
  { id: "game", labelKey: "nav.section.game" },
  { id: "players", labelKey: "nav.section.players" },
] as const satisfies readonly { id: string; labelKey: TKey }[];

export type SectionId = (typeof SECTIONS)[number]["id"];

export interface TabDef {
  id: string;
  /** Section du menu latéral. */
  section: SectionId;
  /** Icône du menu (seule visible quand il est replié) et de l'en-tête de l'écran. */
  icon: IconName;
  /** Clé du libellé affiché dans la barre d'onglets. */
  labelKey: TKey;
  component: ComponentType<TabProps>;
  /** L'écran lit le joueur : ses requêtes ne partent qu'à la première visite. */
  usesPlayer?: boolean;
  /** L'écran a besoin des noms et images du jeu sans lire le joueur. */
  usesCatalog?: boolean;
  /** Écran atteint par un lien seulement : pas d'entrée dans le menu. */
  hidden?: boolean;
  /** Entrée du menu marquée active pendant cet écran (écran atteint depuis elle). */
  parent?: string;
}

export const TABS = [
  { id: "home", section: "hpl", icon: "dashboard", labelKey: "tab.home", component: Home, usesPlayer: true },
  { id: "selection", section: "game", icon: "swords", labelKey: "tab.selection", component: Selection, usesCatalog: true },
  { id: "profile", section: "players", icon: "player", labelKey: "tab.profile", component: Profile, usesPlayer: true, hidden: true },
  { id: "history", section: "players", icon: "history", labelKey: "tab.history", component: History, usesPlayer: true },
  { id: "collection", section: "players", icon: "collection", labelKey: "tab.collection", component: Collection, usesCatalog: true },
  { id: "tierlist", section: "hpl", icon: "tierlist", labelKey: "tab.tierlist", component: TierList, usesCatalog: true },
  { id: "ladder", section: "hpl", icon: "trophy", labelKey: "tab.ladder", component: Ladder, usesCatalog: true },
  { id: "matchups", section: "hpl", icon: "versus", labelKey: "tab.matchups", component: Matchups, usesCatalog: true },
  { id: "compare", section: "hpl", icon: "compare", labelKey: "tab.compare", component: Compare, usesCatalog: true },
  { id: "studio", section: "hpl", icon: "studio", labelKey: "tab.studio", component: Studio, usesCatalog: true },
  { id: "live", section: "game", icon: "live", labelKey: "tab.live", component: Live, usesPlayer: true },
  { id: "recap", section: "game", icon: "recap", labelKey: "tab.recap", component: Recap, usesCatalog: true },
  { id: "champion", section: "hpl", icon: "champion", labelKey: "tab.champion", component: Champion, hidden: true, parent: "tierlist", usesCatalog: true },
  { id: "settings", section: "players", icon: "settings", labelKey: "tab.settings", component: Settings, usesCatalog: true, hidden: true },
] as const satisfies readonly TabDef[];

export type Tab = (typeof TABS)[number]["id"];

export const tabLabel = (key: TKey): string => t(key);

export const usesPlayer = (id: Tab): boolean => TABS.some((t) => t.id === id && "usesPlayer" in t);
export const usesCatalog = (id: Tab): boolean => TABS.some((t) => t.id === id && "usesCatalog" in t);
