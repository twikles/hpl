import { useEffect, useRef } from "react";
import { t, type TKey } from "../../i18n";

export type CompareView = "matchups" | "champions" | "players";
const VIEWS: readonly [CompareView, TKey][] = [["matchups", "matchups.title"], ["champions", "compare.champions"], ["players", "compare.players"]];

// Matchups est un autre écran : le bouton cliqué est remplacé par son jumeau, qui reprend le focus.
let follow = false;

/** Les trois vues du Comparateur. */
export default function CompareTabs({ on, onView }: { on: CompareView; onView(view: CompareView): void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (follow) box.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus();
    follow = false;
  }, [on]);
  return (
    <div ref={box} className="head-tabs" role="group" aria-label={t("compare.what")}>
      {VIEWS.map(([id, label]) => (
        <button
          key={id}
          type="button"
          aria-pressed={on === id}
          onClick={() => {
            if (on === id) return;
            follow = true;
            onView(id);
          }}
        >
          {t(label)}
        </button>
      ))}
    </div>
  );
}
