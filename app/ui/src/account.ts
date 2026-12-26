// Compte actif : source de vérité = les comptes liés (commandes `*_account`).
// Les écrans lisent `useActiveAccount()` ; le fournisseur vit dans `App`.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { Bridge } from "./bridge";
import { forgetDuels } from "./components/selection/duels";
import { forgetSeason } from "./components/season/linked-seasons";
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
  /** La lecture a échoué : `state` est vide faute de mieux, pas parce qu'il n'y a aucun compte. */
  unreadable: boolean;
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
  /** Les rangs ont pu changer (fin de partie) : les lecteurs de `revision` relisent. */
  refresh(): void;
  /** Nombre de ces fins de partie : l'historique affiché est relu à chacune. */
  played: number;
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
  const [unreadable, setUnreadable] = useState(false);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState("");
  const [pickerOpen, setPickerOpen] = useState(false);
  // Dernier état connu (hors rendu) et numéro de la dernière action de l'utilisateur :
  // une relecture lancée avant une action ne doit pas écraser son résultat.
  const latest = useRef<AccountsState | undefined>(undefined);
  const actions = useRef(0);

  useEffect(() => {
    let alive = true;
    const started = actions.current;
    (async () => {
      await bridge.getMyRiotId().catch(() => null);
      const next = await bridge.listAccounts();
      if (!alive || actions.current !== started) return;
      if (JSON.stringify(latest.current) !== JSON.stringify(next)) setRevision((r) => r + 1);
      latest.current = next;
      setUnreadable(false);
      setState(next);
    })().catch((err: unknown) => {
      console.error("list_accounts", err);
      if (!alive || actions.current !== started || latest.current) return;
      latest.current = { accounts: [], active: null };
      setUnreadable(true);
      setState(latest.current);
    });
    return () => {
      alive = false;
    };
  }, [bridge, refreshKey]);

  const apply = useCallback((next: AccountsState) => {
    actions.current += 1;
    latest.current = next;
    setUnreadable(false);
    setState(next);
    setRevision((r) => r + 1);
    setError("");
  }, []);

  const switchTo = useCallback(
    async (id: RiotId) => {
      actions.current += 1;
      try {
        apply(await bridge.setActiveAccount(id.gameName, id.tagLine));
      } catch (err) {
        console.error("set_active_account", err);
        setError(profileErrorText(err));
      }
    },
    [bridge, apply],
  );
  const add = useCallback(
    async (raw: { gameName: string; tagLine: string }) => {
      actions.current += 1;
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
      actions.current += 1;
      const gone = latest.current?.accounts.find((a) => same(a.riotId, id));
      try {
        const next = await bridge.removeAccount(id.gameName, id.tagLine);
        apply(next);
        clearRankCache(id, gone?.puuid);
        if (gone?.puuid && !next.accounts.some((a) => a.puuid === gone.puuid)) {
          forgetDuels(gone.puuid);
          void forgetSeason(bridge, gone.puuid);
        }
      } catch (err) {
        console.error("remove_account", err);
        setError(profileErrorText(err));
      }
    },
    [bridge, apply],
  );

  // Un échec concerne la boîte où il est arrivé : la refermer l'efface.
  const openPicker = useCallback((open: boolean) => {
    if (!open) setError("");
    setPickerOpen(open);
  }, []);

  const [played, setPlayed] = useState(0);
  const refresh = useCallback(() => {
    setRevision((r) => r + 1);
    setPlayed((n) => n + 1);
  }, []);

  const active = useMemo(() => activeOf(state), [state]);
  return { state, unreadable, active, revision, error, pickerOpen, setPickerOpen: openPicker, switchTo, add, remove, refresh, played };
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

/** Clé du cache : le puuid quand il est connu (stable si le Riot ID change), sinon Nom#TAG. */
const cacheKey = (id: RiotId, puuid?: string) => (puuid ? `hpl.rank.${puuid}` : `hpl.rank.${id.gameName}#${id.tagLine}`).toLowerCase();

export function readRankCache(id: RiotId, puuid?: string): CachedRank | null {
  try {
    const raw = localStorage.getItem(cacheKey(id, puuid)) ?? (puuid ? localStorage.getItem(cacheKey(id)) : null);
    return raw ? (JSON.parse(raw) as CachedRank) : null;
  } catch {
    return null;
  }
}

export function writeRankCache(id: RiotId, entry: RankedEntry | null, puuid?: string, atMs = Date.now()): void {
  try {
    localStorage.setItem(cacheKey(id, puuid), JSON.stringify({ entry, atMs } satisfies CachedRank));
  } catch {
    // Stockage indisponible : le cache est facultatif.
  }
}

/** Oublie le rang gardé d'un compte retiré (sous les deux clés possibles). */
export function clearRankCache(id: RiotId, puuid?: string): void {
  try {
    localStorage.removeItem(cacheKey(id));
    if (puuid) localStorage.removeItem(cacheKey(id, puuid));
  } catch {
    // Rien à nettoyer.
  }
}
