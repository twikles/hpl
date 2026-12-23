import "./main-styles";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import Overlay from "./overlay/Overlay";

declare global {
  interface Window {
    __HPL_OVERLAY__?: unknown;
  }
}

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      {"__HPL_OVERLAY__" in window ? <Overlay kind={window.__HPL_OVERLAY__} /> : <App />}
    </StrictMode>,
  );
}
