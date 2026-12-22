import { useEffect, useReducer, useState } from "react";
import { useBridge } from "../../bridge";
import type { Friend } from "../../generated/Friend";
import { watchWindow } from "../../window-visible";
import { friendsMemory, refreshFriends, shownPresence } from "./friends-data";

/** Rythme auquel on regarde s'il y a quelque chose à faire ; les budgets sont dans `friends-data`. */
const TICK_MS = 15_000;

/** La liste d'amis et qui joue en ce moment ; rien n'est sondé tant que la fenêtre n'est pas visible. */
export function useFriendsWatch() {
  const bridge = useBridge();
  const [friends, setFriends] = useState<Friend[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [, redraw] = useReducer((n: number) => n + 1, 0);

  useEffect(() => {
    let alive = true;
    bridge
      .listFriends()
      .then((list) => alive && setFriends(list))
      .catch((err: unknown) => {
        console.error("list_friends", err);
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [bridge]);

  useEffect(() => {
    if (!friends?.length) return;
    let alive = true;
    const stop = () => !alive || !view.shown();
    const run = () => {
      redraw();
      void refreshFriends(bridge, friends, stop, () => alive && redraw());
    };
    const view = watchWindow(bridge, run);
    run();
    const timer = setInterval(run, TICK_MS);
    return () => {
      alive = false;
      view.stop();
      clearInterval(timer);
    };
  }, [bridge, friends]);

  const memory = friendsMemory(bridge);
  const now = Date.now();
  const playing = (friends ?? []).flatMap((friend) => {
    const game = shownPresence(memory, friend.puuid, now)?.game;
    return game ? [{ friend, game }] : [];
  });
  return { friends, setFriends, failed, memory, now, playing };
}
