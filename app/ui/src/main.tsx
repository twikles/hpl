import "./main-styles";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { BridgeContext, bridge } from "./bridge";
import { cachedBridge } from "./bridge/cache";

// Les réponses du serveur sont gardées : affichage immédiat, pas de doublons.
const kept = cachedBridge(bridge);
const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      <BridgeContext.Provider value={kept}>
        <App />
      </BridgeContext.Provider>
    </StrictMode>,
  );
}
