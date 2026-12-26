import type { TKey } from "./i18n";

/** Onglets proposés à l'ouverture de l'application (identifiants du menu) ; la Sélection s'ouvre d'elle-même. */
export const START_TABS = [
  { id: "home", labelKey: "tab.home" },
  { id: "tierlist", labelKey: "tab.tierlist" },
  { id: "ladder", labelKey: "tab.ladder" },
  { id: "history", labelKey: "tab.history" },
  { id: "collection", labelKey: "tab.collection" },
] as const satisfies readonly { id: string; labelKey: TKey }[];

export const startTab = (id: string | undefined) => START_TABS.find((s) => s.id === id)?.id;
