import { useEffect, useState } from "react";
import { useBridge } from "../bridge";
import { t } from "../i18n";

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
        .then(async (s) => (s.overlayEnabled || s.overlayGoldEnabled ? (await bridge.getGameFullscreen()) === true : false))
        .then((found) => alive && setShown(found))
        .catch((err: unknown) => console.error("get_game_fullscreen", err));
    look();
    const timer = setInterval(look, EVERY_MS);
    return () => {
      alive = false;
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
