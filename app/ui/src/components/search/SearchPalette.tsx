import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import type { Catalog } from "../../generated/Catalog";
import type { RiotId } from "../../generated/RiotId";
import { t, type TKey } from "../../i18n";
import { initials } from "../../format";
import { championImage } from "../../profile-format";
import { MOVE_STEP, PALETTE_KEY } from "./keys";
import { searchResults, type PlayerSource, type SearchResult } from "./rank";
import { readRecent } from "./recent";
import GameIcon from "../GameIcon";

export interface PaletteProps {
  catalog: Catalog | null;
  /** Amis suivis (P5-08), proposés avant les recherches récentes. */
  friends?: readonly RiotId[];
  onPlayer(id: RiotId): void;
  onChampion(championId: number): void;
  onClose(): void;
}

const SOURCE: Record<PlayerSource, TKey> = {
  typed: "palette.player",
  friend: "palette.friend",
  recent: "palette.recent",
};

const keyOf = (r: SearchResult) =>
  r.kind === "champion" ? `c${r.championId}` : `p${r.id.gameName}#${r.id.tagLine}`.toLowerCase();

/** Fenêtre de recherche : une liste au clavier, rien n'est demandé avant la validation. */
export default function SearchPalette({ catalog, friends, onPlayer, onChampion, onClose }: PaletteProps) {
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const [recent] = useState(readRecent);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const results = useMemo(() => searchResults({ query, catalog, recent, friends }), [query, catalog, recent, friends]);
  const selected = Math.min(at, results.length - 1);
  const optionId = (i: number) => `palette-option-${i}`;

  // Le focus revient où il était à la fermeture (l'écran peut avoir changé entre-temps).
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    input.current?.focus();
    return () => {
      if (before?.isConnected) before.focus();
    };
  }, []);

  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" });
  }, [selected]);

  const choose = (r: SearchResult | undefined) => {
    if (!r) return;
    onClose();
    if (r.kind === "player") onPlayer(r.id);
    else onChampion(r.championId);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const key = e.key.toLowerCase();
    const step = MOVE_STEP[key];
    if (step !== undefined) {
      e.preventDefault();
      if (results.length > 0) setAt((selected + step + results.length) % results.length);
    } else if (key === PALETTE_KEY.choose) {
      e.preventDefault();
      choose(results[selected]);
    } else if (key === PALETTE_KEY.close) {
      e.preventDefault();
      onClose();
    } else if (key === PALETTE_KEY.trap) {
      // Le champ est le seul élément du dialogue à prendre le focus.
      e.preventDefault();
    }
  };

  const status =
    results.length > 0
      ? t("palette.count", { n: results.length })
      : !query.trim()
        ? t("palette.hint")
        : catalog?.version
          ? t("palette.none")
          : t("palette.noCatalog");

  return createPortal(
    <div className="palette-veil" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        className="palette"
        role="dialog"
        aria-modal="true"
        aria-label={t("palette.title")}
        onKeyDown={onKeyDown}
        // Cliquer ailleurs dans la fenêtre ne doit pas retirer le focus du champ.
        onMouseDown={(e) => e.target !== input.current && e.preventDefault()}
      >
        <input
          ref={input}
          className="palette-input"
          type="text"
          role="combobox"
          aria-label={t("palette.label")}
          aria-expanded={results.length > 0}
          aria-controls="palette-list"
          aria-autocomplete="list"
          aria-activedescendant={results.length > 0 ? optionId(selected) : undefined}
          placeholder={t("palette.placeholder")}
          spellCheck={false}
          autoComplete="off"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setAt(0);
          }}
        />
        <ul ref={list} id="palette-list" className="palette-list" role="listbox" aria-label={t("palette.results")}>
          {results.map((r, i) => (
            <li
              key={keyOf(r)}
              id={optionId(i)}
              className="palette-option"
              role="option"
              aria-selected={i === selected}
              onMouseMove={() => setAt(i)}
              onClick={() => choose(r)}
            >
              <span className="palette-icon" aria-hidden="true">
                {r.kind === "champion" ? (
                  <GameIcon src={championImage(catalog, r.championId, "")} fallback={initials(r.name)} />
                ) : (
                  initials(r.id.gameName)
                )}
              </span>
              <span className="palette-name">{r.kind === "champion" ? r.name : `${r.id.gameName}#${r.id.tagLine}`}</span>
              <span className="muted">{t(r.kind === "champion" ? "palette.champion" : SOURCE[r.source])}</span>
            </li>
          ))}
        </ul>
        <p className={results.length > 0 ? "sr-only" : "palette-status muted"} role="status">
          {status}
        </p>
      </div>
    </div>,
    document.body,
  );
}
