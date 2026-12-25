import { useBridge } from "../bridge";
import { t } from "../i18n";
import { RIOT_NOTICE } from "../i18n/riot";

/** Mention légale et liens, ouverts dans le navigateur. */
export default function Legal() {
  const bridge = useBridge();
  const link = (page: "terms" | "privacy") => (
    <button type="button" className="st-btn" onClick={() => void bridge.openLegal(page).catch((err: unknown) => console.error("open_legal", err))}>
      {t(`legal.${page}`)}
    </button>
  );
  return (
    <div>
      <p className="st-note" lang="en">
        {RIOT_NOTICE}
      </p>
      {link("terms")} {link("privacy")}
    </div>
  );
}
