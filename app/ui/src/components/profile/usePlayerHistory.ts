import { useCallback, useEffect, useRef, useState } from "react";
import { useBridge } from "../../bridge";
import type { HistoryPage } from "../../generated/HistoryPage";
import type { MatchScores } from "../../generated/MatchScores";
import type { MatchSummary } from "../../generated/MatchSummary";
import { profileErrorText } from "../../profile-format";

/** Au-delà, les parties plus anciennes ne se chargent qu'à la demande (bouton). */
export const AUTO_LOAD_MAX = 100;

interface State {
  puuid: string;
  matches: MatchSummary[];
  scores: MatchScores[];
  hasMore: boolean;
  loading: boolean;
  error: string;
}

const empty = (puuid: string): State => ({ puuid, matches: [], scores: [], hasMore: false, loading: true, error: "" });

/** Historique d'un joueur, toutes files, page par page. `nonce` : tout relire. */
export function usePlayerHistory(puuid: string, nonce: number) {
  const bridge = useBridge();
  const [state, setState] = useState<State>(() => empty(puuid));
  // Une seule page demandée à la fois, et les réponses d'une lecture abandonnée sont ignorées.
  const run = useRef({ id: 0, busy: false });

  const fetchPage = useCallback(
    (start: number) => {
      const id = run.current.id;
      run.current.busy = true;
      setState((s) => ({ ...s, loading: true, error: "" }));
      bridge
        .getHistory(puuid, start, null)
        .then((page: HistoryPage) => {
          if (run.current.id !== id) return;
          run.current.busy = false;
          setState((s) => {
            const seen = new Set(s.matches.map((m) => m.matchId));
            const fresh = page.matches.filter((m) => !seen.has(m.matchId));
            const added = new Set(fresh.map((m) => m.matchId));
            return {
              puuid,
              matches: [...s.matches, ...fresh].sort((a, b) => b.gameCreation - a.gameCreation),
              scores: [...s.scores, ...(page.scores ?? []).filter((x) => added.has(x.matchId))],
              hasMore: page.hasMore,
              loading: false,
              error: "",
            };
          });
        })
        .catch((err: unknown) => {
          console.error("get_history", err);
          if (run.current.id !== id) return;
          run.current.busy = false;
          setState((s) => ({ ...s, loading: false, error: profileErrorText(err) }));
        });
    },
    [bridge, puuid],
  );

  useEffect(() => {
    run.current = { id: run.current.id + 1, busy: false };
    setState(empty(puuid));
    fetchPage(0);
  }, [puuid, nonce, fetchPage]);

  const current = state.puuid === puuid ? state : empty(puuid);
  const loadMore = () => {
    if (!run.current.busy && current.hasMore) fetchPage(current.matches.length);
  };
  return { ...current, loadMore, retry: () => !run.current.busy && fetchPage(current.matches.length) };
}
