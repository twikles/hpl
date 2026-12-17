import { useEffect, useState } from "react";
import { useBridge } from "./bridge";
import Header, { type Tab } from "./components/Header";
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

  return (
    <div className="app">
      <Header state={state} tab={tab} onTab={setTab} />
      {tab === "selection" ? <Selection state={state} /> : <Settings />}
    </div>
  );
}
