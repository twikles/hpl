import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import Modal from "../../ui/Modal";
import { DIALOG_KEYS } from "../../ui/keys";
import { animated, CLOSE_MS } from "../../ui/presence";

/** Ces fenêtres sont retirées par leur parent : la sortie se joue avant de le prévenir. */
export function useLeave() {
  const [closing, setClosing] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(timer.current), []);
  const leave = (done: () => void) => {
    if (!animated()) return done();
    setClosing(true);
    timer.current = setTimeout(done, CLOSE_MS);
  };
  return { closing, leave };
}

/**
 * Carte posée par-dessus l'écran (l'en-tête reste libre : la fenêtre se ferme
 * et se déplace). Un clic à côté ne la ferme pas : le guide ne se perd pas par mégarde.
 */
export default function Dialog({ title, closing = false, onDismiss, children }: { title: string; closing?: boolean; onDismiss(): void; children: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const titleId = useId();

  // Le focus sur la fenêtre elle-même, pas sur son premier contrôle.
  useEffect(() => heading.current?.closest<HTMLElement>('[role="dialog"]')?.focus(), []);

  return (
    <Modal
      label={title}
      labelledBy={titleId}
      closing={closing}
      onClose={() => {}}
      className="fr-box"
      veilClassName="fr-veil"
      onKeyDown={(e) => {
        if (DIALOG_KEYS[e.key] !== "close" || e.defaultPrevented) return;
        e.preventDefault();
        onDismiss();
      }}
    >
      <h2 id={titleId} ref={heading}>
        {title}
      </h2>
      {children}
    </Modal>
  );
}
