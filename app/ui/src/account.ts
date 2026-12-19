// Compte actif : pour l'instant le Riot ID du client League (ou réglage
// « Mon Riot ID »). Les comptes liés (P3-11) se branchent ici, sans toucher aux écrans.
import { useEffect, useState } from "react";
import type { Bridge } from "./bridge";
import type { RiotId } from "./generated/RiotId";
import type { RiotIdSource } from "./generated/RiotIdSource";

export interface ActiveAccount {
  /** `undefined` tant que la lecture n'est pas terminée ; `null` si aucun compte. */
  riotId: RiotId | null | undefined;
  source: RiotIdSource | null;
}

export function useActiveAccount(bridge: Bridge): ActiveAccount {
  const [account, setAccount] = useState<ActiveAccount>({ riotId: undefined, source: null });
  useEffect(() => {
    let alive = true;
    bridge
      .getMyRiotId()
      .then((me) => alive && setAccount({ riotId: me?.riotId ?? null, source: me?.source ?? null }))
      .catch((err: unknown) => {
        console.error("get_my_riot_id", err);
        if (alive) setAccount({ riotId: null, source: null });
      });
    return () => {
      alive = false;
    };
  }, [bridge]);
  return account;
}
