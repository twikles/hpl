import { useCallback, useEffect, useRef, useState } from "react";
import { useAccounts } from "../../account";
import { useBridge } from "../../bridge";
import type { HistoryPage } from "../../generated/HistoryPage";
import type { MatchScores } from "../../generated/MatchScores";
import type { MatchSummary } from "../../generated/MatchSummary";
import { profileErrorText } from "../../profile-format";
import { gamesOf, WINDOW } from "./tiles-format";

/** Au-delà, les parties plus anciennes ne se chargent qu'à la demande (bouton). */
export const AUTO_LOAD_MAX = 100;

/** La plus grande page que le serveur sert. */
const PAGE_MAX = 20;

/**
 * Charge toute la suite jusqu'à la première partie d'avant `since` (le début du
 * split), sans attendre le défilement. Sans `since`, ne fait rien ; une erreur
 * arrête, « Réessayer » reprend.
 */
export function useLoadSince(history: { matches: readonly MatchSummary[]; hasMore: boolean; loading: boolean; error: string; fill(count?: number): void }, since: number | undefined) {
  const count = history.matches.length;
  const oldest = history.matches.at(-1)?.gameCreation;
  const more = !!since && history.hasMore && !history.loading && !history.error && oldest !== undefined && oldest >= since;
  // Une page sans aucune partie nouvelle : ne pas la redemander sans fin.
  const asked = useRef("");
  useEffect(() => {
    const at = `${history.matches[0]?.matchId} ${count}`;
    if (!more || asked.current === at) return;
    asked.current = at;
    history.fill(PAGE_MAX);
    // `fill` change à chaque rendu : seuls ces états décident d'une nouvelle page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [more, count]);
}

/** Pages lues au plus pour les chiffres, comme `useRecentWindow`. */
const WINDOW_PAGES = 2;

interface State {
  /** Joueur et file des parties gardées. */
  key: string;
  matches: MatchSummary[];
  scores: MatchScores[];
  hasMore: boolean;
  loading: boolean;
  error: string;
  /** Pages d'affilée déjà lues. */
  pages: number;
  /**
   * Les parties dont se tirent les chiffres : les mêmes que `useRecentWindow` sur l'accueil,
   * figées dès qu'elles suffisent. Charger la suite ne les fait plus bouger ; `null` d'ici là.
   */
  recent: Read | null;
}

type Read = { matches: MatchSummary[]; scores: MatchScores[] };

/** Ajoute une page aux parties gardées ; une partie revue prend les notes de la dernière lecture. */
function merged(s: Read, page: HistoryPage): Read {
  const seen = new Set(s.matches.map((m) => m.matchId));
  return {
    matches: [...s.matches, ...page.matches.filter((m) => !seen.has(m.matchId))].sort((a, b) => b.gameCreation - a.gameCreation),
    scores: [...s.scores.filter((x) => !(page.scores ?? []).some((n) => n.matchId === x.matchId)), ...(page.scores ?? [])],
  };
}

const empty = (key: string): State => ({ key, matches: [], scores: [], hasMore: false, loading: true, error: "", pages: 0, recent: null });

/** Historique d'un joueur, page par page ; `queue` `null` = toutes files. Sans joueur, rien n'est demandé. */
export function usePlayerHistory(puuid: string, queue: number | null = null) {
  const bridge = useBridge();
  const key = `${puuid}/${queue}`;
  const [state, setState] = useState<State>(() => empty(key));
  // Une seule page demandée à la fois, et les réponses d'une lecture abandonnée sont ignorées.
  const run = useRef({ id: 0, busy: false });

  const shown = useRef<string>(undefined);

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
            const read = merged(s, page);
            const hasMore = start === 0 && s.matches.length > page.matches.length ? s.hasMore : page.hasMore;
            const pages = start === 0 ? Math.max(1, s.pages) : s.pages + 1;
            const enough = !hasMore || pages >= WINDOW_PAGES || gamesOf(read.matches, puuid).length >= WINDOW;
            const recent = s.recent ? (start === 0 ? merged(s.recent, page) : s.recent) : enough ? read : null;
            return { key: s.key, ...read, hasMore, loading: false, error: "", pages, recent };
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
    // Écran rechargé : la première page se fond dans les parties déjà affichées.
    const again = shown.current === key;
    shown.current = key;
    if (!again) setState(empty(key));
    if (puuid) fetchPage(0);
  }, [puuid, key, fetchPage]);

  // Fin de partie : la première page est relue et ajoutée, la liste reste affichée.
  const played = useAccounts()?.played ?? 0;
  const read = useRef(played);
  useEffect(() => {
    if (read.current === played) return;
    read.current = played;
    if (!puuid) return;
    const id = run.current.id;
    bridge
      .getHistory(puuid, 0, queue)
      .then((page: HistoryPage) => {
        if (run.current.id !== id) return;
        setState((s) => ({ ...s, ...merged(s, page), recent: s.recent && merged(s.recent, page), hasMore: s.matches.length ? s.hasMore : page.hasMore, error: "" }));
      })
      .catch((err: unknown) => console.error("get_history", err));
  }, [bridge, puuid, queue, played]);

  const current = state.key === key ? state : empty(key);
  /** Page suivante, de `count` parties (celle du serveur sinon). */
  const fill = (count?: number) => {
    if (!run.current.busy && current.hasMore) fetchPage(current.matches.length, count);
  };
  return { ...current, fill, loadMore: () => fill(), retry: () => !run.current.busy && fetchPage(current.matches.length) };
}
