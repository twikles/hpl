import { useEffect, useState } from "react";
import { useBridge } from "./bridge";
import Backdrop from "./components/Backdrop";
import Header from "./components/Header";
import Sidebar from "./components/nav/Sidebar";
import { splashUrl } from "./format";
import type { AppState } from "./generated/AppState";
import type { RiotId } from "./generated/RiotId";
import { useCatalog, usePlayer } from "./player";
import { TABS, usesPlayer, type Tab } from "./tabs";

export default function App({ initialTab = "home" }: { initialTab?: Tab }) {
  const bridge = useBridge();
  const [state, setState] = useState<AppState | null>(null);
  const [tab, setTab] = useState<Tab>(initialTab);
  // Profil et Historique ne chargent rien avant la première visite.
  const [playerUsed, setPlayerUsed] = useState(usesPlayer(initialTab));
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
    if (usesPlayer(t)) setPlayerUsed(true);
    // Revenir sur Profil depuis Réglages relit « Mon Riot ID ».
    if (usesPlayer(t) && tab === "settings" && !friend) player.reload();
    setTab(t);
  };
  const screenProps = {
    state,
    player,
    catalog,
    onSearch: (id: RiotId) => setFriend(id),
    onBack: () => setFriend(null),
    onSettings: () => onTab("settings"),
    onNavigate: (id: string) => {
      const known = TABS.find((def) => def.id === id);
      if (known) onTab(known.id);
    },
  };

  const inSelect = tab === "selection" && state?.lcu === "champ_select" && state.selection !== null;
  return (
    <div className="app">
      <Backdrop url={inSelect ? splashUrl(state?.labels) : null} />
      <Header state={state} />
      <div className="body">
        <Sidebar tab={tab} onTab={onTab} />
        {TABS.filter((def) => def.id === tab).map(({ id, component: Screen }) => (
          <Screen key={id} {...screenProps} />
        ))}
      </div>
    </div>
  );
}
