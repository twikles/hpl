import { invoke } from "@tauri-apps/api/core";
import type { AccountsState } from "../generated/AccountsState";

/** Comptes liés (locaux) : liste, ajout vérifié par le serveur, retrait, bascule. */
export interface AccountsBridge {
  listAccounts(): Promise<AccountsState>;
  /** Rejette avec un `ProfileErrorKind` (`"invalid_riot_id"`, `"not_found"`…). */
  addAccount(gameName: string, tagLine: string): Promise<AccountsState>;
  removeAccount(gameName: string, tagLine: string): Promise<AccountsState>;
  setActiveAccount(gameName: string, tagLine: string): Promise<AccountsState>;
}

export const accountsBridge: AccountsBridge = {
  listAccounts: () => invoke<AccountsState>("list_accounts"),
  addAccount: (gameName, tagLine) => invoke<AccountsState>("add_account", { gameName, tagLine }),
  removeAccount: (gameName, tagLine) => invoke<AccountsState>("remove_account", { gameName, tagLine }),
  setActiveAccount: (gameName, tagLine) => invoke<AccountsState>("set_active_account", { gameName, tagLine }),
};
