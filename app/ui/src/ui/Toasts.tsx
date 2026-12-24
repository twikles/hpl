import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import Icon from "../components/Icon";
import { t } from "../i18n";
import { animated, CLOSE_MS, leaving, useMotionPaused } from "./presence";

export type Toast = { kind: "success" | "info" | "error"; text: string; action?: { label: string; run(): void } };

type Item = Toast & { id: number; closing: boolean };

const MAX = 3;
const SHOWN_MS = 5_000;
const WITH_ACTION_MS = 8_000;

const Push = createContext<(toast: Toast) => void>(() => {});

/** Sans fournisseur (test d'un écran seul, fenêtres en jeu) : ne fait rien. */
export const useToast = () => useContext(Push);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Item[]>([]);
  const next = useRef(0);
  const push = useCallback((toast: Toast) => {
    const item = { ...toast, id: ++next.current, closing: false };
    setItems((list) => [...list.filter((other) => other.text !== toast.text), item].slice(-MAX));
  }, []);
  const remove = useCallback((id: number) => setItems((list) => list.filter((item) => item.id !== id)), []);
  const close = useCallback(
    (id: number) => {
      if (!animated()) return remove(id);
      setItems((list) => list.map((item) => (item.id === id ? { ...item, closing: true } : item)));
    },
    [remove],
  );
  return (
    <Push.Provider value={push}>
      {children}
      {createPortal(
        <div className="ui-toasts" aria-live="polite">
          {items.map((item) => (
            <ToastItem key={item.id} item={item} close={close} remove={remove} />
          ))}
        </div>,
        document.body,
      )}
    </Push.Provider>
  );
}

function ToastItem({ item, close, remove }: { item: Item; close(id: number): void; remove(id: number): void }) {
  const { id, kind, text, action, closing } = item;
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const paused = useMotionPaused();
  // Une erreur reste jusqu'à sa fermeture ; le reste décompte, sauf pendant qu'on le lit.
  const left = useRef(kind === "error" ? null : action ? WITH_ACTION_MS : SHOWN_MS);
  const held = hovered || focused || paused || closing;
  useEffect(() => {
    if (left.current === null || held) return;
    const start = Date.now();
    const timer = setTimeout(() => close(id), left.current);
    return () => {
      clearTimeout(timer);
      if (left.current !== null) left.current -= Date.now() - start;
    };
  }, [held, close, id]);
  useEffect(() => {
    if (!closing) return;
    const timer = setTimeout(() => remove(id), CLOSE_MS);
    return () => clearTimeout(timer);
  }, [closing, remove, id]);
  return (
    <div
      className={closing ? "ui-toast ui-closing" : "ui-toast"}
      data-kind={kind}
      role={kind === "error" ? "alert" : "status"}
      {...leaving(closing)}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setFocused(false)}
    >
      <span className="ui-toast-mark" aria-hidden="true" />
      <span className="ui-toast-text">{text}</span>
      {action && (
        <button
          type="button"
          className="st-btn"
          onClick={() => {
            action.run();
            close(id);
          }}
        >
          {action.label}
        </button>
      )}
      <button type="button" className="ui-toast-close" aria-label={t("toast.close")} onClick={() => close(id)}>
        <Icon name="close" size={14} />
      </button>
    </div>
  );
}
