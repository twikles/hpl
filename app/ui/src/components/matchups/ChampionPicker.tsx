import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { initials } from "../../format";
import type { Catalog } from "../../generated/Catalog";
import { t, LANG } from "../../i18n";
import { championImage } from "../../profile-format";
import GameIcon from "../GameIcon";
import { fold } from "../tierlist/format";
import { PICKER_KEY } from "./keys";

interface Props {
  title: string;
  catalog: Catalog | null;
  /** Champion déjà dans l'autre case. */
  exclude: number | null;
  onPick(championId: number): void;
  onClose(): void;
}

/** Liste cherchable de tous les champions, dans une fenêtre. */
export default function ChampionPicker({ title, catalog, exclude, onPick, onClose }: Props) {
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  const needle = fold(query.trim());
  const loaded = Object.keys(catalog?.championNames ?? {}).length > 0;
  const list = Object.entries(catalog?.championNames ?? {})
    .map(([id, name]) => ({ id: Number(id), name: name ?? "" }))
    .filter((c) => c.id !== exclude && fold(c.name).includes(needle))
    .sort((a, b) => a.name.localeCompare(b.name, LANG));

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const key = e.key.toLowerCase();
    if (key === PICKER_KEY.close) {
      e.preventDefault();
      onClose();
    } else if (key === PICKER_KEY.trap) {
      // Le focus fait le tour de la fenêtre sans en sortir.
      e.preventDefault();
      const stops = [...e.currentTarget.querySelectorAll<HTMLElement>("input, button")];
      const from = stops.indexOf(document.activeElement as HTMLElement);
      stops[(from + (e.shiftKey ? -1 : 1) + stops.length) % stops.length]?.focus();
    }
  };

  return createPortal(
    <div className="palette-veil" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="palette mu-picker" role="dialog" aria-modal="true" aria-label={title} onKeyDown={onKeyDown}>
        <div className="mu-picker-head">
          <strong>{title}</strong>
          <button type="button" className="seg wide" onClick={onClose}>
            {t("matchups.close")}
          </button>
        </div>
        <input
          ref={input}
          type="search"
          className="mu-picker-search"
          aria-label={t("matchups.search")}
          placeholder={t("matchups.search")}
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => e.key.toLowerCase() === PICKER_KEY.first && needle && list[0] && onPick(list[0].id)}
        />
        {list.length === 0 ? (
          <p className="muted" role="status">
            {t(loaded ? "matchups.noChampion" : "matchups.noCatalog")}
          </p>
        ) : (
          <ul className="mu-picker-list">
            {list.map((c) => (
              <li key={c.id}>
                <button type="button" title={c.name} onClick={() => onPick(c.id)}>
                  <span aria-hidden="true">
                    <GameIcon lazy src={championImage(catalog, c.id, "")} fallback={initials(c.name)} />
                  </span>
                  <span>{c.name}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>,
    document.body,
  );
}
