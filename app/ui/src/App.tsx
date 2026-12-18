import { useEffect, useState } from "react";
import { useBridge } from "./bridge";
import Backdrop from "./components/Backdrop";
import Header, { type Tab } from "./components/Header";
import { splashUrl } from "./format";
import type { AppState } from "./generated/AppState";
import type { RiotId } from "./generated/RiotId";
import { useCatalog, usePlayer } from "./player";
import History from "./screens/History";
import Profile from "./screens/Profile";
import Selection from "./screens/Selection";
import Settings from "./screens/Settings";

export default function App({ initialTab = "selection" }: { initialTab?: Tab }) {
  const bridge = useBridge();
  const [state, setState] = useState<AppState | null>(null);
  const [tab, setTab] = useState<Tab>(initialTab);
  // Profil et Historique ne chargent rien avant la première visite.
  const [playerUsed, setPlayerUsed] = useState(initialTab === "profile" || initialTab === "history");
  const [friend, setFriend] = useState<RiotId | null>(null);
  const player = usePlayer(bridge, friend, playerUsed);
  const catalog = useCatalog(bridge, playerUsed);

  useEffect(() => {
    // Un évènement `hpl://state` est toujours plus récent que la réponse de
    // `getState` : celle-ci n'est appliquée que si aucun évènement n'est arrivé.
    let gotEvent = false;
    let active = true;
    const stop = bridge.onState((s) => {
      gotEvent = true;
      setState(s);
    });
    bridge
      .getState()
      .then((s) => {
        if (active && !gotEvent) setState(s);
      })
      .catch((err: unknown) => console.error("get_state indisponible", err));
    return () => {
      active = false;
      stop();
    };
  }, [bridge]);

  const onTab = (t: Tab) => {
    if (t === "profile" || t === "history") setPlayerUsed(true);
    // Revenir sur Profil depuis Réglages relit « Mon Riot ID ».
    if ((t === "profile" || t === "history") && tab === "settings" && !friend) player.reload();
    setTab(t);
  };
  const playerProps = {
    player,
    catalog,
    onSearch: (id: RiotId) => setFriend(id),
    onBack: () => setFriend(null),
    onSettings: () => onTab("settings"),
  };

  const inSelect = tab === "selection" && state?.lcu === "champ_select" && state.selection !== null;
  return (
    <div className="app">
      <Backdrop url={inSelect ? splashUrl(state?.labels) : null} />
      <Header state={state} tab={tab} onTab={onTab} />
      {tab === "selection" && <Selection key="selection" state={state} />}
      {tab === "profile" && <Profile key="profile" {...playerProps} />}
      {tab === "history" && <History key="history" {...playerProps} />}
      {tab === "settings" && <Settings key="settings" />}
    </div>
  );
}
