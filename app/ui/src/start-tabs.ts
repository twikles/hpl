import type { TKey } from "./i18n";

/** Onglets proposés à l'ouverture de l'application (identifiants du menu). */
export const START_TABS = [
  { id: "home", labelKey: "tab.home" },
  { id: "tierlist", labelKey: "tab.tierlist" },
  { id: "ladder", labelKey: "tab.ladder" },
  { id: "selection", labelKey: "tab.selection" },
  { id: "profile", labelKey: "tab.profile" },
  { id: "history", labelKey: "tab.history" },
  { id: "collection", labelKey: "tab.collection" },
] as const satisfies readonly { id: string; labelKey: TKey }[];

export const startTab = (id: string | undefined) => START_TABS.find((s) => s.id === id)?.id;
