import { useCallback, useEffect, useState } from "react";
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
 * Les dernières parties du joueur (file au choix), au moins `WINDOW` quand elles existent.
 * `queue` : identifiants de file (« Normale » en a deux), `null` = toutes.
 */
export function useRecentWindow(puuid: string, queue: readonly number[] | null): RecentWindow & { reload(): void } {
  const bridge = useBridge();
  const src = useHistory(puuid);
  const [nonce, setNonce] = useState(0);
  const key = `${puuid}:${queue?.join("+") ?? "all"}:${nonce}`;
  const [load, setLoad] = useState<RecentWindow & { key: string }>({ key, status: "loading" });
  // Sans filtre, la première page vient de la source partagée.
  const shared = queue === null ? src : null;
  const sharedStatus = shared?.status ?? "ready";
  const sharedPage = shared?.page ?? null;
  useEffect(() => {
    if (sharedStatus === "loading") return void setLoad({ key, status: "loading" });
    if (sharedStatus === "failed") return void setLoad({ key, status: "failed" });
    let alive = true;
    setLoad({ key, status: "loading" });
    (async () => {
      // Une file « Normale » regroupe plusieurs identifiants : une requête chacun, fusionnées par date.
      const pages = async (start: number | null) =>
        Promise.all((queue ?? [null]).map((q) => bridge.getHistory(puuid, start ?? 0, q)));
      const firsts = sharedPage ? [sharedPage] : await pages(0);
      let matches = firsts.flatMap((p) => p.matches);
      let scores = firsts.flatMap((p) => p.scores ?? []);
      // 20 parties par page : la seconde ne part que s'il en manque pour atteindre la fenêtre.
      if (firsts.some((p) => p.hasMore) && gamesOf(matches, puuid).length < WINDOW) {
        const more = await Promise.all(
          (queue ?? [null]).map((q, i) => (firsts[i]?.hasMore ? bridge.getHistory(puuid, firsts[i]!.matches.length, q) : null)),
        );
        matches = matches.concat(more.flatMap((p) => p?.matches ?? []));
        scores = scores.concat(more.flatMap((p) => p?.scores ?? []));
      }
      return { matches: matches.sort((a, b) => b.gameCreation - a.gameCreation), scores };
    })()
      .then(({ matches, scores }) => alive && setLoad({ key, status: "ready", matches, scores }))
      .catch((err: unknown) => {
        console.error("get_history", err);
        if (alive) setLoad({ key, status: "failed" });
      });
    return () => {
      alive = false;
    };
  }, [bridge, puuid, queue, key, sharedStatus, sharedPage]);
  const reload = useCallback(() => {
    if (queue === null) src.reload();
    setNonce((n) => n + 1);
  }, [queue, src.reload]);
  const current: RecentWindow = load.key === key ? load : { status: "loading" };
  return { ...current, reload };
}
