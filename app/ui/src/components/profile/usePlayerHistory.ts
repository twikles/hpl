import { useCallback, useEffect, useRef, useState } from "react";
import { useBridge } from "../../bridge";
import type { HistoryPage } from "../../generated/HistoryPage";
import type { MatchScores } from "../../generated/MatchScores";
import type { MatchSummary } from "../../generated/MatchSummary";
import { profileErrorText } from "../../profile-format";

/** Au-delà, les parties plus anciennes ne se chargent qu'à la demande (bouton). */
export const AUTO_LOAD_MAX = 100;

interface State {
  /** Joueur et file des parties gardées. */
  key: string;
  matches: MatchSummary[];
  scores: MatchScores[];
  hasMore: boolean;
  loading: boolean;
  error: string;
}

const empty = (key: string): State => ({ key, matches: [], scores: [], hasMore: false, loading: true, error: "" });

/** Historique d'un joueur, page par page ; `queue` `null` = toutes files. Sans joueur, rien n'est demandé. */
export function usePlayerHistory(puuid: string, queue: number | null = null) {
  const bridge = useBridge();
  const key = `${puuid}/${queue}`;
  const [state, setState] = useState<State>(() => empty(key));
  // Une seule page demandée à la fois, et les réponses d'une lecture abandonnée sont ignorées.
  const run = useRef({ id: 0, busy: false });

  const fetchPage = useCallback(
    (start: number, count?: number) => {
      const id = run.current.id;
      run.current.busy = true;
      setState((s) => ({ ...s, loading: true, error: "" }));
      (count === undefined ? bridge.getHistory(puuid, start, queue) : bridge.getHistory(puuid, start, queue, undefined, count))
        .then((page: HistoryPage) => {
          if (run.current.id !== id) return;
          run.current.busy = false;
          setState((s) => {
            const seen = new Set(s.matches.map((m) => m.matchId));
            const fresh = page.matches.filter((m) => !seen.has(m.matchId));
            return {
              key: s.key,
              matches: [...s.matches, ...fresh].sort((a, b) => b.gameCreation - a.gameCreation),
              // Une partie revue prend les notes de la dernière lecture.
              scores: [...s.scores.filter((x) => !(page.scores ?? []).some((n) => n.matchId === x.matchId)), ...(page.scores ?? [])],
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
    [bridge, puuid, queue],
  );

  useEffect(() => {
    run.current = { id: run.current.id + 1, busy: false };
    setState(empty(key));
    if (puuid) fetchPage(0);
  }, [puuid, key, fetchPage]);

  const current = state.key === key ? state : empty(key);
  /** Page suivante, de `count` parties (celle du serveur sinon). */
  const fill = (count?: number) => {
    if (!run.current.busy && current.hasMore) fetchPage(current.matches.length, count);
  };
  return { ...current, fill, loadMore: () => fill(), retry: () => !run.current.busy && fetchPage(current.matches.length) };
}
