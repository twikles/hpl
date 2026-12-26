// Saison des comptes liés autres que l'actif (lui passe par `useSeasonStats`).
import { useEffect } from "react";
import { rootOf, type Bridge } from "../../bridge";
import type { LinkedAccount } from "../../generated/LinkedAccount";

/** Comptes déjà demandés, par pont : revenir au tableau de bord ne redemande rien. */
const asked = new WeakMap<Bridge, Set<string>>();

function askedBy(bridge: Bridge): Set<string> {
  const known = asked.get(rootOf(bridge)) ?? new Set<string>();
  asked.set(rootOf(bridge), known);
  return known;
}

/** Demande une fois par lancement l'import de la saison des autres comptes liés, l'un après l'autre. */
export function useLinkedSeasons(bridge: Bridge, accounts: readonly LinkedAccount[], active: string): void {
  const others = accounts
    .map((a) => a.puuid)
    .filter((p) => p && p !== active)
    .join(" ");
  useEffect(() => {
    void (async () => {
      const known = askedBy(bridge);
      for (const puuid of others.split(" ")) {
        if (!puuid || known.has(puuid)) continue;
        known.add(puuid);
        try {
          await bridge.requestSeasonImport(puuid);
          // Une demande jamais lue perd sa place, et ses parties, après un jour.
          await bridge.getSeasonStats(puuid, null);
        } catch (err) {
          console.error("season", err);
          known.delete(puuid);
        }
      }
    })();
  }, [bridge, others]);
}

/** Compte retiré : le serveur ne suit plus sa saison. Au mieux, sans bloquer le retrait. */
export async function forgetSeason(bridge: Bridge, puuid: string): Promise<void> {
  askedBy(bridge).delete(puuid);
  try {
    await bridge.cancelSeasonImport(puuid);
  } catch (err) {
    console.error("cancel_season_import", err);
  }
}
