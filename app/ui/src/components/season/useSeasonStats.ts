import { useEffect, useRef, useState } from "react";
import { useAccounts } from "../../account";
import { useBridge, type Bridge } from "../../bridge";
import type { SeasonImport } from "../../generated/SeasonImport";
import type { SeasonImportState } from "../../generated/SeasonImportState";
import type { SeasonStats } from "../../generated/SeasonStats";
import { profileErrorText } from "../../profile-format";

/** Relecture pendant l'import (lecture en base côté serveur, aucun appel Riot). */
export const SEASON_POLL_MS = 10_000;
/** Échecs de suite (délai doublé à chaque fois) après lesquels on abandonne. */
export const SEASON_MAX_ERRORS = 5;
/** Relectures sans aucune progression après lesquelles on abandonne (10 min). */
export const SEASON_MAX_STILL = 60;
/** Erreurs qu'une nouvelle tentative ne changera pas. */
const FATAL = new Set<unknown>(["unauthorized", "invalid_riot_id", "not_found"]);
/** Demandes refusées : la lecture seule ne dirait que « non demandé ». */
const REFUSED = new Set<SeasonImportState>(["full", "throttled", "disabled"]);

export interface Season {
  /** `null` tant que rien n'est lu pour ce joueur et cette file. */
  stats: SeasonStats | null;
  /** Message de la dernière lecture ratée, vide sinon ; `stats` reste affiché. */
  error: string;
}

const NOTHING: Season = { stats: null, error: "" };

type ChampionLine = SeasonStats["champions"][number];

/** Le même champion lu dans plusieurs files ne fait qu'une ligne. */
function mergeChampions(lists: readonly (readonly ChampionLine[])[]): ChampionLine[] {
  const champions = new Map<number, ChampionLine>();
  for (const c of lists.flat()) {
    const p = champions.get(c.championId);
    if (!p) {
      champions.set(c.championId, c);
      continue;
    }
    const n = p.games + c.games;
    const mean = (f: (x: ChampionLine) => number) => (f(p) * p.games + f(c) * c.games) / n;
    const [avgKills, avgDeaths, avgAssists] = [mean((x) => x.avgKills), mean((x) => x.avgDeaths), mean((x) => x.avgAssists)];
    champions.set(c.championId, {
      ...p,
      games: n,
      wins: p.wins + c.wins,
      losses: p.losses + c.losses,
      avgKills,
      avgDeaths,
      avgAssists,
      kda: ((avgKills + avgAssists) * n) / Math.max(1, avgDeaths * n),
      csPerMin: mean((x) => x.csPerMin),
    });
  }
  return [...champions.values()].sort(most);
}

const most = (a: { games: number; wins: number }, b: { games: number; wins: number }) => b.games - a.games || b.wins - a.wins;

/**
 * Bilan de plusieurs files réunies (la « Normale » en a deux). Les moyennes sont
 * pondérées par les parties, `csPerMin` compris (approché : les durées manquent).
 */
function merge(reads: readonly SeasonStats[]): SeasonStats {
  // Lue en dernier, la progression est la plus fraîche ; elle ne dépend pas de la file.
  const last = reads.at(-1)!;
  if (reads.length === 1) return last;
  const sum = (f: (s: SeasonStats) => number) => reads.reduce((n, s) => n + f(s), 0);
  const [games, wins] = [sum((s) => s.games), sum((s) => s.wins)];
  const [kills, deaths, assists] = [sum((s) => s.kills), sum((s) => s.deaths), sum((s) => s.assists)];
  const roles = new Map<string, SeasonStats["roles"][number]>();
  for (const r of reads.flatMap((read) => read.roles)) {
    const p = roles.get(r.role);
    roles.set(r.role, { ...r, games: r.games + (p?.games ?? 0), wins: r.wins + (p?.wins ?? 0), champions: mergeChampions([p?.champions ?? [], r.champions ?? []]) });
  }
  const placed = [...roles.values()].reduce((n, r) => n + r.games, 0);
  return {
    ...last,
    queue: null,
    games,
    wins,
    losses: games - wins,
    kills,
    deaths,
    assists,
    kda: (kills + assists) / Math.max(1, deaths),
    champions: mergeChampions(reads.map((r) => r.champions)),
    roles: [...roles.values()].map((r) => ({ ...r, share: r.games / Math.max(1, placed) })).sort(most),
  };
}

/**
 * Bilan de saison d'un joueur (comptes liés, amis). Demande son import au
 * serveur, puis relit tant que l'import avance (abandon après des échecs de
 * suite ou sans progression ; remonter l'écran relance). `queues` : files
 * match-v5 additionnées (420 solo/duo…), `null` = les files de la Faille. En changer
 * ne refait que la lecture, pas la demande. `stats.import` donne la progression.
 */
export function useSeasonStats(puuid: string | undefined, queues: readonly number[] | null = null): Season {
  const bridge = useBridge();
  const ids = queues?.join(",") ?? "";
  const key = `${puuid}/${ids}`;
  // Un bilan par file déjà lue : y revenir l'affiche tout de suite.
  const [reads, setReads] = useState<Record<string, Season>>({});
  const asked = useRef<{ bridge: Bridge; puuid: string; played: number; answer: Promise<SeasonImport> } | null>(null);
  // Fin de partie : l'import est redemandé, le bilan lu reste affiché.
  const played = useAccounts()?.played ?? 0;

  useEffect(() => {
    if (!puuid) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = () => {
      if (asked.current?.bridge !== bridge || asked.current.puuid !== puuid || asked.current.played !== played) {
        const mine = { bridge, puuid, played, answer: bridge.requestSeasonImport(puuid) };
        asked.current = mine;
        // Refusée ou perdue : la prochaine lecture redemande.
        mine.answer.catch(() => {
          if (asked.current === mine) asked.current = null;
        });
      }
      return asked.current.answer;
    };
    const queueIds: (number | null)[] = ids ? ids.split(",").map(Number) : [null];
    let errors = 0;
    let still = 0;
    let seen = "";
    const load = async () => {
      let delay: number | null = null;
      try {
        const request = await ask();
        const read = merge(await Promise.all(queueIds.map((q) => bridge.getSeasonStats(puuid, q))));
        if (!alive) return;
        const stats = REFUSED.has(request.state) ? { ...read, import: request } : read;
        setReads((r) => ({ ...r, [key]: { stats, error: "" } }));
        errors = 0;
        const { state: step, total, imported, unavailable } = stats.import;
        const now = `${step}/${total}/${imported}/${unavailable}`;
        still = now === seen ? still + 1 : 0;
        seen = now;
        if ((step === "listing" || step === "importing") && still < SEASON_MAX_STILL) delay = SEASON_POLL_MS;
      } catch (err) {
        console.error("season", err);
        if (!alive) return;
        setReads((r) => ({ ...r, [key]: { stats: r[key]?.stats ?? null, error: profileErrorText(err) } }));
        errors += 1;
        if (!FATAL.has(err) && errors < SEASON_MAX_ERRORS) delay = SEASON_POLL_MS * 2 ** (errors - 1);
      }
      if (delay !== null && alive) timer = setTimeout(load, delay);
    };
    void load();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [bridge, puuid, ids, key, played]);

  return (puuid && reads[key]) || NOTHING;
}
