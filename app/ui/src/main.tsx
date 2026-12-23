import "./main-styles";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { BridgeContext, bridge } from "./bridge";
import { cachedBridge } from "./bridge/cache";
import { followLanguage, takeReturnTab } from "./language-boot";
import Loading from "./loading/Loading";
import Overlay from "./overlay/Overlay";
import OverlayEdit from "./overlay/OverlayEdit";
import { watchUiErrors } from "./ui-errors";

declare global {
  interface Window {
    __HPL_OVERLAY__?: unknown;
    __HPL_LOADING__?: unknown;
  }
}

watchUiErrors((message) => bridge.reportUiError(message));
// Les réponses du serveur sont gardées : affichage immédiat, pas de doublons.
const kept = cachedBridge(bridge);
const root = document.getElementById("root");
void followLanguage(kept);
const back = takeReturnTab();
if (root) {
  createRoot(root).render(
    <StrictMode>
      {window.__HPL_OVERLAY__ === "edit" ? (
        <OverlayEdit bridge={bridge} />
      ) : "__HPL_OVERLAY__" in window ? (
        <Overlay />
      ) : "__HPL_LOADING__" in window ? (
        // Sans cache : chaque nouvel essai doit interroger le serveur.
        <Loading bridge={bridge} />
      ) : (
        <BridgeContext.Provider value={kept}>
          <App initialTab={back} />
        </BridgeContext.Provider>
      )}
    </StrictMode>,
  );
}
