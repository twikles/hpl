import type { Bridge } from "./bridge";

/**
 * Suit la visibilité réelle de la fenêtre. La coque la cache sans que
 * `document.visibilityState` change : on le lui demande, et elle prévient.
 * `shown()` reste faux tant qu'elle n'a pas répondu.
 */
export function watchWindow(bridge: Bridge, onChange: () => void = () => {}): { shown(): boolean; stop(): void } {
  let alive = true;
  let heard = false;
  let visible = false;
  const set = (v: boolean) => {
    visible = v;
    onChange();
  };
  document.addEventListener("visibilitychange", onChange);
  const unlisten = bridge.onWindowVisible((v) => {
    heard = true;
    set(v);
  });
  bridge
    .isWindowVisible()
    .then((v) => {
      if (alive && !heard) set(v);
    })
    .catch((err: unknown) => console.error("is_window_visible", err));
  return {
    shown: () => visible && document.visibilityState === "visible",
    stop() {
      alive = false;
      unlisten();
      document.removeEventListener("visibilitychange", onChange);
    },
  };
}
