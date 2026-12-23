import { useEffect, useState } from "react";
import type { Bridge } from "../../bridge";
import { numberFormat, t } from "../../i18n";

const percent = numberFormat({ style: "percent", maximumFractionDigits: 0 });

type Note = "" | "refused" | "reset" | "failed";

const NOTES: Record<Exclude<Note, "">, string> = {
  refused: t("settings.overlayRefused"),
  reset: t("settings.overlayResetDone"),
  failed: t("settings.overlayFailed"),
};

/** Boutons « Déplacer » et « Réinitialiser », et ce qui est arrivé. */
export function useOverlayMove(bridge: Bridge) {
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState<Note>("");

  useEffect(() => {
    let alive = true;
    // Un évènement reçu avant la réponse est plus récent qu'elle.
    let told = false;
    const stop = bridge.onOverlayEditing((v) => {
      told = true;
      setEditing(v);
    });
    bridge
      .getOverlayEditing()
      .then((v) => alive && !told && setEditing(v))
      .catch((err: unknown) => console.error("get_overlay_editing", err));
    return () => {
      alive = false;
      stop();
    };
  }, [bridge]);

  const failed = (command: string) => (err: unknown) => {
    console.error(command, err);
    setNote("failed");
  };
  const move = () => {
    const wanted = !editing;
    setNote("");
    bridge
      .setOverlayEditing(wanted)
      .then((got) => {
        setEditing(got);
        if (wanted && !got) setNote("refused");
      })
      .catch(failed("set_overlay_editing"));
  };
  const reset = () => {
    setNote("");
    bridge
      .resetOverlayPosition()
      .then(() => setNote("reset"))
      .catch(failed("reset_overlay_position"));
  };

  return {
    control: (
      <>
        <button type="button" className={editing ? "st-btn primary" : "st-btn"} onClick={move}>
          {editing ? t("overlay.done") : t("settings.overlayMove")}
        </button>
        <button type="button" className="st-btn" aria-label={t("settings.overlayResetLabel")} onClick={reset}>
          {t("settings.overlayReset")}
        </button>
      </>
    ),
    below: (
      <p className={note === "reset" ? "st-note" : "st-note warn"} role="status">
        {note && NOTES[note]}
      </p>
    ),
  };
}

/** Curseur de taille (70 à 150 %) ; enregistré au relâchement, pas à chaque pas. */
export function OverlayScale({ id, value, onCommit }: { id: string; value: number; onCommit(scale: number): void }) {
  const saved = value || 100;
  const [draft, setDraft] = useState<number | null>(null);
  const shown = draft ?? saved;
  // La valeur enregistrée a changé (ou l'écriture a échoué) : elle fait foi.
  useEffect(() => setDraft(null), [saved]);
  const commit = () => {
    if (draft === null || draft === saved) return;
    setDraft(null);
    onCommit(draft);
  };
  const text = percent.format(shown / 100);
  return (
    <>
      <input
        id={id}
        className="st-range"
        type="range"
        min={70}
        max={150}
        step={5}
        value={shown}
        aria-valuetext={text}
        onChange={(e) => setDraft(Number(e.target.value))}
        onPointerUp={commit}
        onKeyUp={commit}
        onBlur={commit}
      />
      <span className="st-range-value" aria-hidden="true">
        {text}
      </span>
    </>
  );
}

/** Opacité du fond translucide ; écrite au relâchement. */
export function OverlayOpacity({ id, value, disabled, onCommit }: { id: string; value: number; disabled: boolean; onCommit(opacity: number): void }) {
  const saved = value || 72;
  const [draft, setDraft] = useState<number | null>(null);
  const shown = draft ?? saved;
  useEffect(() => setDraft(null), [saved]);
  const commit = () => {
    if (draft === null || draft === saved) return;
    setDraft(null);
    onCommit(draft);
  };
  const text = percent.format(shown / 100);
  return (
    <>
      <input id={id} className="st-range" type="range" min={30} max={95} step={5} value={shown} disabled={disabled} aria-valuetext={text} onChange={(e) => setDraft(Number(e.target.value))} onPointerUp={commit} onKeyUp={commit} onBlur={commit} />
      <span className="st-range-value" aria-hidden="true">
        {text}
      </span>
    </>
  );
}
