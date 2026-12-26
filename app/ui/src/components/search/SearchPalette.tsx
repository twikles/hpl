import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useBridge } from "../../bridge";
import type { Catalog } from "../../generated/Catalog";
import type { LadderEntry } from "../../generated/LadderEntry";
import type { RiotId } from "../../generated/RiotId";
import { t, type TKey } from "../../i18n";
import { count, initials } from "../../format";
import { championImage, profileIconUrl, tierFr } from "../../profile-format";
import { MOVE_STEP, PALETTE_KEY } from "./keys";
import { CATEGORIES, categoryOf, searchResults, type Category, type PlayerSource, type SearchResult } from "./rank";
import { canUndoClear, clearRecent, readRecent, RECENT_EVENT, undoClear } from "./recent";
import Modal from "../../ui/Modal";
import { useToast } from "../../ui/Toasts";
import { tip } from "../../ui/Tips";
import GameIcon from "../GameIcon";
import Icon from "../Icon";
import Pic from "../Pic";

export interface PaletteProps {
  catalog: Catalog | null;
  /** Amis suivis (P5-08), proposés avant les recherches récentes. */
  friends?: readonly RiotId[];
  onPlayer(id: RiotId): void;
  onChampion(championId: number): void;
  onMatchups(championId: number, opponentId?: number): void;
  onClose(): void;
  /** Sortie en cours (usePresence). */
  closing?: boolean;
  /** Texte saisi, gardé d'une ouverture à l'autre. */
  query: string;
  onQuery(q: string): void;
  /** Classement déjà lu pendant cette session, sinon `null`. */
  ladder: LadderEntry[] | null;
  onLadder(entries: LadderEntry[]): void;
}

const SOURCE: Record<PlayerSource, TKey> = {
  typed: "palette.player",
  friend: "palette.friend",
  recent: "palette.recent",
  ladder: "palette.player",
};
const CHIP: Record<Category, TKey> = {
  all: "palette.cat.all",
  players: "palette.cat.players",
  champions: "palette.cat.champions",
  ranked: "palette.cat.ranked",
};
const SECTION: Record<Exclude<Category, "all">, TKey> = {
  players: "palette.cat.players",
  champions: "palette.cat.champions",
  ranked: "palette.section.ranked",
};

const keyOf = (r: SearchResult) =>
  r.kind === "champion"
    ? `c${r.championId}`
    : r.kind === "duel"
      ? `d${r.mine.championId}-${r.theirs.championId}`
      : `p${r.id.gameName}#${r.id.tagLine}`.toLowerCase();

/** Fenêtre de recherche : une liste au clavier ; aucun appel Riot avant la validation. */
export default function SearchPalette({ catalog, friends, onPlayer, onChampion, onMatchups, onClose, closing, query, onQuery, ladder, onLadder }: PaletteProps) {
  const bridge = useBridge();
  const toast = useToast();
  const [at, setAt] = useState(0);
  const [category, setCategory] = useState<Category>("all");
  const [recent, setRecent] = useState(readRecent);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const all = useMemo(
    () => searchResults({ query, catalog, recent, friends, ladder: ladder ?? [] }),
    [query, catalog, recent, friends, ladder],
  );
  const typed = query.trim() !== "";
  const results = category === "all" ? all : all.filter((r) => categoryOf(r) === category);
  const selected = Math.min(at, results.length - 1);
  const optionId = (i: number) => `palette-option-${i}`;

  // Le classement est celui que le serveur tient déjà : lu une fois, à la première saisie.
  const wanted = typed && ladder === null;
  useEffect(() => {
    if (!wanted) return;
    let alive = true;
    bridge
      .getLeaderboard("solo", null, null)
      .then((r) => alive && onLadder([...r.podium, ...r.entries]))
      // Sans classement, la recherche garde ses autres résultats.
      .catch((err: unknown) => console.error("get_leaderboard", err));
    return () => {
      alive = false;
    };
  }, [bridge, wanted, onLadder]);

  // Le texte gardé d'une ouverture à l'autre est sélectionné : taper le remplace.
  useEffect(() => input.current?.select(), []);

  useEffect(() => {
    const restored = () => {
      setRecent(readRecent());
      setAt(0);
      input.current?.focus();
    };
    window.addEventListener(RECENT_EVENT, restored);
    return () => window.removeEventListener(RECENT_EVENT, restored);
  }, []);

  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" });
  }, [selected]);

  const choose = (r: SearchResult | undefined, matchups = false) => {
    if (!r) return;
    // Un résultat choisi termine la recherche ; fermée sans choisir, elle garde son texte.
    onQuery("");
    onClose();
    if (r.kind === "player") onPlayer(r.id);
    else if (r.kind === "duel") onMatchups(r.mine.championId, r.theirs.championId);
    else if (matchups) onMatchups(r.championId);
    else onChampion(r.championId);
  };
  const write = (q: string) => {
    onQuery(q);
    setAt(0);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const key = e.key.toLowerCase();
    const inField = e.target === input.current;
    const step = MOVE_STEP[key];
    if (step !== undefined) {
      e.preventDefault();
      if (results.length > 0) setAt((selected + step + results.length) % results.length);
    } else if (key === PALETTE_KEY.choose && inField) {
      e.preventDefault();
      choose(results[selected], e.shiftKey);
    } else if (key === PALETTE_KEY.undo && (e.ctrlKey || e.metaKey) && !query && canUndoClear()) {
      e.preventDefault();
      undoClear();
    } else if (key === PALETTE_KEY.close) {
      e.preventDefault();
      onClose();
    } else if (key === PALETTE_KEY.trap) {
      // Le focus fait le tour du dialogue sans en sortir.
      e.preventDefault();
      const stops = [...input.current!.closest<HTMLElement>('[role="dialog"]')!.querySelectorAll<HTMLElement>("input, button")];
      const from = stops.indexOf(document.activeElement as HTMLElement);
      stops[(from + (e.shiftKey ? -1 : 1) + stops.length) % stops.length]?.focus();
    }
  };

  const status =
    results.length > 0
      ? t("palette.count", { n: results.length })
      : !typed
        ? t("palette.hint")
        : catalog?.version
          ? t("palette.none")
          : t("palette.noCatalog");

  const duelRow = (r: Extract<SearchResult, { kind: "duel" }>, i: number) => (
    <div key={keyOf(r)} id={optionId(i)} className="palette-option" role="option" aria-selected={i === selected} onMouseMove={() => setAt(i)} onClick={() => choose(r)}>
      {[r.mine, r.theirs].map((c) => (
        <span key={c.championId} className="palette-icon" aria-hidden="true">
          <GameIcon src={championImage(catalog, c.championId, "")} fallback={initials(c.name)} />
        </span>
      ))}
      <span className="palette-name">{t("palette.duel", { a: r.mine.name, b: r.theirs.name })}</span>
      <span className="muted">{t("palette.matchups")}</span>
    </div>
  );

  const option = (r: SearchResult, i: number) => {
    if (r.kind === "duel") return duelRow(r, i);
    const entry = r.kind === "player" ? r.entry : undefined;
    const icon = entry && entry.profileIconId !== null ? profileIconUrl(catalog, entry.profileIconId) : undefined;
    return (
      <div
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
            <Pic src={icon} fallback={initials(r.id.gameName)} />
          )}
        </span>
        <span className="palette-name">{r.kind === "champion" ? r.name : `${r.id.gameName}#${r.id.tagLine}`}</span>
        {entry ? (
          <span className="palette-rank">
            {tierFr(entry.tier)} · {count(entry.lp)} LP
          </span>
        ) : r.kind === "champion" ? (
          <>
            <span className="palette-build">{t("palette.build")}</span>
            {/* Une option ne contient pas de bouton : au clavier, Maj+Entrée. */}
            <span
              className="palette-build palette-matchups"
              {...tip(t("palette.matchupsHint"))}
              onClick={(e) => {
                e.stopPropagation();
                choose(r, true);
              }}
            >
              {t("palette.matchups")}
            </span>
          </>
        ) : (
          <span className="muted">{t(SOURCE[r.source])}</span>
        )}
      </div>
    );
  };

  return (
    <Modal label={t("palette.title")} closing={closing} onClose={onClose} initialFocus={input} className="palette" veilClassName="palette-veil" onKeyDown={onKeyDown}>
      {/* Cliquer ailleurs dans la fenêtre ne doit pas retirer le focus du champ. */}
      <div className="palette-body" onMouseDown={(e) => e.target !== input.current && e.preventDefault()}>
        <div className="palette-field">
          <Icon name="search" size={15} />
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
            onChange={(e) => write(e.target.value)}
          />
          {query && (
            <button
              type="button"
              className="palette-clear"
              aria-label={t("palette.clear")}
              onClick={() => {
                write("");
                input.current?.focus();
              }}
            >
              <Icon name="close" size={14} />
            </button>
          )}
        </div>
        <div className="palette-chips" role="group" aria-label={t("palette.categories")}>
          {CATEGORIES.map((c) => (
            <button
              key={c}
              type="button"
              aria-pressed={category === c}
              onClick={() => {
                setCategory(c);
                setAt(0);
              }}
            >
              {t(CHIP[c])}
              {typed && c !== "all" && (
                <>
                  {" "}
                  <span className="mono">{all.filter((r) => categoryOf(r) === c).length}</span>
                </>
              )}
            </button>
          ))}
        </div>
        {!typed && recent.length > 0 && (
          <button
            type="button"
            className="palette-forget"
            onClick={() => {
              clearRecent();
              setRecent([]);
              toast({
                kind: "info",
                text: t("ux.recent.cleared"),
                action: {
                  label: t("ux.undo"),
                  run: undoClear,
                },
              });
              setAt(0);
              input.current?.focus();
            }}
          >
            {t("palette.forget")}
          </button>
        )}
        <div ref={list} id="palette-list" className="palette-list" role="listbox" aria-label={t("palette.results")}>
          {[...new Set([...results.map(categoryOf), "players", "champions", "ranked"] as const)].map((section) => {
            const rows = results.map((r, i) => [r, i] as const).filter(([r]) => categoryOf(r) === section);
            if (rows.length === 0) return null;
            return (
              <div key={section} role="group" aria-label={t(SECTION[section])}>
                <div className="palette-section" aria-hidden="true">
                  {t(SECTION[section])}
                </div>
                {rows.map(([r, i]) => option(r, i))}
              </div>
            );
          })}
        </div>
        <p className={results.length > 0 ? "sr-only" : "palette-status muted"} role="status">
          {status}
        </p>
      </div>
    </Modal>
  );
}
