import { useEffect, useRef, useState } from "react";
import { useAccounts } from "../../account";
import type { Catalog } from "../../generated/Catalog";
import { t } from "../../i18n";
import { initials } from "../../format";
import { profileIconUrl } from "../../profile-format";
import GameIcon from "../GameIcon";
import { useAction } from "../../ui/action";

/** Comptes connus sur cette machine : en choisir un, ou le dissocier après confirmation. */
export default function AccountsList({ catalog }: { catalog: Catalog | null }) {
  const accounts = useAccounts();
  const [leaving, setLeaving] = useState<string | null>(null);
  const list = accounts?.state?.accounts ?? [];
  // Une seule écriture à la fois ; `working` dit sur quelle ligne.
  const [working, setWorking] = useState("");
  const change = useAction(async (run: () => Promise<unknown>) => run());
  const start = (name: string, run: () => Promise<unknown>) => {
    setWorking(name);
    change.run(run);
  };
  // Le focus va sur « Annuler » à la question, puis revient au bouton « Dissocier ».
  const root = useRef<HTMLUListElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const back = useRef("");
  useEffect(() => {
    if (leaving !== null) return cancel.current?.focus();
    if (back.current) root.current?.querySelector<HTMLElement>(`[data-unlink="${CSS.escape(back.current)}"]`)?.focus();
    back.current = "";
  }, [leaving]);
  if (!accounts || list.length === 0) return <p className="st-note">{t("settings.noAccount")}</p>;
  const active = accounts.active.riotId;
  return (
    <ul className="st-accounts" ref={root}>
      {list.map((a) => {
        const name = `${a.riotId.gameName}#${a.riotId.tagLine}`;
        const current = active?.gameName === a.riotId.gameName && active.tagLine === a.riotId.tagLine;
        return (
          <li key={name}>
            <span className="st-avatar">
              <GameIcon src={profileIconUrl(catalog, a.profileIconId)} fallback={initials(a.riotId.gameName)} />
            </span>
            <span className="st-who">
              <strong>{name}</strong>
              {a.summonerLevel > 0 && <small>{t("account.level", { level: a.summonerLevel })}</small>}
            </span>
            {leaving === name ? (
              <>
                <button
                  type="button"
                  className="st-btn danger"
                  onClick={() => {
                    setLeaving(null);
                    start(name, () => accounts.remove(a.riotId));
                  }}
                >
                  {t("settings.confirm")}
                </button>
                <button
                  ref={cancel}
                  type="button"
                  className="st-btn"
                  onClick={() => {
                    back.current = name;
                    setLeaving(null);
                  }}
                >
                  {t("invite.cancel")}
                </button>
              </>
            ) : (
              <>
                {current ? (
                  <span className="st-tag">{t("settings.activeAccount")}</span>
                ) : (
                  <button type="button" className="st-btn" aria-label={t("settings.useAccount", { name })} aria-busy={(change.busy && working === name) || undefined} onClick={() => start(name, () => accounts.switchTo(a.riotId))}>
                    {t("settings.use")}
                  </button>
                )}
                <button type="button" className="st-btn" aria-label={t("settings.unlinkAccount", { name })} data-unlink={name} aria-busy={(change.busy && working === name && current) || undefined} onClick={() => setLeaving(name)}>
                  {t("settings.unlink")}
                </button>
              </>
            )}
          </li>
        );
      })}
    </ul>
  );
}
