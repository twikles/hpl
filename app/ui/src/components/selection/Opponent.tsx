import { useRef, useState } from "react";
import type { Catalog } from "../../generated/Catalog";
import type { DraftPick } from "../../generated/DraftPick";
import { t } from "../../i18n";
import { championImage, championName } from "../../profile-format";
import { useDismiss } from "../../ui/dismiss";
import { tip } from "../../ui/Tips";
import GameIcon from "../GameIcon";
import Icon from "../Icon";

interface Props {
  /** Celui du build affiché ou reconnu en face ; `null` : inconnu. */
  current: number | null;
  /** Adversaires dont le champion est pris. */
  enemies: readonly DraftPick[];
  catalog: Catalog | null;
  onPick(championId: number): void;
}

/** « vs Zed » : un clic montre l'équipe adverse, pour dire qui est vraiment en face. */
export default function Opponent({ current, enemies, catalog, onPick }: Props) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useDismiss(open, [button, list], () => setOpen(false));
  const nameOf = (id: number) => championName(catalog, id, "");
  const face = (id: number) => <GameIcon src={championImage(catalog, id, "")} fallback={null} />;
  return (
    <div className="sx-foe">
      <button ref={button} type="button" className="sx-vs" aria-expanded={open} aria-label={current === null ? t("counters.opponent") : undefined} onClick={() => setOpen((o) => !o)}>
        {t("draft.vs")}{" "}
        {current !== null && (
          <>
            {face(current)}
            <strong>{nameOf(current)}</strong>
          </>
        )}
        <Icon name="chevronDown" size={13} />
      </button>
      {open && (
        <div ref={list} className="sx-foes" role="group" aria-label={t("counters.opponent")}>
          {enemies.map(({ championId }) => (
            <button
              key={championId}
              type="button"
              aria-pressed={championId === current}
              aria-label={nameOf(championId)}
              {...tip(nameOf(championId))}
              onClick={() => {
                setOpen(false);
                button.current?.focus();
                onPick(championId);
              }}
            >
              {face(championId)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
