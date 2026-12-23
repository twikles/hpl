import { useEffect, useRef, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { t } from "../../i18n";
import GameIcon from "../GameIcon";
import Icon from "../Icon";
import { rarityLabel, rp, type Item } from "./format";

/** Grande illustration d'un skin, avec précédent et suivant dans la liste affichée. */
export default function SkinViewer({ list, at, onAt, onClose }: { list: readonly Item[]; at: number; onAt(at: number): void; onClose(): void }) {
  const item = list[at]!;
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => close.current?.focus(), []);
  const go = (step: number) => {
    const next = at + step;
    if (next >= 0 && next < list.length) onAt(next);
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const key = e.key.toLowerCase();
    if (key === "escape") onClose();
    else if (key === "arrowleft") go(-1);
    else if (key === "arrowright") go(1);
    else if (key === "tab") {
      // Le focus fait le tour du dialogue sans en sortir.
      const stops = [...e.currentTarget.querySelectorAll<HTMLElement>("button")];
      const from = stops.indexOf(document.activeElement as HTMLElement);
      stops[(from + (e.shiftKey ? -1 : 1) + stops.length) % stops.length]?.focus();
    } else return;
    e.preventDefault();
  };
  const initials = <span className="col-noimg" aria-hidden="true">{item.name.slice(0, 1)}</span>;
  const facts = [
    item.champion,
    item.rarity && rarityLabel(item.rarity),
    t(item.owned ? "collection.owned" : "collection.missing"),
    item.price !== null && rp(item.price),
  ].filter(Boolean);
  // `aria-disabled` plutôt que `disabled` : le bouton garde le focus en bout de liste.
  const arrow = (step: number, label: string, icon: "back" | "forward") => {
    const off = at + step < 0 || at + step >= list.length;
    return (
      <button type="button" className={`sv-arrow ${icon}`} aria-label={label} title={label} aria-disabled={off} onClick={() => go(step)}>
        <Icon name={icon} size={20} />
      </button>
    );
  };
  return createPortal(
    <div className="sv-veil" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sv" role="dialog" aria-modal="true" aria-label={item.name} onKeyDown={onKey}>
        <div className="sv-art" key={item.id}>
          <GameIcon src={item.splash} fallback={<GameIcon src={item.image} fallback={<GameIcon src={item.portrait} fallback={initials} />} />} />
        </div>
        {arrow(-1, t("collection.viewer.prev"), "back")}
        {arrow(1, t("collection.viewer.next"), "forward")}
        <div className="sv-caption">
          <div aria-live="polite">
            <strong>{item.name}</strong>
            <span className="muted">{facts.join(" · ")}</span>
          </div>
          <span className="mono muted">{t("collection.viewer.at", { i: at + 1, n: list.length })}</span>
          <button ref={close} type="button" className="chip" onClick={onClose}>
            {t("collection.viewer.close")}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
