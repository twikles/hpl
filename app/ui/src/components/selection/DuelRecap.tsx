import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { useAccounts } from "../../account";
import { t } from "../../i18n";
import { tip } from "../../ui/Tips";
import { DUEL_NOTE_MAX, duelRecord, readDuelNote, writeDuelNote } from "./duels";

interface Props {
  mine: number;
  foe: number;
  foeName: string;
  editing: boolean;
  onEdit(editing: boolean): void;
  /** Reprend le clavier quand il ne reste rien à montrer ici. */
  fallback: RefObject<HTMLElement | null>;
}

/**
 * Mes parties contre le champion d'en face et ma note sur ce duel, à côté de
 * « vs Zed ». Rien tant qu'il n'y a ni l'un ni l'autre. L'appelant met une
 * `key` par duel.
 */
export default function DuelRecap({ mine, foe, foeName, editing, onEdit, fallback }: Props) {
  const accounts = useAccounts();
  const puuid = accounts?.active.account?.puuid;
  const played = accounts?.played;
  const record = useMemo(() => (puuid ? duelRecord(puuid, foe) : null), [puuid, foe, played]);
  const [note, setNote] = useState(() => readDuelNote(mine, foe));
  const before = useRef(note);
  const field = useRef<HTMLInputElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const back = useRef(false);

  useEffect(() => {
    if (editing) {
      before.current = note;
      field.current?.focus();
    } else if (back.current) {
      back.current = false;
      (button.current ?? fallback.current)?.focus();
    }
  }, [editing]);

  // Écrit à chaque frappe : quitter l'écran en pleine saisie ne perd rien.
  const change = (text: string) => {
    setNote(text);
    writeDuelNote(mine, foe, text);
  };
  const keys = (e: KeyboardEvent) => {
    const kept = { Enter: true, Escape: false }[e.key];
    if (kept === undefined) return;
    e.preventDefault();
    if (!kept) change(before.current);
    back.current = true;
    onEdit(false);
  };

  if (editing)
    return (
      <input
        ref={field}
        className="sx-duel"
        type="text"
        maxLength={DUEL_NOTE_MAX}
        value={note}
        aria-label={t("duelNote.label", { name: foeName })}
        placeholder={t("duelNote.label", { name: foeName })}
        onChange={(e) => change(e.target.value)}
        onBlur={() => onEdit(false)}
        onKeyDown={keys}
      />
    );
  const text = note.trim();
  if (!record && !text) return null;
  const score = record && t("duelNote.record", { name: foeName, wins: record.wins, losses: record.losses });
  return (
    <button
      ref={button}
      type="button"
      className="sx-duel"
      aria-label={[score, text, t(text ? "notes.edit" : "notes.add")].filter(Boolean).join(". ")}
      {...tip(text || t("notes.add"))}
      onClick={() => onEdit(true)}
    >
      {text && <span>{text}</span>}
      {record && (
        <>
          <b className="good">{t("rank.wins", { n: record.wins })}</b>
          <b className="bad">{t("rank.losses", { n: record.losses })}</b>
        </>
      )}
    </button>
  );
}
