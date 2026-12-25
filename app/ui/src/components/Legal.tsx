import { useEffect, useState } from "react";
import { useBridge } from "../bridge";
import { t } from "../i18n";
import { RIOT_NOTICE } from "../i18n/riot";

/** Mention légale et liens, ouverts dans le navigateur. */
export default function Legal() {
  const bridge = useBridge();
  // Sans adresse fixée, aucun lien.
  const [links, setLinks] = useState(false);
  useEffect(() => {
    let alive = true;
    bridge
      .hasLegalPages()
      .then((has) => alive && setLinks(has))
      .catch((err: unknown) => console.error("has_legal_pages", err));
    return () => {
      alive = false;
    };
  }, [bridge]);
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
      {links && (
        <>
          {link("terms")} {link("privacy")}
        </>
      )}
    </div>
  );
}
