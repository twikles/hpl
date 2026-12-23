import "./main-styles";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import Overlay from "./overlay/Overlay";

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      {"__HPL_OVERLAY__" in window ? <Overlay /> : <App />}
    </StrictMode>,
  );
}
