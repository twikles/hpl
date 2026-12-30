import { useEffect, useState } from "react";
import { useBridge } from "../../bridge";
import type { LiveBoardSeat } from "../../generated/LiveBoardSeat";
import type { LiveGame } from "../../generated/LiveGame";
import { watchWindow } from "../../window-visible";

/** Le jeu est sur ce PC : le relire souvent ne coûte rien au serveur. */
export const BOARD_MS = 5_000;

const seatKey = (s: { teamId: number; championId: number }) => `${s.teamId}-${s.championId}`;

/** Le tableau des scores de `game`, par équipe et champion ; vide si le jeu de ce PC
 * n'est pas cette partie (un autre compte, un jeu pas encore chargé). */
export function useLiveBoard(game: LiveGame | undefined): ReadonlyMap<string, LiveBoardSeat> {
  const bridge = useBridge();
  const [read, setRead] = useState<LiveBoardSeat[]>([]);
  const gameId = game?.gameId;
  useEffect(() => {
    setRead([]);
    if (gameId === undefined) return;
    let alive = true;
    const view = watchWindow(bridge);
    const ask = () =>
      bridge
        .getLiveBoard()
        .then((board) => alive && setRead(board))
        .catch((err: unknown) => console.error("get_live_board", err));
    ask();
    const timer = setInterval(() => view.shown() && ask(), BOARD_MS);
    return () => {
      alive = false;
      view.stop();
      clearInterval(timer);
    };
  }, [bridge, gameId]);

  const seats = new Set(game?.participants.map(seatKey));
  const same = !!game && read.length === game.participants.length && read.every((s) => seats.has(seatKey(s)));
  return new Map(same ? read.map((s) => [seatKey(s), s]) : []);
}
