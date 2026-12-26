import { useEffect, useState, type ReactNode } from "react";
import { useBridge } from "../../bridge";
import { count, pct, ROLE_LABEL, toned } from "../../format";
import type { Bracket } from "../../generated/Bracket";
import type { Catalog } from "../../generated/Catalog";
import type { ChampionSummary } from "../../generated/ChampionSummary";
import type { Draft } from "../../generated/Draft";
import type { Role } from "../../generated/Role";
import type { Tier } from "../../generated/Tier";
import type { TierEntry } from "../../generated/TierEntry";
import { t, LOCALE } from "../../i18n";
import { championName } from "../../profile-format";
import BanAdvice from "./BanAdvice";
import RoleIcon from "../tierlist/RoleIcon";
import PickCard from "./PickCard";
import Icon from "../Icon";
import SlowNote, { useSlow } from "./SlowNote";

const fold = (s: string) => s.normalize("NFD").replace(/[^\p{L}\p{N}]/gu, "").toLocaleLowerCase(LOCALE);

/** Champions bannis ou déjà pris : ils ne sont pas à choisir. Un survol n'en est pas une prise. */
export function unavailable(draft: Draft): Set<number> {
  const taken = [...draft.allies, ...draft.enemies].filter((p) => !p.hovering && p.championId !== 0).map((p) => p.championId);
  return new Set([...(draft.bans ?? []), ...(draft.allyBans ?? []), ...(draft.enemyBans ?? []), ...taken]);
}

/** Crans du curseur : niveau de maîtrise minimal ; 0 = toutes. */
const STEPS = [0, 1, 3, 5, 7, 10];

/** Niveau par champion, lu dans le client ; `null` tant qu'il n'est pas lisible. */
function useMastery(): Map<number, number> | null {
  const bridge = useBridge();
  const [levels, setLevels] = useState<Map<number, number> | null>(null);
  useEffect(() => {
    let alive = true;
    bridge
      .getChampionMastery()
      .then((list) => alive && list.length > 0 && setLevels(new Map(list.map((m) => [m.championId, m.level]))))
      .catch((err: unknown) => console.error("get_champion_mastery", err));
    return () => {
      alive = false;
    };
  }, [bridge]);
  return levels;
}

interface Props {
  draft: Draft;
  catalog: Catalog | null;
  /** Tier list déjà chargée pour les cartes (sans hors-méta). */
  entries: TierEntry[];
  loading: boolean;
  /** La liste n'a pas pu être lue. */
  error: unknown;
  onRetry(): void;
  lane: Role | null;
  tier: Bracket | null;
  max: Tier | null;
  /** Champion survolé dans le client. */
  hovered: number | null;
  /** Les contres, en tête de la liste. */
  counters: ReactNode;
  /** Le profil comparé des deux équipes. */
  teams: ReactNode;
  /** Liste de bans des réglages. */
  banList: number[];
  /** Mes champions des dernières parties lues par le profil, et leur nombre. */
  own?: { champions: ChampionSummary[]; games: number };
  /** Affiche le build : rien n'est survolé ni verrouillé dans le client. */
  onOpen(championId: number, role?: Role): void;
}

/** Champions par groupe de conseils. */
const ROW = 4;

/** En haut les deux équipes, en bas la question du moment : qui bannir, puis qui jouer. */
export default function Choice({ draft, catalog, entries, loading, error, onRetry, lane, tier, max, hovered, counters, teams, banList, own, onOpen }: Props) {
  const bridge = useBridge();
  const [offMeta, setOffMeta] = useState(false);
  const [query, setQuery] = useState("");
  const levels = useMastery();
  const [step, setStep] = useState(0);
  const min = STEPS[step] ?? 0;
  const level = min === 0 ? t("choice.masteryAll") : t("choice.masteryMin", { n: min });
  const [wide, setWide] = useState<TierEntry[] | null>(null);

  useEffect(() => {
    if (!offMeta) return;
    let alive = true;
    setWide(null);
    bridge
      .getTierlist(null, tier, max, null, true)
      .then((d) => alive && setWide(d.entries))
      .catch((err: unknown) => {
        console.error("get_tierlist", err);
        if (alive) setWide([]);
      });
    return () => {
      alive = false;
    };
  }, [bridge, offMeta, tier, max]);

  const out = unavailable(draft);
  const needle = fold(query);
  const name = (id: number) => championName(catalog, id, "");
  /** De ma voie, ni bannis ni pris, du plus fort au moins fort. */
  const free = (from: readonly TierEntry[]) => {
    const seen = new Set<number>();
    return (
      from
        .filter((e) => (lane === null || e.role === lane) && !out.has(e.championId))
        .sort((a, b) => b.score - a.score)
        // Sans voie connue, un champion peut venir de plusieurs voies : une carte.
        .filter((e) => !seen.has(e.championId) && seen.add(e.championId))
    );
  };
  // Les conseils ne suivent pas les filtres, visibles seulement dans la liste complète.
  const best = free(entries.filter((e) => !e.offMeta)).slice(0, ROW);
  const list = free(offMeta ? (wide ?? []) : entries.filter((e) => !e.offMeta))
    .filter((e) => min === 0 || (levels?.get(e.championId) ?? 0) >= min)
    .filter((e) => !needle || fold(name(e.championId)).includes(needle));
  // Pendant les bans, la question est « qui bannir » ; mon choix reste à un clic.
  const banning = draft.banning === true;
  const [view, setView] = useState<"bans" | "picks">("bans");
  const [all, setAll] = useState(false);
  useEffect(() => {
    setView("bans");
    setAll(false);
    setQuery("");
  }, [banning]);
  const bans = banning && view === "bans";
  // Chercher, c'est chercher dans tout le jeu.
  const pool = !bans && (all || needle !== "");
  const waiting = pool && offMeta ? wide === null : loading;
  const slow = useSlow(waiting);
  const failed = !(pool && offMeta) && error !== null;

  const inLane = (id: number) => entries.some((e) => e.championId === id && (lane === null || e.role === lane));
  const played = (own?.champions ?? []).filter((c) => !out.has(c.championId) && inLane(c.championId)).slice(0, ROW);
  const recordOf = (id: number) => {
    const c = own?.champions.find((x) => x.championId === id);
    return own && c ? { of: own.games, w: c.wins, l: c.games - c.wins } : null;
  };
  const swap = (to: "bans" | "picks") => {
    setView(to);
    setAll(false);
    setQuery("");
  };
  const card = (e: TierEntry) => {
    const record = recordOf(e.championId);
    const detail = [t("pick.grade", { grade: e.grade }), t("champpage.games", { n: count(e.games) }), record && t("uxmeta.mineFull", record)].filter(Boolean).join(" · ");
    return (
      <li key={e.championId}>
        <PickCard championId={e.championId} name={name(e.championId)} catalog={catalog} value={pct(e.winRate)} thin={!toned(e.games)} detail={detail} onClick={() => onOpen(e.championId, lane ?? e.role)} />
      </li>
    );
  };
  const listed = failed ? (
    <SlowNote alert text={t(error === "unreachable" ? "counters.unreachable" : "counters.failed")} onRetry={onRetry} />
  ) : waiting ? (
    <div className="sx-skel-list" role="status" aria-label={t("common.loading")}>
      <span className="skel block" />
      <span className="skel block" />
      <span className="skel block" />
    </div>
  ) : (pool ? list : best).length === 0 ? (
    <p className="sx-none" role="status">
      {t(pool ? "choice.none" : "pick.none")}
    </p>
  ) : null;

  return (
    <>
      {teams}
      <section className="pk" aria-label={t(bans ? "bans.title" : "choice.title")}>
        <header className="pk-head">
          <div>
            <h2>
              {t(bans ? "pick.askBan" : "pick.ask")}
              {lane && (
                <span>
                  <RoleIcon role={lane} /> {ROLE_LABEL[lane]}
                </span>
              )}
            </h2>
            {pool && <p>{t("pick.allWhy")}</p>}
          </div>
          {banning && (
            <div className="pills" role="group" aria-label={t("choice.view")}>
              <button type="button" aria-pressed={bans} onClick={() => swap("bans")}>
                {t("pick.toBan")}
              </button>
              <button type="button" aria-pressed={!bans} onClick={() => swap("picks")}>
                {t("pick.toPick")}
              </button>
            </div>
          )}
          {!bans && hovered !== null && (
            <button type="button" className="kb" onClick={() => onOpen(hovered, lane ?? undefined)}>
              {t("choice.hovered", { name: name(hovered) })}
            </button>
          )}
          {!bans && (
            <button
              type="button"
              className="kb"
              onClick={() => {
                setAll(!pool);
                setQuery("");
              }}
            >
              {t(pool ? "pick.back" : "pick.all")}
            </button>
          )}
          <label className="sx-search">
            <span className="sr-only">{t("tierlist.searchPlaceholder")}</span>
            <input type="search" value={query} placeholder={t("scene.search")} onChange={(e) => setQuery(e.target.value)} />
            <Icon name="search" size={15} />
          </label>
        </header>
        {pool && (
          <div className="pk-tools">
            <label className="sx-mastery">
              <span>{t("choice.mastery")}</span>
              <input
                type="range"
                min={0}
                max={STEPS.length - 1}
                value={step}
                disabled={levels === null}
                aria-label={t("choice.mastery")}
                aria-valuetext={level}
                onChange={(e) => setStep(Number(e.target.value))}
              />
              <output>{level}</output>
            </label>
            <label className="tl-switch">
              <input type="checkbox" role="switch" checked={offMeta} onChange={(e) => setOffMeta(e.target.checked)} />
              {t("tierlist.offMeta")}
            </label>
          </div>
        )}
        <div className={bans ? "pk-body bans" : pool ? "pk-body all" : "pk-body"}>
          {slow && !bans && <SlowNote text={t("common.slow")} onRetry={onRetry} />}
          {bans ? (
            <BanAdvice draft={draft} catalog={catalog} lane={lane} tier={tier} max={max} banList={banList} query={query} onOpen={onOpen} />
          ) : pool ? (
            (listed ?? (
              <ul className="pk-all" aria-label={t("choice.list")}>
                {list.map(card)}
              </ul>
            ))
          ) : (
            <>
              {counters}
              {played.length > 0 && own && (
                <section className="pk-group">
                  <header className="pk-title">
                    <h3>{t("pick.mine")}</h3>
                    <small>{t("pick.mineWhy", { n: own.games })}</small>
                  </header>
                  <ul className="pk-row" aria-label={t("pick.mine")}>
                    {played.map((c) => {
                      const record = recordOf(c.championId)!;
                      return (
                        <li key={c.championId}>
                          <PickCard championId={c.championId} name={name(c.championId)} catalog={catalog} value={t("pick.record", record)} detail={t("uxmeta.mineFull", record)} onClick={() => onOpen(c.championId, lane ?? undefined)} />
                        </li>
                      );
                    })}
                  </ul>
                </section>
              )}
              <section className="pk-group">
                <header className="pk-title">
                  <h3>{t("pick.best")}</h3>
                  <small>{t(lane ? "pick.bestWhy" : "pick.bestAny")}</small>
                </header>
                {listed ?? (
                  <ul className="pk-row" aria-label={t("choice.list")}>
                    {best.map(card)}
                  </ul>
                )}
              </section>
            </>
          )}
        </div>
      </section>
    </>
  );
}
