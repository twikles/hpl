import "./main-styles";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { BridgeContext, bridge } from "./bridge";
import { cachedBridge } from "./bridge/cache";
import Overlay from "./overlay/Overlay";

declare global {
  interface Window {
    __HPL_OVERLAY__?: unknown;
  }
}

// Les réponses du serveur sont gardées : affichage immédiat, pas de doublons.
const kept = cachedBridge(bridge);
const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      {"__HPL_OVERLAY__" in window ? (
        <Overlay kind={window.__HPL_OVERLAY__} />
      ) : (
        <BridgeContext.Provider value={kept}>
          <App />
        </BridgeContext.Provider>
      )}
    </StrictMode>,
  );
}
