import { useRef, useState } from "react";
import type { Catalog } from "../../generated/Catalog";
import type { DraftPick } from "../../generated/DraftPick";
import { t } from "../../i18n";
import { championImage, championName } from "../../profile-format";
import { useDismiss } from "../../ui/dismiss";
import { tip } from "../../ui/Tips";
import GameIcon from "../GameIcon";
import Icon from "../Icon";
import DuelRecap from "./DuelRecap";

interface Props {
  /** Mon champion. */
  mine: number;
  /** Celui du build affiché ou reconnu en face ; `null` : inconnu. */
  current: number | null;
  /** Adversaires dont le champion est pris. */
  enemies: readonly DraftPick[];
  catalog: Catalog | null;
  onPick(championId: number): void;
}

/** « vs Zed » : un clic montre l'équipe adverse, pour dire qui est vraiment en face. */
export default function Opponent({ mine, current, enemies, catalog, onPick }: Props) {
  const [open, setOpen] = useState(false);
  /** Duel dont la note s'écrit : si l'adversaire change, la saisie ne passe pas à un autre. */
  const [noting, setNoting] = useState<number | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useDismiss(open, [button, list], () => setOpen(false));
  const nameOf = (id: number) => championName(catalog, id, "");
  const face = (id: number) => <GameIcon src={championImage(catalog, id, "")} fallback={null} />;
  return (
    <>
      {current !== null && <DuelRecap key={`${mine}:${current}`} mine={mine} foe={current} foeName={nameOf(current)} editing={noting === current} onEdit={(on) => setNoting(on ? current : null)} fallback={button} />}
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
          <div ref={list} className="sx-foes">
            <div role="group" aria-label={t("counters.opponent")}>
              {enemies.map(({ championId }) => (
                <button
                  key={championId}
                  type="button"
                  aria-pressed={championId === current}
                  aria-label={nameOf(championId)}
                  {...tip(nameOf(championId))}
                  onClick={() => {
                    setOpen(false);
                    setNoting(null);
                    button.current?.focus();
                    onPick(championId);
                  }}
                >
                  {face(championId)}
                </button>
              ))}
            </div>
            {current !== null && (
              <button
                type="button"
                className="sx-note"
                aria-label={t("notes.editFor", { name: nameOf(current) })}
                {...tip(t("duelNote.label", { name: nameOf(current) }))}
                onClick={() => {
                  setOpen(false);
                  setNoting(current);
                }}
              >
                <Icon name="pencil" size={16} />
              </button>
            )}
          </div>
        )}
      </div>
    </>
  );
}
