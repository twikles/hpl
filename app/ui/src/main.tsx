import "./main-styles";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BridgeContext, bridge } from "./bridge";
import { cachedBridge } from "./bridge/cache";
import { followLanguage, takeReturnTab } from "./language-boot";
import { watchUiErrors } from "./ui-errors";
import ErrorBoundary, { windowKind } from "./ui/ErrorBoundary";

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
/** Chaque fenêtre ne charge que son écran : l'overlay, en jeu, n'embarque pas l'application. */
async function screen() {
  if (window.__HPL_OVERLAY__ === "edit") {
    const { default: OverlayEdit } = await import("./overlay/OverlayEdit");
    return <OverlayEdit bridge={bridge} />;
  }
  if ("__HPL_OVERLAY__" in window) {
    const { default: Overlay } = await import("./overlay/Overlay");
    return <Overlay />;
  }
  if ("__HPL_LOADING__" in window) {
    const { default: Loading } = await import("./loading/Loading");
    // Sans cache : chaque nouvel essai doit interroger le serveur.
    return <Loading bridge={bridge} />;
  }
  const { default: App } = await import("./App");
  return (
    <BridgeContext.Provider value={kept}>
      <App initialTab={back} />
    </BridgeContext.Provider>
  );
}

if (root) {
  void screen().then((content) => createRoot(root).render(
    <StrictMode>
      <ErrorBoundary kind={windowKind(window)}>{content}</ErrorBoundary>
    </StrictMode>,
  ));
}
