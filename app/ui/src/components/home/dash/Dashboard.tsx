import { useMemo, useState, type ReactNode } from "react";
import { useActiveAccount } from "../../../account";
import { QUEUE_IDS, QUEUE_KEYS, useFilters, type QueueKey } from "../../../filters";
import { ROLE_LABEL } from "../../../format";
import type { Catalog } from "../../../generated/Catalog";
import type { PlayerProfile } from "../../../generated/PlayerProfile";
import type { RiotId } from "../../../generated/RiotId";
import type { Role } from "../../../generated/Role";
import { t, type TKey } from "../../../i18n";
import { championName, profileIconUrl } from "../../../profile-format";
import GameIcon from "../../GameIcon";
import { bestMoments, championResults, recentMatches, roleResults, strongPoint } from "../../profile/dashboard-format";
import TileGrid from "../../profile/Tiles";
import { buildTiles, gamesOf, MIN_GAMES, WINDOW } from "../../profile/tiles-format";
import { useLp } from "../../profile/useLp";
import { useRecentWindow } from "../../profile/useRecentWindow";
import RoleIcon from "../../tierlist/RoleIcon";
import Friends from "../Friends";
import Art from "./Art";
import { splashOf } from "./dash-data";
import DashMoments from "./DashMoments";
import { DashChampions, DashLanes, DashMatches, DashProgress, DashRank } from "./DashSide";
import { StrongTile } from "./DashTiles";
import DashTop from "./DashTop";

const QUEUE_LABEL: Record<QueueKey, TKey> = {
  all: "dash.queue.all",
  solo: "dash.queue.solo",
  flex: "dash.queue.flex",
  aram: "filters.aram",
  normal: "queue.normal",
};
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
}

/** Tableau de bord : tout vient de l'historique déjà demandé, du profil et de la méta. */
export default function Dashboard({ profile, catalog, source, meta, onNavigate, onSearch }: Props) {
  const { queue, setQueue } = useFilters();
  const [role, setRole] = useState<Role | null>(null);
  const history = useRecentWindow(profile.puuid);
  const lp = useLp(profile.puuid);
  const account = useActiveAccount().account;
  const puuid = profile.puuid;
  const ready = history.status === "ready" ? history : null;

  const data = useMemo(() => {
    // La file se filtre sur les parties déjà chargées : changer de file ne coûte aucun appel.
    const ids: readonly number[] | null = QUEUE_IDS[queue];
    const all = (ready?.matches ?? []).filter((m) => ids === null || ids.includes(m.queueId));
    const window = recentMatches(all, puuid, WINDOW);
    const picked = role ? window.filter((m) => m.participants.find((p) => p.puuid === puuid)?.role === role) : window;
    return {
      count: picked.length,
      roles: roleResults(window, puuid),
      matches: picked,
      champions: championResults(picked, puuid),
      moments: bestMoments(picked, puuid),
      strong: strongPoint(picked, ready?.scores, puuid),
      tiles: buildTiles(gamesOf(picked, puuid, ready?.scores)),
    };
  }, [ready, puuid, role, queue]);

  const main = data.champions.top[0] ?? profile.topChampions[0];
  const region = (account?.region ?? "euw1").replace(/\d+$/, "").toUpperCase();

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
        <span className="dash-count" role="status">
          {ready ? t(data.count > 1 ? "dash.count" : "dash.countOne", { n: data.count }) : t("tiles.loading")}
        </span>
      </DashTop>
      <div className="dash-grid">
        <div className="dash-left">
          <section className="dbox dhero" aria-label={t("profile.player")}>
            {main && <Art className="dbox-art" src={splashOf(catalog, main.championId, championName(null, main.championId, main.championName))} />}
            <div className="dhero-id">
              <span className="dhero-av">
                <span className="dhero-region">{region}</span>
                <GameIcon src={profileIconUrl(catalog, profile.profileIconId)} fallback={<span className="dnoimg">{profile.gameName.slice(0, 1)}</span>} />
                <span className="dhero-level" title={t("profile.levelTitle")}>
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
                    <button key={r ?? "all"} type="button" aria-pressed={role === r} aria-label={label} title={label} onClick={() => setRole(r)}>
                      <RoleIcon role={r} />
                    </button>
                  );
                })}
              </div>
              <span aria-hidden="true">{t("dash.vsAverage")}</span>
            </div>
            {history.status === "failed" ? (
              <div className="dhero-note">
                <p role="alert">{t("tiles.error")}</p>
                <button type="button" className="seg" onClick={history.reload}>
                  {t("common.retry")}
                </button>
              </div>
            ) : !ready ? (
              <p className="dhero-note">{t("tiles.loading")}</p>
            ) : data.tiles.length === 0 ? (
              <p className="dhero-note" role="status">
                {t("tiles.notEnough", { n: MIN_GAMES })}
              </p>
            ) : (
              <TileGrid tiles={data.tiles} />
            )}
          </section>
          <div className="dash-r2">
            <Friends variant="dash" catalog={catalog} onSearch={onSearch} onNavigate={onNavigate} />
            <DashMoments loading={history.status === "loading"} moments={data.moments} catalog={catalog} onAll={() => onNavigate("history")} />
          </div>
          <div className="dash-r3">
            {meta}
            <StrongTile loading={history.status === "loading"} point={data.strong} />
          </div>
        </div>
        <div className="dash-right">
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
                catalog={catalog}
                onOpen={() => onNavigate("history")}
              />
              <DashChampions top={data.champions.top} rest={data.champions.rest} catalog={catalog} onAll={() => onNavigate("history")} />
              <DashProgress form={profile.recent} points={lp === null || !("points" in lp) ? null : lp.points} />
              <DashLanes roles={data.roles} />
            </>
          ) : (
            <p className="dbox dbox-empty dwait">{t(history.status === "failed" ? "tiles.error" : "tiles.loading")}</p>
          )}
        </div>
      </div>
    </>
  );
}
