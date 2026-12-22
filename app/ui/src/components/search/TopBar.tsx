import { useEffect, useState } from "react";
import { t } from "../../i18n";
import { BAR_ICON, OPEN_KEY } from "./keys";
import SearchPalette, { type PaletteProps } from "./SearchPalette";

interface Props extends Omit<PaletteProps, "onClose"> {
  canBack: boolean;
  canForward: boolean;
  onBack(): void;
  onForward(): void;
  onReload(): void;
  /** La recherche s'ouvre : le catalogue des champions devient nécessaire. */
  onOpen(): void;
}

/** Barre du haut : précédent, suivant, recharger et la recherche (Ctrl+K). */
export default function TopBar({ canBack, canForward, onBack, onForward, onReload, onOpen, ...palette }: Props) {
  const [open, setOpen] = useState(false);
  const show = () => {
    onOpen();
    setOpen(true);
  };

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.key.toLowerCase() !== OPEN_KEY) return;
      e.preventDefault();
      show();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // `aria-disabled` plutôt que `disabled` : le bouton garde le focus en bout d'historique.
  const arrows = [
    { icon: BAR_ICON.back, label: t("palette.back"), enabled: canBack, run: onBack },
    { icon: BAR_ICON.forward, label: t("palette.forward"), enabled: canForward, run: onForward },
    { icon: BAR_ICON.reload, label: t("palette.reload"), enabled: true, run: onReload },
  ];

  return (
    <div className="topbar">
      <div className="topbar-nav">
        {arrows.map((b) => (
          <button
            key={b.label}
            type="button"
            className="topbar-btn"
            aria-label={b.label}
            title={b.label}
            aria-disabled={!b.enabled}
            onClick={() => b.enabled && b.run()}
          >
            <span aria-hidden="true">{b.icon}</span>
          </button>
        ))}
      </div>
      <button type="button" className="topbar-search" aria-haspopup="dialog" aria-keyshortcuts="Control+K" onClick={show}>
        <span aria-hidden="true">{BAR_ICON.search}</span>
        <span className="topbar-placeholder">{t("palette.open")}</span>
        <kbd aria-hidden="true">{t("palette.shortcut")}</kbd>
      </button>
      {open && <SearchPalette {...palette} onClose={() => setOpen(false)} />}
    </div>
  );
}
