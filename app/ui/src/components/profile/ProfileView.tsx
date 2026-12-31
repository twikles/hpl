import Facts from "../../ui/Facts";
import { tip } from "../../ui/Tips";
import CopyImage from "../CopyImage";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useBridge } from "../../bridge";
import { count, pct, ROLE_LABEL, toned } from "../../format";
import { QUEUE_IDS, QUEUE_KEYS, useFilters } from "../../filters";
import type { Catalog } from "../../generated/Catalog";
import type { PlayerProfile } from "../../generated/PlayerProfile";
import type { RiotId } from "../../generated/RiotId";
import type { Role } from "../../generated/Role";
import { t, type TKey, numberFormat } from "../../i18n";
import { championImage, championName, profileIconUrl, rankLabel, since, endedAt } from "../../profile-format";
import GameIcon from "../GameIcon";
import Lens from "../lens/Lens";
import { QUEUE_LABEL } from "../home/dash/Dashboard";
import { regionLabel, centeredOf } from "../home/dash/dash-data";
import { DashChampions, DashLanes } from "../home/dash/DashSide";
import { useProfileMastery } from "../home/dash/useMastery";
import type { OpenMatch } from "../match/match-data";
import RoleIcon from "../tierlist/RoleIcon";
import { championResults, roleResults, windowOf } from "./dashboard-format";
import LpChart from "./LpChart";
import PingCard from "./PingCard";
import ProfileChampions from "./ProfileChampions";
import ProfileHistory from "./ProfileHistory";
import { playedWith, records, type RecordId } from "./profile-data";
import RankCard from "./RankCard";
import Figures from "../../scene/Figures";
import { useScene } from "../../scene/store";
import { buildTiles, gamesOf, METRICS, MIN_GAMES } from "./tiles-format";
import { useLp } from "./useLp";
import { usePlayerHistory } from "./usePlayerHistory";
import { useSeasonStats } from "../season/useSeasonStats";

const ROLES: readonly (Role | null)[] = [null, "top", "jungle", "mid", "adc", "support"];
const RECORD: Record<RecordId, TKey> = {
  score: "profile.record.score",
  kills: "profile.record.kills",
  damage: "profile.record.damage",
  csMin: "profile.record.csMin",
  vision: "profile.record.vision",
};
const one = numberFormat({ maximumFractionDigits: 1 });

export type ProfileTab = "overview" | "champions" | "lens";

interface Props {
  profile: PlayerProfile;
  catalog: Catalog | null;
  /** D'où vient le Riot ID (« Client League », « Profil d'un ami »…). */
  source: string;
  /** Colonne de droite, en bas (note personnelle, ami). */
  note?: ReactNode;
  /** Ouvre la partie en cours d'un autre joueur (bouton sous son nom). */
  onLive?(): void;
  /** Mon propre profil : les écarts se lisent « vs ta moyenne ». */
  own: boolean;
  tab: ProfileTab;
  onTab(tab: ProfileTab): void;
  onSearch(id: RiotId): void;
  onMatch(match: OpenMatch): void;
}

/** Profil d'un joueur, disposé comme le tableau de bord : carte, historique, records et colonne de droite. */
export default function ProfileView({ profile, catalog, source, note, own, tab, onTab, onSearch, onMatch, onLive }: Props) {
  const puuid = profile.puuid;
  const mastery = useProfileMastery(puuid, profile.gameName, profile.tagLine, own);
  const bridge = useBridge();
  // Le profil est lu sur la région des réglages.
  const [region, setRegion] = useState<string>();
  useEffect(() => {
    let alive = true;
    bridge
      .getSettings()
      .then((s) => alive && setRegion(s.region))
      .catch((err: unknown) => console.error("get_settings", err));
    return () => {
      alive = false;
    };
  }, [bridge]);
  const { queue, setQueue } = useFilters();
  const [role, setRole] = useState<Role | null>(null);
  const history = usePlayerHistory(puuid);
  const lp = useLp(puuid);
  const points = lp && "points" in lp ? lp.points : null;

  // Les mêmes parties que l'accueil : les chiffres ne bougent plus quand la liste s'allonge.
  const { recent, loadMore } = history;
  const stuck = !recent && history.error !== "";
  const short = !recent && history.hasMore && !history.loading && !stuck && tab !== "lens";
  useEffect(() => {
    if (short) loadMore();
    // `loadMore` change à chaque rendu et ne fait rien si une page est déjà demandée.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [short]);
  const seasonStart = useSeasonStats(own ? puuid : undefined, QUEUE_IDS[queue]).stats?.import.seasonStart;
  const figures = useMemo(() => {
    const { inQueue, picked } = windowOf(recent?.matches ?? [], puuid, { queues: QUEUE_IDS[queue], role, seasonStart });
    return {
      window: picked,
      tiles: buildTiles(gamesOf(picked, puuid, recent?.scores)),
      champions: championResults(picked, puuid),
      roles: roleResults(inQueue, puuid),
    };
  }, [recent, puuid, queue, role, seasonStart]);

  const data = useMemo(() => {
    // File et voie se filtrent sur les parties déjà chargées : aucun appel de plus.
    const ids: readonly number[] | null = QUEUE_IDS[queue];
    const inQueue = history.matches.filter((m) => ids === null || ids.includes(m.queueId));
    const byRole = role ? inQueue.filter((m) => m.participants.find((p) => p.puuid === puuid)?.role === role) : inQueue;
    return {
      matches: byRole,
      together: playedWith(byRole, puuid),
      records: records(byRole, history.scores, puuid),
    };
  }, [history.matches, history.scores, puuid, queue, role]);

  const waiting = !recent && !stuck;
  // Le fond attend de connaître les dernières parties : il ne change pas en cours de route.
  const main = waiting ? undefined : (figures.champions.top[0] ?? profile.topChampions[0]);
  const counted = t("dash.countOne", { n: figures.window.length });
  const games = figures.window.length > 1 ? t("dash.count", { n: figures.window.length }) : counted;
  // Les moyennes portent sur les dernières parties, parfois à cheval sur deux saisons : on le dit.
  const years = [...new Set(figures.window.map((m) => new Date(m.gameCreation).getFullYear()))].sort();
  const from =
    years.length === 0
      ? games
      : years.length === 1 ? games : `${games} (${t("profile.seasons", { from: years[0]!, to: years.at(-1)! })})`;

  // La bannière du joueur est la scène elle-même ; le Lens, lui, est une page de lecture.
  useScene(main ? centeredOf(catalog, main.championId, championName(null, main.championId, main.championName)) : null, tab === "lens" ? "veil" : "wide");

  if (tab === "lens") {
    return (
      <div className="swap" key={puuid}>
        <Lens
          puuid={puuid}
          own={own}
          solo={profile.solo}
          matches={history.matches}
          scores={history.scores}
          loading={history.loading}
          error={history.error}
          onRetry={history.retry}
          hasMore={history.hasMore}
          onMore={history.fill}
          catalog={catalog}
          queue={queue}
          onQueue={setQueue}
          role={role}
          onRole={setRole}
        />
      </div>
    );
  }

  const lines = (
    <ProfileHistory
      matches={data.matches}
      scores={history.scores}
      puuid={puuid}
      catalog={catalog}
      points={points}
      lpGames={lp && "points" in lp ? lp.games : undefined}
      loading={history.loading}
      error={history.error}
      hasMore={history.hasMore}
      onMore={history.loadMore}
      onRetry={history.retry}
      onOpen={(m) => onMatch({ match: m, puuid, scores: history.scores.find((x) => x.matchId === m.matchId)?.players })}
    />
  );

  return (
    <div className="pf swap" key={puuid}>
      <section className="pf-hero" aria-label={t("profile.player")}>
        <div className="pf-id">
          <GameIcon src={profileIconUrl(catalog, profile.profileIconId)} fallback={<span className="dnoimg">{profile.gameName.slice(0, 1)}</span>} />
          <div>
            <h1>{profile.gameName}</h1>
            <p>
              <Facts
                of={[
                  `#${profile.tagLine}`,
                  region && regionLabel(region) !== profile.tagLine && regionLabel(region),
                  t("scene.level", { n: profile.summonerLevel }),
                  // Absente d'un serveur plus ancien : rien plutôt qu'une date fausse.
                  !!profile.fetchedAtMs && t("profile.updated", { ago: since(profile.fetchedAtMs, Date.now()) }),
                ]}
              />
              <span className="sr-only">{source}</span>
            </p>
            {onLive && (
              <button type="button" className="seg pf-live" onClick={onLive}>
                {t("friends.isPlaying")}
              </button>
            )}
          </div>
        </div>
        <div className="pf-ranks">
          <RankCard label={t("profile.solo")} entry={profile.solo} index={0} />
          <RankCard label={t("profile.flex")} entry={profile.flex} index={1} />
        </div>
        {waiting ? (
          <span className="skel hm-skel" aria-hidden="true" />
        ) : stuck ? (
          <p>{t("tiles.error")}</p>
        ) : figures.tiles.length === 0 ? (
          <p role="status">{t("tiles.notEnough", { n: MIN_GAMES })}</p>
        ) : (
          <Figures tiles={figures.tiles} ids={METRICS} />
        )}
      </section>
      <div className="pf-bar">
        <div className="pills" role="group" aria-label={t("history.filter.queue")}>
          {QUEUE_KEYS.map((q) => (
            <button key={q} type="button" aria-pressed={queue === q} onClick={() => setQueue(q)}>
              {t(QUEUE_LABEL[q])}
            </button>
          ))}
        </div>
        <div className="pills icons" role="group" aria-label={t("dash.role")}>
          {ROLES.map((r) => {
            const label = r ? ROLE_LABEL[r] : t("dash.role.all");
            return (
              <button key={r ?? "all"} type="button" aria-pressed={role === r} aria-label={label} {...tip(label)} onClick={() => setRole(r)}>
                <RoleIcon role={r} />
              </button>
            );
          })}
        </div>
        <span role="status">{waiting ? <span className="sr-only">{t("tiles.loading")}</span> : recent && from}</span>
        <CopyImage
          card={() => ({
            title: `${profile.gameName}#${profile.tagLine}`,
            subtitle: t("profile.level", { level: profile.summonerLevel, source }),
            image: main && championImage(catalog, main.championId, main.championName),
            rows: [
              [t("profile.solo"), profile.solo ? `${rankLabel(profile.solo.tier, profile.solo.division)} \u00b7 ${profile.solo.lp} LP` : t("rank.unranked")],
              [t("profile.flex"), profile.flex ? `${rankLabel(profile.flex.tier, profile.flex.division)} \u00b7 ${profile.flex.lp} LP` : t("rank.unranked")],
              ...profile.topChampions.slice(0, 3).map((c): [string, string] => [
                championName(catalog, c.championId, c.championName),
                `${t("rank.wins", { n: c.wins })} - ${t("rank.losses", { n: c.games - c.wins })}`,
              ]),
            ],
          })}
        />
      </div>
      {tab === "champions" ? (
        <>
          <ProfileChampions
            puuid={puuid}
            matches={figures.window}
            scores={recent?.scores ?? []}
            seasonQueue={QUEUE_IDS[queue]?.length === 1 ? QUEUE_IDS[queue]![0]! : null}
            seasonAllowed={role === null && (queue === "all" || queue === "solo" || queue === "flex")}
            catalog={catalog}
            onOpen={(m) => onMatch({ match: m, puuid, scores: history.scores.find((x) => x.matchId === m.matchId)?.players })}
          />
          {note && <div className="pf-note">{note}</div>}
        </>
      ) : (
        <div className="pf-cols">
          {lines}
          <div className="pf-side">
            <DashChampions {...figures.champions} source={games} catalog={catalog} mastery={mastery} onAll={() => onTab("champions")} />
            <section className="dbox plp" aria-label={t("profile.lpAria")}>
              <h2>{t("profile.lpTitle")}</h2>
              {lp !== null && "error" in lp ? <p className="lp-empty">{lp.error}</p> : points && <LpChart points={points} />}
            </section>
            <section className="dbox prec" aria-label={t("profile.records")}>
              <h2>{t("profile.records")}</h2>
              {data.records.length === 0 ? (
                <p className="dbox-empty">{t("history.filter.none")}</p>
              ) : (
                <ul>
                  {data.records.map((r) => (
                    <li key={r.id}>
                      <button type="button" onClick={() => onMatch({ match: r.match, puuid, scores: history.scores.find((x) => x.matchId === r.match.matchId)?.players })}>
                        <span>{t(RECORD[r.id])}</span>
                        <small>{since(endedAt(r.match), Date.now())}</small>
                        <strong className="mono">{r.id === "damage" ? count(r.value) : one.format(r.value)}</strong>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section className="dbox pwith" aria-label={t("profile.together")}>
              <h2>{t("profile.together")}</h2>
              {data.together.length === 0 ? (
                <p className="dbox-empty">{t("profile.together.none")}</p>
              ) : (
                <ul>
                  {data.together.map((p) => (
                    <li key={p.puuid}>
                      <button type="button" onClick={() => onSearch({ gameName: p.gameName, tagLine: p.tagLine })}>
                        <span>
                          {p.gameName}
                          <small>#{p.tagLine}</small>
                        </span>
                        <small>{t("profile.together.games", { n: p.games })}</small>
                        <strong className={`mono ${p.wins * 2 >= p.games && toned(p.games) ? "up" : ""}`}>{pct(p.wins / p.games)}</strong>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <DashLanes roles={figures.roles} source={games} />
            <PingCard matches={data.matches} puuid={puuid} />
            {note}
          </div>
        </div>
      )}
    </div>
  );
}
