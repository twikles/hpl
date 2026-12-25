import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import Modal from "../../ui/Modal";
import { animated, CLOSE_MS } from "../../ui/presence";

/** Ces fenêtres sont retirées par leur parent : la sortie se joue avant de le prévenir. */
export function useLeave() {
  const [closing, setClosing] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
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
      onClose={onDismiss}
      dismissOnVeil={false}
      className="fr-box"
      veilClassName="fr-veil"
    >
      <h2 id={titleId} ref={heading}>
        {title}
      </h2>
      {children}
    </Modal>
  );
}
