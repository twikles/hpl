import { useRef, useState } from "react";
import { initials } from "../../format";
import type { Catalog } from "../../generated/Catalog";
import { t, LANG } from "../../i18n";
import { championImage } from "../../profile-format";
import GameIcon from "../GameIcon";
import Modal from "../../ui/Modal";
import { fold } from "../tierlist/format";
import { PICKER_KEY } from "./keys";

interface Props {
  title: string;
  catalog: Catalog | null;
  /** Champion déjà dans l'autre case. */
  exclude: number | null;
  onPick(championId: number): void;
  onClose(): void;
  /** Pendant la sortie. */
  closing?: boolean;
}

/** Liste cherchable de tous les champions, dans une fenêtre. */
export default function ChampionPicker({ title, catalog, exclude, onPick, onClose, closing }: Props) {
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const needle = fold(query.trim());
  const loaded = Object.keys(catalog?.championNames ?? {}).length > 0;
  const list = Object.entries(catalog?.championNames ?? {})
    .map(([id, name]) => ({ id: Number(id), name: name ?? "" }))
    .filter((c) => c.id !== exclude && fold(c.name).includes(needle))
    .sort((a, b) => a.name.localeCompare(b.name, LANG));

  return (
    <Modal label={title} closing={closing} onClose={onClose} initialFocus={input} veilClassName="palette-veil" className="palette mu-picker">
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
          onKeyDown={(e) => {
            if (e.key.toLowerCase() !== PICKER_KEY.first || !needle || !list[0]) return;
            // Le focus revient à la case : sans cela, la même touche la rouvrirait.
            e.preventDefault();
            onPick(list[0].id);
          }}
        />
        {list.length === 0 ? (
          <p className="muted" role="status">
            {t(loaded ? "matchups.noChampion" : "matchups.noCatalog")}
          </p>
        ) : (
          <ul className="mu-picker-list">
            {list.map((c) => (
              <li key={c.id}>
                <button type="button" onClick={() => onPick(c.id)}>
                  <span aria-hidden="true">
                    <GameIcon lazy src={championImage(catalog, c.id, "")} fallback={initials(c.name)} />
                  </span>
                  <span>{c.name}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
    </Modal>
  );
}
