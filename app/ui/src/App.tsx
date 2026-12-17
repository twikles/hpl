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

  useEffect(() => bridge.onState(setState), [bridge]);

  return (
    <div className="app">
      <Header state={state} tab={tab} onTab={setTab} />
      {tab === "selection" ? <Selection state={state} /> : <Settings />}
    </div>
  );
}
