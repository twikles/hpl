import { useEffect, useState } from "react";
import { useAccounts } from "../../account";
import { useBridge } from "../../bridge";
import type { LpGame } from "../../generated/LpGame";
import type { LpPoint } from "../../generated/LpPoint";
import { profileErrorText } from "../../profile-format";

export type Lp = { puuid: string; points: LpPoint[]; games?: LpGame[] } | { puuid: string; error: string } | null;

/** Courbe de LP d'un joueur ; `null` tant qu'elle charge. */
/** `refresh` : change pour redemander la courbe (l'ancienne reste affichée). */
export function useLp(puuid: string | undefined, refresh = 0): Lp {
  const bridge = useBridge();
  const [lp, setLp] = useState<Lp>(null);
  // Fin de partie : la courbe est redemandée.
  const played = useAccounts()?.played ?? 0;
  useEffect(() => {
    if (!puuid) return;
    let alive = true;
    bridge
      .getLp(puuid)
      .then((h) => alive && setLp({ puuid, points: h.points, games: h.games }))
      .catch((err: unknown) => {
        console.error("get_lp", err);
        // Relecture ratée : la courbe déjà montrée reste.
        if (alive) setLp((prev) => (prev?.puuid === puuid && "points" in prev ? prev : { puuid, error: profileErrorText(err) }));
      });
    return () => {
      alive = false;
    };
  }, [bridge, puuid, refresh, played]);
  return lp && lp.puuid === puuid ? lp : null;
}
