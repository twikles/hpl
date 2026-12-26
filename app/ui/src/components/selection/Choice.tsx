import { useEffect, useState, type ReactNode } from "react";
import { useBridge } from "../../bridge";
import { count, pct, toned } from "../../format";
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
import ChampionCard from "./ChampionCard";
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

/** « Ton choix » : les champions de mon rôle, plusieurs, triés par tier. */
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
  const seen = new Set<number>();
  const list = (offMeta ? (wide ?? []) : entries)
    .filter((e) => (lane === null || e.role === lane) && !out.has(e.championId) && (offMeta || !e.offMeta))
    .filter((e) => min === 0 || (levels?.get(e.championId) ?? 0) >= min)
    .filter((e) => !needle || fold(name(e.championId)).includes(needle))
    .sort((a, b) => b.score - a.score)
    // Sans voie connue, un champion peut venir de plusieurs voies : une ligne.
    .filter((e) => !seen.has(e.championId) && seen.add(e.championId));
  const waiting = offMeta ? wide === null : loading;
  // Pendant les bans, la question est « qui bannir » ; mon choix reste à un clic.
  const banning = draft.banning === true;
  const [view, setView] = useState<"bans" | "picks" | "teams">("bans");
  useEffect(() => {
    setView("bans");
    setQuery("");
  }, [banning]);
  const bans = banning && view === "bans";
  const radar = view === "teams";
  const picks = !bans && !radar;
  const slow = useSlow(waiting);
  const failed = !offMeta && error !== null;

  return (
    <section className="sx-choice" aria-label={t(bans ? "bans.title" : "choice.title")}>
      <header className="sx-tools">
        <h2>{t(bans ? "bans.title" : radar ? "scene.tab.teams" : "choice.title")}</h2>
        <div className="sx-views" role="group" aria-label={t("choice.view")}>
          {banning && (
            <button type="button" className="seg" aria-pressed={bans} onClick={() => setView("bans")}>
              {t("bans.title")}
            </button>
          )}
          {(banning || radar) && (
            <button type="button" className="seg" aria-pressed={picks} onClick={() => setView("picks")}>
              {t("choice.title")}
            </button>
          )}
          <button type="button" className="seg" aria-pressed={radar} onClick={() => setView("teams")}>
            {t("scene.tab.teams")}
          </button>
        </div>
        {bans && (
          <label className="sx-search">
            <span className="sr-only">{t("tierlist.searchPlaceholder")}</span>
            <input type="search" value={query} placeholder={t("tierlist.searchPlaceholder")} onChange={(e) => setQuery(e.target.value)} />
            <Icon name="search" size={15} />
          </label>
        )}
        {picks && (
          <>
            {hovered !== null && (
              <button type="button" className="seg" onClick={() => onOpen(hovered, lane ?? undefined)}>
                {t("choice.hovered", { name: name(hovered) })}
              </button>
            )}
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
            <label className="sx-search">
              <span className="sr-only">{t("tierlist.searchPlaceholder")}</span>
              <input type="search" value={query} placeholder={t("tierlist.searchPlaceholder")} onChange={(e) => setQuery(e.target.value)} />
              <Icon name="search" size={15} />
            </label>
          </>
        )}
      </header>
      <div className="sx-scroll">
        {radar ? (
          teams
        ) : bans ? (
          <BanAdvice draft={draft} catalog={catalog} lane={lane} tier={tier} max={max} banList={banList} query={query} onOpen={onOpen} />
        ) : (
          <>
            {counters}
            <h3 className="sx-pool-title">{t("choice.all")}</h3>
            {slow && <SlowNote text={t("common.slow")} onRetry={onRetry} />}
            {failed ? (
              <SlowNote alert text={t(error === "unreachable" ? "counters.unreachable" : "counters.failed")} onRetry={onRetry} />
            ) : waiting ? (
              <div className="sx-skel-list" role="status" aria-label={t("common.loading")}>
                <span className="skel block" />
                <span className="skel block" />
                <span className="skel block" />
              </div>
            ) : list.length === 0 ? (
              <p className="sx-none" role="status">
                {t("choice.none")}
              </p>
            ) : (
              <ul className="sx-cards" aria-label={t("choice.list")}>
                {list.map((e) => {
                  const mine = own?.champions.find((c) => c.championId === e.championId);
                  const record = own && mine && { of: own.games, w: mine.wins, l: mine.games - mine.wins };
                  const games = t("champpage.games", { n: count(e.games) });
                  return (
                    <li key={e.championId}>
                    <ChampionCard
                      championId={e.championId}
                      name={name(e.championId)}
                      catalog={catalog}
                      head={
                        <>
                          <span className={`sx-grade g-${e.grade.toLowerCase().replace("+", "plus")}`}>{e.grade}</span>
                          <span className={toned(e.games) ? "sx-pick-rate" : "sx-pick-rate thin"}>{pct(e.winRate)}</span>
                        </>
                      }
                      detail={record ? `${games} · ${t("uxmeta.mineFull", record)}` : games}
                      note={record ? t("uxmeta.mine", record) : undefined}
                      onClick={() => onOpen(e.championId, lane ?? e.role)}
                    />
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}
      </div>
    </section>
  );
}
