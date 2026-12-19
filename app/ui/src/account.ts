// Compte actif : source de vérité = les comptes liés (commandes `*_account`).
// Les écrans lisent `useActiveAccount()` ; le fournisseur vit dans `App`.
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { Bridge } from "./bridge";
import type { AccountsState } from "./generated/AccountsState";
import type { LinkedAccount } from "./generated/LinkedAccount";
import type { RankedEntry } from "./generated/RankedEntry";
import type { RiotId } from "./generated/RiotId";
import type { RiotIdSource } from "./generated/RiotIdSource";
import { profileErrorText } from "./profile-format";

export interface ActiveAccount {
  /** `undefined` tant que la lecture n'est pas terminée ; `null` si aucun compte. */
  riotId: RiotId | null | undefined;
  source: RiotIdSource | null;
  account: LinkedAccount | null;
}

export interface Accounts {
  /** `undefined` : pas encore lu. */
  state: AccountsState | undefined;
  active: ActiveAccount;
  /** Change à chaque basculement, ajout ou retrait : les écrans s'y rechargent. */
  revision: number;
  /** Dernier message d'erreur d'une action (ajout refusé…), vide sinon. */
  error: string;
  /** Liste ouverte (la carte du compte et l'Accueil la pilotent). */
  pickerOpen: boolean;
  setPickerOpen(open: boolean): void;
  switchTo(id: RiotId): Promise<void>;
  add(raw: { gameName: string; tagLine: string }): Promise<boolean>;
  remove(id: RiotId): Promise<void>;
}

const same = (a: RiotId, b: RiotId) =>
  a.gameName.toLowerCase() === b.gameName.toLowerCase() && a.tagLine.toLowerCase() === b.tagLine.toLowerCase();

/** Compte actif d'un état : celui du réglage, sinon celui du client, sinon le premier. */
export function activeOf(state: AccountsState | undefined): ActiveAccount {
  if (!state) return { riotId: undefined, source: null, account: null };
  const account =
    state.accounts.find((a) => state.active && same(a.riotId, state.active)) ??
    state.accounts.find((a) => a.origin === "client") ??
    state.accounts[0] ??
    null;
  return {
    riotId: account?.riotId ?? null,
    source: account ? (account.origin === "client" ? "client" : "settings") : null,
    account,
  };
}

/**
 * Lit les comptes liés. `refreshKey` (ex. l'état du client) relance la lecture :
 * `get_my_riot_id` lie d'abord le compte du client ouvert s'il est inconnu.
 */
export function useAccountsSource(bridge: Bridge, refreshKey: string): Accounts {
  const [state, setState] = useState<AccountsState | undefined>(undefined);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState("");
  const [pickerOpen, setPickerOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      await bridge.getMyRiotId().catch(() => null);
      const next = await bridge.listAccounts();
      if (!alive) return;
      setState((prev) => {
        if (JSON.stringify(prev) !== JSON.stringify(next)) setRevision((r) => r + 1);
        return next;
      });
    })().catch((err: unknown) => {
      console.error("list_accounts", err);
      if (alive) setState((prev) => prev ?? { accounts: [], active: null });
    });
    return () => {
      alive = false;
    };
  }, [bridge, refreshKey]);

  const apply = useCallback((next: AccountsState) => {
    setState(next);
    setRevision((r) => r + 1);
    setError("");
  }, []);

  const switchTo = useCallback(
    async (id: RiotId) => {
      try {
        apply(await bridge.setActiveAccount(id.gameName, id.tagLine));
      } catch (err) {
        console.error("set_active_account", err);
      }
    },
    [bridge, apply],
  );
  const add = useCallback(
    async (raw: { gameName: string; tagLine: string }) => {
      try {
        apply(await bridge.addAccount(raw.gameName, raw.tagLine));
        return true;
      } catch (err) {
        setError(profileErrorText(err));
        return false;
      }
    },
    [bridge, apply],
  );
  const remove = useCallback(
    async (id: RiotId) => {
      try {
        apply(await bridge.removeAccount(id.gameName, id.tagLine));
      } catch (err) {
        console.error("remove_account", err);
      }
    },
    [bridge, apply],
  );

  const active = useMemo(() => activeOf(state), [state]);
  return { state, active, revision, error, pickerOpen, setPickerOpen, switchTo, add, remove };
}

export const AccountsContext = createContext<Accounts | null>(null);

const NONE: ActiveAccount = { riotId: undefined, source: null, account: null };

/** Compte actif partagé ; `riotId` vaut `undefined` hors de `App`. */
export function useActiveAccount(): ActiveAccount {
  return useContext(AccountsContext)?.active ?? NONE;
}

export const useAccounts = (): Accounts | null => useContext(AccountsContext);

// ---- Rang gardé en local : affiché « non actualisé » quand le serveur ne répond pas ----

export interface CachedRank {
  entry: RankedEntry | null;
  atMs: number;
}

const cacheKey = (id: RiotId) => `hpl.rank.${id.gameName}#${id.tagLine}`.toLowerCase();

export function readRankCache(id: RiotId): CachedRank | null {
  try {
    const raw = localStorage.getItem(cacheKey(id));
    return raw ? (JSON.parse(raw) as CachedRank) : null;
  } catch {
    return null;
  }
}

export function writeRankCache(id: RiotId, entry: RankedEntry | null, atMs = Date.now()): void {
  try {
    localStorage.setItem(cacheKey(id), JSON.stringify({ entry, atMs } satisfies CachedRank));
  } catch {
    // Stockage indisponible : le cache est facultatif.
  }
}
