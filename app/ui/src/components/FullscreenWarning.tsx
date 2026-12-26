import { useEffect, useState } from "react";
import { useBridge } from "../bridge";
import { t } from "../i18n";
import { tip } from "../ui/Tips";
import Icon from "./Icon";
import { watchWindow } from "../window-visible";

const EVERY_MS = 30_000;

/** Pastille : un overlay est demandé mais le jeu est en plein écran exclusif. */
export default function FullscreenWarning({ onSettings }: { onSettings(): void }) {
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
    // Fenêtre cachée : personne ne lit la pastille ; relu dès qu'elle revient.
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
    <button type="button" className="hpill warn" {...tip(t("overlay.fullscreen"))} onClick={onSettings}>
      <Icon name="alert" size={15} />
      <span aria-hidden="true">{t("overlay.hidden")}</span>
      <span className="sr-only" role="alert">
        {t("overlay.fullscreen")}
      </span>
    </button>
  );
}
