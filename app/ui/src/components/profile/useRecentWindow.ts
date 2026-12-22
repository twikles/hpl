import { useCallback, useEffect, useRef, useState } from "react";
import { useBridge } from "../../bridge";
import type { MatchScores } from "../../generated/MatchScores";
import type { MatchSummary } from "../../generated/MatchSummary";
import { useHistory } from "./history-source";
import { gamesOf, WINDOW } from "./tiles-format";

export type RecentWindow =
  | { status: "loading" }
  | { status: "failed" }
  | { status: "ready"; matches: MatchSummary[]; scores: MatchScores[] };

/**
 * Les dernières parties du joueur, toutes files, au moins `WINDOW` quand elles existent :
 * au plus deux pages, chargées une fois ; les files se filtrent ensuite sur place.
 */
export function useRecentWindow(puuid: string): RecentWindow & { reload(): void; refreshing: boolean } {
  const bridge = useBridge();
  const src = useHistory(puuid);
  const [nonce, setNonce] = useState(0);
  const key = `${puuid}:${nonce}`;
  const [load, setLoad] = useState<RecentWindow & { key: string }>({ key, status: "loading" });
  // La première page vient de la source partagée.
  const { status, page } = src;
  useEffect(() => {
    if (status === "failed") return void setLoad({ key, status: "failed" });
    if (status === "loading" || !page) return void setLoad({ key, status: "loading" });
    let alive = true;
    setLoad({ key, status: "loading" });
    (async () => {
      let matches = page.matches;
      let scores = page.scores ?? [];
      // 20 parties par page : la seconde ne part que s'il en manque pour atteindre la fenêtre.
      if (page.hasMore && gamesOf(matches, puuid).length < WINDOW) {
        const more = await bridge.getHistory(puuid, matches.length, null);
        // Une partie jouée entre les deux pages décale tout : pas de doublon.
        const seen = new Set(matches.map((m) => m.matchId));
        const added = more.matches.filter((m) => !seen.has(m.matchId));
        const replaced = new Set(added.map((m) => m.matchId));
        matches = matches.concat(added);
        scores = scores.filter((s) => !replaced.has(s.matchId)).concat((more.scores ?? []).filter((s) => replaced.has(s.matchId)));
      }
      return { matches: [...matches].sort((a, b) => b.gameCreation - a.gameCreation), scores };
    })()
      .then((got) => alive && setLoad({ key, status: "ready", ...got }))
      .catch((err: unknown) => {
        console.error("get_history", err);
        if (alive) setLoad({ key, status: "failed" });
      });
    return () => {
      alive = false;
    };
  }, [bridge, puuid, key, status, page]);
  const reload = useCallback(() => {
    src.reload();
    setNonce((n) => n + 1);
  }, [src.reload]);
  const current: RecentWindow = load.key === key ? load : { status: "loading" };
  // Pendant un rechargement, les parties déjà lues du même joueur restent affichées.
  const last = useRef<{ puuid: string; value: RecentWindow } | null>(null);
  if (current.status === "ready") last.current = { puuid, value: current };
  const kept = current.status === "loading" && last.current?.puuid === puuid ? last.current.value : null;
  return { ...(kept ?? current), refreshing: kept !== null, reload };
}
