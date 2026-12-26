import { useEffect, useState } from "react";
import { useBridge } from "../bridge";
import { t } from "../i18n";
import { watchWindow } from "../window-visible";

const EVERY_MS = 30_000;

/** Bandeau : un overlay est demandé mais le jeu est en plein écran exclusif. */
export default function FullscreenWarning() {
  const bridge = useBridge();
  const [shown, setShown] = useState(false);
  useEffect(() => {
    let alive = true;
    const look = () =>
      bridge
        .getSettings()
        .then(async (s) => (s.overlayEnabled ? (await bridge.getGameFullscreen()) === true : false))
        .then((found) => alive && setShown(found))
        .catch((err: unknown) => console.error("get_game_fullscreen", err));
    look();
    // Fenêtre cachée : personne ne lit le bandeau ; relu dès qu'elle revient.
    const win = watchWindow(bridge, () => win.shown() && void look());
    const timer = setInterval(() => win.shown() && void look(), EVERY_MS);
    return () => {
      alive = false;
      win.stop();
      clearInterval(timer);
    };
  }, [bridge]);
  if (!shown) return null;
  return (
    <p className="fs-warning" role="alert">
      {t("overlay.fullscreen")}
    </p>
  );
}
