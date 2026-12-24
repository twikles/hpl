import { invoke } from "@tauri-apps/api/core";
import type { ChampionMastery } from "../generated/ChampionMastery";
import type { Catalog } from "../generated/Catalog";
import type { HistoryPage } from "../generated/HistoryPage";
import type { LpHistory } from "../generated/LpHistory";
import type { MatchRanks } from "../generated/MatchRanks";
import type { EarlyDeaths } from "../generated/EarlyDeaths";
import type { MatchTimeline } from "../generated/MatchTimeline";
import type { MetPlayers } from "../generated/MetPlayers";
import type { MyRiotId } from "../generated/MyRiotId";
import type { PlayerProfile } from "../generated/PlayerProfile";

/** Profil joueur : Riot ID, catalogue, profil, historique, LP. */
export interface PlayerBridge {
  /** Riot ID du joueur (client League, sinon réglage « Mon Riot ID ») ; `null` si inconnu. */
  getMyRiotId(): Promise<MyRiotId | null>;
  /** Noms et images de tout le jeu (vide tant que Data Dragon n'est pas chargé). */
  getCatalog(): Promise<Catalog>;
  /** Les trois suivants rejettent avec un `ProfileErrorKind` (`"not_found"`…). */
  getProfile(gameName: string, tagLine: string): Promise<PlayerProfile>;
  /** Rang et parties relus par le serveur ; `"too_soon"` à moins d'une minute de la dernière lecture. */
  refreshProfile(gameName: string, tagLine: string): Promise<PlayerProfile>;
  /** Maîtrise d'un joueur consulté (la mienne vient du client League). */
  getPlayerMastery(puuid: string): Promise<ChampionMastery[]>;
  /** `queue` : file match-v5 (420 solo/duo…), `null` = toutes ; filtrée côté Riot, même coût. */
  /** `expectGame` : partie qui vient de finir, à ne pas manquer à cause d'un cache du serveur. */
  /** `count` : parties demandées (20 au plus) ; 10 sinon. */
  getHistory(puuid: string, start: number, queue: number | null, expectGame?: number, count?: number): Promise<HistoryPage>;
  getLp(puuid: string): Promise<LpHistory>;
  /** Qui a tué qui et les achats d'une partie terminée ; rejette `not_found` si indisponible. Un appel
   * Riot à la première ouverture : à demander quand l'onglet qui les montre est ouvert. */
  getMatchTimeline(matchId: string): Promise<MatchTimeline>;
  /** Ceux de ces joueurs (10 au plus) déjà croisés ; « not_found » sur un serveur antérieur. */
  getMetPlayers(puuid: string, others: string[]): Promise<MetPlayers>;
  /** Rang ACTUEL des joueurs (pas celui du jour de la partie) ; peut être partiel (`partial`). */
  getMatchRanks(matchId: string): Promise<MatchRanks>;
  /** Morts avant 10 minutes sur ces parties ; `pending` tant que des chronologies se lisent. */
  getEarlyDeaths(puuid: string, matches: string[]): Promise<EarlyDeaths>;
}

export const playerBridge: PlayerBridge = {
  getMyRiotId: () => invoke<MyRiotId | null>("get_my_riot_id"),
  getCatalog: () => invoke<Catalog>("get_catalog"),
  getProfile: (gameName, tagLine) => invoke<PlayerProfile>("get_profile", { gameName, tagLine }),
  refreshProfile: (gameName, tagLine) => invoke<PlayerProfile>("refresh_profile", { gameName, tagLine }),
  getPlayerMastery: (puuid) => invoke<ChampionMastery[]>("get_player_mastery", { puuid }),
  getHistory: (puuid, start, queue, expectGame, count) =>
    invoke<HistoryPage>("get_history", { puuid, start, queue, expectGame, count }),
  getLp: (puuid) => invoke<LpHistory>("get_lp", { puuid }),
  getMatchTimeline: (matchId) => invoke<MatchTimeline>("get_match_timeline", { matchId }),
  getMetPlayers: (puuid, others) => invoke<MetPlayers>("get_met_players", { puuid, others }),
  getMatchRanks: (matchId) => invoke<MatchRanks>("get_match_ranks", { matchId }),
  getEarlyDeaths: (puuid, matches) => invoke<EarlyDeaths>("get_early_deaths", { puuid, matches }),
};
