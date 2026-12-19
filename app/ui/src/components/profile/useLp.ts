import { useEffect, useState } from "react";
import { useBridge } from "../../bridge";
import type { LpPoint } from "../../generated/LpPoint";
import { profileErrorText } from "../../profile-format";

export type Lp = { puuid: string; points: LpPoint[] } | { puuid: string; error: string } | null;

/** Courbe de LP d'un joueur ; `null` tant qu'elle charge. */
export function useLp(puuid: string | undefined): Lp {
  const bridge = useBridge();
  const [lp, setLp] = useState<Lp>(null);
  useEffect(() => {
    if (!puuid) return;
    let alive = true;
    setLp(null);
    bridge
      .getLp(puuid)
      .then((h) => alive && setLp({ puuid, points: h.points }))
      .catch((err: unknown) => {
        console.error("get_lp", err);
        if (alive) setLp({ puuid, error: profileErrorText(err) });
      });
    return () => {
      alive = false;
    };
  }, [bridge, puuid]);
  return lp && lp.puuid === puuid ? lp : null;
}
