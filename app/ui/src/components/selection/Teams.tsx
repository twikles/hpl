import { tip } from "../../ui/Tips";
import { useEffect, useState } from "react";
import { initials } from "../../format";
import type { Catalog } from "../../generated/Catalog";
import type { Draft } from "../../generated/Draft";
import { t, type TKey } from "../../i18n";
import { championImage, championName } from "../../profile-format";
import GameIcon from "../GameIcon";

/** Secondes restantes, rafraîchies en continu. */
export function useRemaining(endsAtMs: number | null): number | null {
  const seconds = () => (endsAtMs === null ? null : Math.max(0, Math.ceil((endsAtMs - Date.now()) / 1000)));
  // Regardé souvent, mais l'état ne change (donc ne redessine) qu'à chaque seconde.
  const [left, setLeft] = useState(seconds);
  useEffect(() => {
    if (endsAtMs === null) return;
    setLeft(seconds());
    const timer = setInterval(() => setLeft(seconds()), 250);
    return () => clearInterval(timer);
  }, [endsAtMs]);
  return endsAtMs === null ? null : left;
}

const PHASES: Record<string, TKey> = {
  PLANNING: "draft.planning",
  BAN_PICK: "draft.banPick",
  FINALIZATION: "draft.finalization",
  GAME_STARTING: "draft.launching",
};

export function Timer({ draft }: { draft: Draft }) {
  const launching = draft.phase === "GAME_STARTING";
  const left = useRemaining(launching ? null : draft.endsAtMs);
  // Plus long reste vu dans la phase : la ligne se vide à partir de là.
  const [total, setTotal] = useState({ phase: draft.phase, seconds: 0 });
  if (left !== null && (total.phase !== draft.phase || left > total.seconds)) setTotal({ phase: draft.phase, seconds: left });
  const label = PHASES[draft.phase];
  if (!label || (left === null && !launching)) return null;
  return (
    <div className={left !== null && left <= 10 ? "sx-timer low" : "sx-timer"} role="timer">
      <span>{t(label)}</span>
      {left !== null && (
        <>
          <strong>{`${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`}</strong>
          <i className="sx-track" aria-hidden="true">
            <b style={{ transform: `scaleX(${total.seconds > 0 ? left / total.seconds : 0})` }} />
          </i>
        </>
      )}
    </div>
  );
}

/** Cinq cases par équipe, à leur place dès le début. */
export function Bans({ ids = [], label, cls, catalog }: { ids?: number[]; label: TKey; cls: string; catalog: Catalog | null }) {
  return (
    <ul className={`sx-bans ${cls}`} aria-label={t(label)}>
      {Array.from({ length: 5 }, (_, i) => {
        const id = ids[i];
        const name = id ? championName(catalog, id, "") : "";
        return (
          <li key={i} className={id ? "sx-ban" : "sx-ban none"} {...tip(name)}>
            {id ? <GameIcon src={championImage(catalog, id, "")} fallback={<span className="sx-noimg">{initials(name)}</span>} /> : null}
            <span className="sr-only">{id ? t("draft.banned", { name }) : t("draft.noBan")}</span>
          </li>
        );
      })}
    </ul>
  );
}
