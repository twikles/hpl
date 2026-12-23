import { useEffect, useRef, useState } from "react";
import { useBridge } from "../../bridge";
import type { LadderEntry } from "../../generated/LadderEntry";
import { t } from "../../i18n";
import Icon from "../Icon";
import { OPEN_KEY } from "./keys";
import SearchPalette, { type PaletteProps } from "./SearchPalette";

interface Props extends Omit<PaletteProps, "onClose" | "query" | "onQuery" | "ladder" | "onLadder"> {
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
  // Gardés ici : la fenêtre se referme, le texte et le classement restent.
  const [query, setQuery] = useState("");
  const [ladder, setLadder] = useState<LadderEntry[] | null>(null);
  const bridge = useBridge();
  const region = useRef<string>(undefined);
  const show = () => {
    onOpen();
    setOpen(true);
    // Le classement gardé est celui d'une région : changée, il est relu.
    bridge
      .getSettings()
      .then((s) => {
        if (region.current !== undefined && region.current !== s.region) setLadder(null);
        region.current = s.region;
      })
      .catch((err: unknown) => console.error("get_settings", err));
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
    { icon: "back" as const, label: t("palette.back"), enabled: canBack, run: onBack },
    { icon: "forward" as const, label: t("palette.forward"), enabled: canForward, run: onForward },
    { icon: "reload" as const, label: t("palette.reload"), enabled: true, run: onReload },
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
            <Icon name={b.icon} />
          </button>
        ))}
      </div>
      <button type="button" className="topbar-search" aria-haspopup="dialog" aria-keyshortcuts="Control+K" onClick={show}>
        <Icon name="search" size={15} />
        <span className="topbar-placeholder">{t("palette.open")}</span>
        <kbd aria-hidden="true">{t("palette.shortcut")}</kbd>
      </button>
      {open && (
        <SearchPalette {...palette} query={query} onQuery={setQuery} ladder={ladder} onLadder={setLadder} onClose={() => setOpen(false)} />
      )}
    </div>
  );
}
