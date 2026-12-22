import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useBridge } from "../../bridge";
import { t } from "../../i18n";

/** Même borne que `hpl_lcu::notes::MAX_NOTE_CHARS`. */
export const NOTE_MAX = 500;

const errorText = (code: unknown) =>
  code === "full" ? t("notes.full") : code === "too_long" ? t("notes.tooLong") : t("notes.saveFailed");

/**
 * Note personnelle sur un joueur : rappelée si elle existe, modifiable sur
 * place. À n'afficher ni pour un bot ni pour un joueur masqué (une note
 * rappelée le ferait reconnaître). L'appelant met `key={puuid}`.
 */
export default function PlayerNoteBox({ puuid, name }: { puuid: string; name: string }) {
  const bridge = useBridge();
  const id = useId();
  /** `undefined` : lecture en cours ; `null` : lecture impossible. */
  const [saved, setSaved] = useState<string | null | undefined>(undefined);
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);

  useEffect(() => {
    let alive = true;
    bridge
      .getPlayerNote(puuid)
      .then((n) => alive && setSaved(n?.text ?? ""))
      .catch((err: unknown) => {
        console.error("get_player_note", err);
        if (alive) setSaved(null);
      });
    return () => {
      alive = false;
    };
  }, [bridge, puuid]);

  const open = draft !== null;
  // Le formulaire fermé, le clavier revient sur le bouton qui l'a ouvert.
  useEffect(() => {
    if (wasOpen.current && !open) toggle.current?.focus();
    wasOpen.current = open;
  }, [open]);

  if (saved === undefined) return null;
  // Sans lecture réussie, pas de saisie : elle écraserait une note existante.
  if (saved === null) return <span className="muted note-error">{t("notes.unavailable")}</span>;

  const close = () => {
    setDraft(null);
    setError("");
  };
  const save = (text: string) => {
    setBusy(true);
    setError("");
    bridge
      .setPlayerNote(puuid, text)
      .then((n) => {
        setSaved(n?.text ?? "");
        close();
      })
      .catch((err: unknown) => {
        console.error("set_player_note", err);
        setError(errorText(err));
      })
      .finally(() => setBusy(false));
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (draft !== null) save(draft);
  };
  const keys = (e: KeyboardEvent) => {
    if (e.key.toLowerCase() === "escape") {
      e.preventDefault();
      close();
    }
  };

  if (draft === null) {
    return (
      <div className="note">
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
          onClick={() => setDraft(saved)}
        >
          {t(saved ? "notes.edit" : "notes.add")}
        </button>
      </div>
    );
  }
  return (
    <form className="note" onSubmit={submit} onKeyDown={keys}>
      <label htmlFor={id}>{t("notes.label", { name })}</label>
      <textarea
        id={id}
        autoFocus
        rows={3}
        maxLength={NOTE_MAX}
        value={draft}
        aria-describedby={`${id}-help`}
        onChange={(e) => setDraft(e.target.value)}
      />
      <span id={`${id}-help`} className="muted note-help">
        {t("notes.help", { n: draft.length, max: NOTE_MAX })}
      </span>
      {error && (
        <p role="alert" className="note-error">
          {error}
        </p>
      )}
      <div className="note-actions">
        <button type="submit" className="seg wide" disabled={busy}>
          {t("notes.save")}
        </button>
        <button type="button" className="seg wide" onClick={close}>
          {t("notes.cancel")}
        </button>
        {saved && (
          <button type="button" className="seg wide" disabled={busy} onClick={() => save("")}>
            {t("notes.delete")}
          </button>
        )}
      </div>
    </form>
  );
}
