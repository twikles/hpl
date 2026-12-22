import { useEffect, useState } from "react";
import { useBridge } from "../../bridge";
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

/**
 * Bilan de saison d'un joueur (comptes liés, amis). Demande son import au
 * serveur, puis relit tant que l'import avance (abandon après des échecs de
 * suite ou sans progression ; remonter l'écran relance). `queue` : file
 * match-v5 (420 solo/duo…), `null` = les files de la Faille. `stats.import` donne la progression.
 */
export function useSeasonStats(puuid: string | undefined, queue: number | null = null): Season {
  const bridge = useBridge();
  const key = `${puuid}/${queue}`;
  const [state, setState] = useState<Season & { key: string }>({ key: "", stats: null, error: "" });

  useEffect(() => {
    if (!puuid) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let request: SeasonImport | undefined;
    let errors = 0;
    let still = 0;
    let seen = "";
    const load = async () => {
      let delay: number | null = null;
      try {
        request ??= await bridge.requestSeasonImport(puuid);
        const read = await bridge.getSeasonStats(puuid, queue);
        if (!alive) return;
        const stats = REFUSED.has(request.state) ? { ...read, import: request } : read;
        setState({ key, stats, error: "" });
        errors = 0;
        const { state: step, total, imported, unavailable } = stats.import;
        const now = `${step}/${total}/${imported}/${unavailable}`;
        still = now === seen ? still + 1 : 0;
        seen = now;
        if ((step === "listing" || step === "importing") && still < SEASON_MAX_STILL) delay = SEASON_POLL_MS;
      } catch (err) {
        console.error("season", err);
        if (!alive) return;
        setState((s) => ({ key, stats: s.key === key ? s.stats : null, error: profileErrorText(err) }));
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
  }, [bridge, puuid, queue, key]);

  return state.key === key ? { stats: state.stats, error: state.error } : { stats: null, error: "" };
}
