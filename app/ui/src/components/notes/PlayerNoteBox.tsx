import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useAccounts } from "../../account";
import { useBridge } from "../../bridge";
import type { RiotId } from "../../generated/RiotId";
import { t } from "../../i18n";
import { noteMemory } from "./note-memory";

/** Même borne que `hpl_lcu::notes::MAX_NOTE_UNITS` (unités UTF-16). */
export const NOTE_MAX = 500;

const errorText = (code: unknown) =>
  code === "full" ? t("notes.full") : code === "too_long" ? t("notes.tooLong") : t("notes.saveFailed");

interface Props {
  puuid: string;
  riotId: RiotId;
  className?: string;
}

/**
 * Note personnelle sur un joueur : rappelée si elle existe, modifiable sur
 * place. Jamais sur un de mes comptes liés. L'appelant ne l'affiche ni pour un
 * bot ni pour un joueur masqué (une note rappelée le ferait reconnaître) et
 * met `key={puuid}`.
 */
export default function PlayerNoteBox({ puuid, riotId, className }: Props) {
  const accounts = useAccounts();
  // Comptes pas encore lus, ou illisibles : rien, plutôt qu'une note sur soi.
  if (accounts && (!accounts.state || accounts.unreadable)) return null;
  const mine = accounts?.state?.accounts.some(
    (a) =>
      a.puuid === puuid ||
      (a.riotId.gameName.toLowerCase() === riotId.gameName.toLowerCase() &&
        a.riotId.tagLine.toLowerCase() === riotId.tagLine.toLowerCase()),
  );
  if (mine) return null;
  return <Note puuid={puuid} name={`${riotId.gameName}#${riotId.tagLine}`} className={className} />;
}

function Note({ puuid, name, className = "" }: { puuid: string; name: string; className?: string }) {
  const bridge = useBridge();
  const memory = noteMemory(bridge);
  const id = useId();
  /** `undefined` : lecture en cours ; `null` : lecture impossible. */
  const [saved, setSaved] = useState<string | null | undefined>(undefined);
  /** Le stockage existe mais ne se lit pas : ce n'est pas « aucune note ». */
  const [corrupt, setCorrupt] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const keep = useRef<HTMLButtonElement>(null);
  // Le focus ne bouge que sur une action de l'utilisateur, pas au rappel d'un brouillon.
  const focusNext = useRef<"field" | "toggle" | "keep" | null>(null);

  useEffect(() => {
    let alive = true;
    const restore = () => setDraft(memory.drafts.get(puuid) ?? null);
    // Une écriture lancée avant un démontage se termine avant la relecture.
    (memory.writes.get(puuid) ?? Promise.resolve())
      .then(() => bridge.getPlayerNote(puuid))
      .then((n) => {
        if (!alive) return;
        setSaved(n?.text ?? "");
        restore();
      })
      .catch((err: unknown) => {
        console.error("get_player_note", err);
        if (!alive) return;
        if (err !== "corrupt") return setSaved(null);
        setCorrupt(true);
        setSaved("");
        restore();
      });
    return () => {
      alive = false;
    };
  }, [bridge, memory, puuid]);

  useEffect(() => {
    const target = { field, toggle, keep }[focusNext.current ?? "field"].current;
    if (focusNext.current && target) {
      target.focus();
      focusNext.current = null;
    }
  });

  if (saved === undefined) return null;
  // Sans lecture réussie, pas de saisie : elle écraserait une note existante.
  if (saved === null) {
    return (
      <div className={`note ${className}`}>
        <span className="muted note-error">{t("notes.unavailable")}</span>
      </div>
    );
  }

  const edit = (text: string) => {
    memory.drafts.set(puuid, text);
    setDraft(text);
  };
  const open = () => {
    focusNext.current = "field";
    edit(saved);
  };
  const close = () => {
    memory.drafts.delete(puuid);
    focusNext.current = "toggle";
    setDraft(null);
    setConfirming(false);
    setError("");
  };
  const save = (text: string) => {
    setBusy(true);
    setError("");
    const write = bridge
      .setPlayerNote(puuid, text)
      .then((n) => {
        setCorrupt(false);
        setSaved(n?.text ?? "");
        close();
      })
      .catch((err: unknown) => {
        console.error("set_player_note", err);
        // Le bouton désactivé a perdu le clavier.
        focusNext.current = "field";
        setConfirming(false);
        setError(errorText(err));
      })
      .finally(() => {
        memory.writes.delete(puuid);
        setBusy(false);
      });
    memory.writes.set(puuid, write);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (draft !== null && !busy) save(draft);
  };
  const stopConfirm = () => {
    focusNext.current = "field";
    setConfirming(false);
  };
  const keys = (e: KeyboardEvent) => {
    if (e.key.toLowerCase() !== "escape") return;
    e.preventDefault();
    if (busy) return;
    if (confirming) stopConfirm();
    else close();
  };
  const warning = corrupt && (
    <span role="status" className="note-error">
      {t("notes.corrupt")}
    </span>
  );

  if (draft === null) {
    return (
      <div className={`note ${className}`}>
        {warning}
        {saved && (
          <p className="note-text">
            <span className="label">{t("notes.title")}</span>
            {saved}
          </p>
        )}
        <button
          ref={toggle}
          type="button"
          className="tl-sort note-toggle"
          aria-label={t(saved ? "notes.editFor" : "notes.addFor", { name })}
          onClick={open}
        >
          {t(saved ? "notes.edit" : "notes.add")}
        </button>
      </div>
    );
  }
  return (
    <form className={`note ${className}`} onSubmit={submit} onKeyDown={keys}>
      {warning}
      <label htmlFor={id}>{t("notes.label", { name })}</label>
      <textarea
        ref={field}
        id={id}
        rows={3}
        maxLength={NOTE_MAX}
        readOnly={busy}
        value={draft}
        aria-describedby={`${id}-help`}
        onChange={(e) => edit(e.target.value)}
      />
      <span id={`${id}-help`} className="muted note-help">
        {t("notes.help", { n: draft.length, max: NOTE_MAX })}
      </span>
      {error && (
        <p role="alert" className="note-error">
          {error}
        </p>
      )}
      {confirming ? (
        <div className="note-actions" role="group" aria-label={t("notes.confirm")}>
          <span>{t("notes.confirm")}</span>
          <button type="button" className="seg wide" disabled={busy} onClick={() => save("")}>
            {t("notes.confirmDelete")}
          </button>
          <button ref={keep} type="button" className="seg wide" disabled={busy} onClick={stopConfirm}>
            {t("notes.keep")}
          </button>
        </div>
      ) : (
        <div className="note-actions">
          <button type="submit" className="seg wide" disabled={busy}>
            {t("notes.save")}
          </button>
          <button type="button" className="seg wide" disabled={busy} onClick={close}>
            {t("notes.cancel")}
          </button>
          {saved && (
            <button
              type="button"
              className="seg wide"
              disabled={busy}
              onClick={() => {
                focusNext.current = "keep";
                setConfirming(true);
              }}
            >
              {t("notes.delete")}
            </button>
          )}
        </div>
      )}
    </form>
  );
}
