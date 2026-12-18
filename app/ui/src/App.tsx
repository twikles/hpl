import { useEffect, useState } from "react";
import { useBridge } from "./bridge";
import Backdrop from "./components/Backdrop";
import Header, { type Tab } from "./components/Header";
import { splashUrl } from "./format";
import type { AppState } from "./generated/AppState";
import Selection from "./screens/Selection";
import Settings from "./screens/Settings";

export default function App() {
  const bridge = useBridge();
  const [state, setState] = useState<AppState | null>(null);
  const [tab, setTab] = useState<Tab>("selection");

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

  const inSelect = tab === "selection" && state?.lcu === "champ_select" && state.selection !== null;
  return (
    <div className="app">
      <Backdrop url={inSelect ? splashUrl(state?.labels) : null} />
      <Header state={state} tab={tab} onTab={setTab} />
      {tab === "selection" ? <Selection key="selection" state={state} /> : <Settings key="settings" />}
    </div>
  );
}
