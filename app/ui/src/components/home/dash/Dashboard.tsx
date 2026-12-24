import Info from "../../page/Info";
import { tip } from "../../../ui/Tips";
import type { CSSProperties } from "react";
import { useMemo, useState, type ReactNode } from "react";
import { useAccounts, useActiveAccount } from "../../../account";
import { useBridge } from "../../../bridge";
import { QUEUE_IDS, QUEUE_KEYS, useFilters, type QueueKey } from "../../../filters";
import { ROLE_LABEL } from "../../../format";
import { useFadeOnChange } from "../../../motion";
import type { Catalog } from "../../../generated/Catalog";
import type { PlayerProfile } from "../../../generated/PlayerProfile";
import type { RiotId } from "../../../generated/RiotId";
import type { LinkedAccount } from "../../../generated/LinkedAccount";
import type { Role } from "../../../generated/Role";
import { t, type TKey } from "../../../i18n";
import { championName, profileIconUrl } from "../../../profile-format";
import GameIcon from "../../GameIcon";
import type { OpenMatch } from "../../match/match-data";
import { bestMoments, championResults, recentMatches, roleResults, strongPoint } from "../../profile/dashboard-format";
import TileGrid from "../../profile/Tiles";
import { buildTiles, gamesOf, MIN_GAMES, WINDOW } from "../../profile/tiles-format";
import { useLp } from "../../profile/useLp";
import { useRecentWindow } from "../../profile/useRecentWindow";
import { useLinkedSeasons } from "../../season/linked-seasons";
import { useSeasonStats } from "../../season/useSeasonStats";
import RoleIcon from "../../tierlist/RoleIcon";
import Art from "./Art";
import { inSeason, regionLabel, seasonYear, centeredOf } from "./dash-data";
import { championsLine, recentSource, seasonChampions, seasonReason, seasonRoles, seasonSource, usableSeason } from "./dash-season";
import { SideSkeleton, TilesSkeleton } from "./DashSkeleton";
import DashMoments from "./DashMoments";
import DashSpotlight from "./DashSpotlight";
import { DashChampions, DashLanes, DashMatches, DashRank } from "./DashSide";
import { StrongTile } from "./DashTiles";
import { useClientMastery } from "./useMastery";
import DashTop from "./DashTop";

export const QUEUE_LABEL: Record<QueueKey, TKey> = {
  all: "dash.queue.all",
  solo: "dash.queue.solo",
  flex: "dash.queue.flex",
  aram: "filters.aram",
  normal: "queue.normal",
};
const NO_ACCOUNTS: readonly LinkedAccount[] = [];
const ROLES: readonly (Role | null)[] = [null, "top", "jungle", "mid", "adc", "support"];

interface Props {
  profile: PlayerProfile;
  catalog: Catalog | null;
  /** D'où vient le Riot ID (lu par les lecteurs d'écran). */
  source: string;
  /** Tuiles méta et rotation, indépendantes du joueur. */
  meta: ReactNode;
  onNavigate(tab: string): void;
  onSearch(id: RiotId): void;
  /** Ouvre le détail du patch (changements, rotation, serveur). */
  /** Ouvre le détail d'une partie. */
  onMatch(match: OpenMatch): void;
}

/** Rangées de la colonne de droite : les parties n'occupent que leur part, le vide passe en bas. */
function rightRows(games: number): CSSProperties {
  const mine = (420 * Math.max(1, games)) / 6;
  const rows = [105.5, 19, mine, 208.5, 79.5, 420 - mine].map((n) => `minmax(0, ${n}fr)`).join(" ");
  return { "--rows": rows } as CSSProperties;
}

/** Tableau de bord : l'historique déjà demandé, le profil, la méta, et la saison importée pour les champions et les rôles. */
export default function Dashboard({ profile, catalog, source, meta, onNavigate, onSearch, onMatch }: Props) {
  const { queue, setQueue } = useFilters();
  const [role, setRole] = useState<Role | null>(null);
  // La saison par défaut dès qu'elle est utilisable.
  const [wantSeason, setWantSeason] = useState(true);
  const history = useRecentWindow(profile.puuid);
  const mastery = useClientMastery(profile.gameName, profile.tagLine, true);
  const lp = useLp(profile.puuid);
  const account = useActiveAccount().account;
  const puuid = profile.puuid;
  const ready = history.status === "ready" ? history : null;

  const season = useSeasonStats(puuid, QUEUE_IDS[queue]);
  const seasonStart = season.stats?.import.seasonStart;

  const data = useMemo(() => {
    // La file se filtre sur les parties déjà chargées : changer de file ne coûte aucun appel.
    const ids: readonly number[] | null = QUEUE_IDS[queue];
    // La saison affichée en tête vaut pour tout l'écran : les parties d'avant n'y sont pas.
    const played = inSeason(recentMatches(ready?.matches ?? [], puuid, Infinity), seasonStart);
    const all = played.filter((m) => ids === null || ids.includes(m.queueId));
    const window = all.slice(0, WINDOW);
    const last = window.at(-1);
    const picked = role ? window.filter((m) => m.participants.find((p) => p.puuid === puuid)?.role === role) : window;
    return {
      count: picked.length,
      windowCount: window.length,
      // Le filtre porte sur les dernières parties chargées, pas sur tout l'historique : jusqu'où on a regardé.
      scanned: last && all.length > WINDOW ? played.indexOf(last) + 1 : played.length,
      roles: roleResults(window, puuid),
      matches: picked,
      champions: championResults(picked, puuid),
      moments: bestMoments(picked, puuid),
      strong: strongPoint(picked, ready?.scores, puuid),
      tiles: buildTiles(gamesOf(picked, puuid, ready?.scores)),
    };
  }, [ready, puuid, role, queue, seasonStart]);

  useLinkedSeasons(useBridge(), useAccounts()?.state?.accounts ?? NO_ACCOUNTS, puuid);
  const full = usableSeason(season.stats, data.windowCount);
  const shown = wantSeason ? full : null;
  // La saison n'est pas détaillée par rôle et champion à la fois : un rôle choisi ramène aux dernières parties.
  const fullChampions = role ? null : shown;
  const reason = !full ? seasonReason(season) : role && wantSeason ? t("dash.source.roleForced") : "";
  const champions = fullChampions ? seasonChampions(fullChampions) : data.champions;

  const main = data.champions.top[0] ?? profile.topChampions[0];
  const region = regionLabel(account?.region);
  const year = seasonYear(season.stats?.import.seasonStart);
  // Période, file ou poste changés : les chiffres reviennent en fondu, les images restent.
  const filtered = `${queue}:${role}:${!!shown}`;
  const tilesFade = useFadeOnChange<HTMLElement>(filtered, ".dtiles");
  const sideFade = useFadeOnChange<HTMLDivElement>(filtered);
  return (
    <>
      <DashTop>
        <div className="dpills" role="group" aria-label={t("history.filter.queue")}>
          {QUEUE_KEYS.map((q) => (
            <button key={q} type="button" aria-pressed={queue === q} onClick={() => setQueue(q)}>
              {t(QUEUE_LABEL[q])}
            </button>
          ))}
        </div>
        <span className="dsource">
          <span role="group" aria-label={t("dash.source.label")}>
            <button type="button" aria-pressed={!shown} onClick={() => setWantSeason(false)}>
              {t("dash.source.recent")}
            </button>
            <button type="button" aria-pressed={!!shown} disabled={!full} aria-describedby={reason ? "dsource-why" : undefined} onClick={() => setWantSeason(true)}>
              {t("dash.source.seasonOption")}
            </button>
          </span>
          {reason && <small id="dsource-why">{reason}</small>}
        </span>
        <span className="dash-count" role="status">
          {!ready ? t("tiles.loading") : fullChampions ? seasonSource(fullChampions, queue) : recentSource(data.count, data.scanned)}
        </span>
        {year !== null && <span className="dash-season">{t("dash.season", { year })}</span>}
      </DashTop>
      <div className="dash-grid">
        <div className="dash-left">
          <section ref={tilesFade} className="dbox dhero" aria-label={t("profile.player")}>
            {main && <Art className="dbox-art" src={centeredOf(catalog, main.championId, championName(null, main.championId, main.championName))} />}
            <div className="dhero-id">
              <span className="dhero-av">
                {region && <span className="dhero-region">{region}</span>}
                <GameIcon src={profileIconUrl(catalog, profile.profileIconId)} fallback={<span className="dnoimg">{profile.gameName.slice(0, 1)}</span>} />
                <span className="dhero-level" {...tip(t("profile.levelTitle"))}>
                  {profile.summonerLevel}
                </span>
              </span>
              <h2>
                {profile.gameName}
                <span>#{profile.tagLine}</span>
              </h2>
              <span className="sr-only">{t("profile.level", { level: profile.summonerLevel, source })}</span>
            </div>
            <div className="droles">
              <div role="group" aria-label={t("dash.role")}>
                {ROLES.map((r) => {
                  const label = r ? ROLE_LABEL[r] : t("dash.role.all");
                  return (
                    <button key={r ?? "all"} type="button" aria-pressed={role === r} aria-label={label} {...tip(label)} onClick={() => setRole(r)}>
                      <RoleIcon role={r} />
                    </button>
                  );
                })}
              </div>
              {/* Sans écart sur aucune tuile, la comparaison à la moyenne n'annoncerait rien. */}
              {(fullChampions || data.tiles.some((x) => x.delta !== null)) && (
                <Info text={[fullChampions && t("dash.tilesRecent"), data.tiles.some((x) => x.delta !== null) && t("dash.vsAverage")].filter(Boolean).join(" · ")} />
              )}
            </div>
            {history.status === "failed" ? (
              <div className="dhero-note">
                <p role="alert">{t("tiles.error")}</p>
                <button type="button" className="seg" onClick={history.reload}>
                  {t("common.retry")}
                </button>
              </div>
            ) : !ready ? (
              <TilesSkeleton />
            ) : data.tiles.length === 0 ? (
              <p className="dhero-note" role="status">
                {t("tiles.notEnough", { n: MIN_GAMES })}
              </p>
            ) : (
              <TileGrid tiles={data.tiles} />
            )}
          </section>
          <div className="dash-r2">
            <DashSpotlight
              matches={data.matches}
              puuid={puuid}
              region={region}
              loading={history.status === "loading"}
              catalog={catalog}
              onSearch={onSearch}
              onNavigate={onNavigate}
            />
            <DashMoments matches={data.matches} loading={history.status === "loading"} moments={data.moments} catalog={catalog} onAll={() => onNavigate("history")} />
          </div>
          <div className="dash-r3">
            {meta}
            <StrongTile loading={history.status === "loading"} point={data.strong} />
          </div>
        </div>
        <div ref={sideFade} className="dash-right" style={rightRows(ready ? Math.min(6, data.matches.length) : 6)}>
          <DashRank
            profile={profile}
            flex={queue === "flex"}
            onOpen={() => {
              onSearch({ gameName: profile.gameName, tagLine: profile.tagLine });
              onNavigate("profile");
            }}
          />
          {ready ? (
            <>
              <DashMatches
                matches={data.matches}
                scores={ready.scores}
                puuid={puuid}
                lp={lp && "points" in lp ? lp.points : []}
                lpGames={lp && "points" in lp ? lp.games : undefined}
                catalog={catalog}
                onOpen={(m) => onMatch({ match: m, puuid, scores: ready.scores.find((x) => x.matchId === m.matchId)?.players })}
                onAll={() => onNavigate("history")}
              />
              <DashChampions
                {...champions}
                mastery={mastery}
                source={championsLine(season, fullChampions, queue, recentSource(data.count, data.scanned))}
                catalog={catalog}
                onAll={() => onNavigate("history")}
              />
              <DashLanes roles={shown ? seasonRoles(shown) : data.roles} source={shown ? seasonSource(shown, queue) : recentSource(data.windowCount, data.scanned)} />
            </>
          ) : (
            history.status === "failed" ? <p className="dbox dbox-empty dwait">{t("tiles.error")}</p> : <SideSkeleton />
          )}
        </div>
      </div>
    </>
  );
}
