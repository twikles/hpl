import Facts from "../../../ui/Facts";
import { tip } from "../../../ui/Tips";
import { useMemo, useState } from "react";
import { useAccounts, useActiveAccount } from "../../../account";
import { useBridge } from "../../../bridge";
import { QUEUE_IDS, QUEUE_KEYS, useFilters, type QueueKey } from "../../../filters";
import { count, pct, ROLE_LABEL } from "../../../format";
import { useFadeOnChange } from "../../../motion";
import type { Catalog } from "../../../generated/Catalog";
import type { PlayerProfile } from "../../../generated/PlayerProfile";
import type { RiotId } from "../../../generated/RiotId";
import type { LinkedAccount } from "../../../generated/LinkedAccount";
import type { Role } from "../../../generated/Role";
import { dateFormat, numberFormat, plural, t, type TKey } from "../../../i18n";
import { championImage, championName, entryGames, queueName, rankLabel, tierKey, winRate } from "../../../profile-format";
import GameIcon from "../../GameIcon";
import type { OpenMatch } from "../../match/match-data";
import { bestMoments, championResults, roleResults, strongPoint, windowOf } from "../../profile/dashboard-format";
import { buildTiles, gamesOf, MIN_GAMES } from "../../profile/tiles-format";
import { useLp } from "../../profile/useLp";
import { useRecentWindow } from "../../profile/useRecentWindow";
import { useLinkedSeasons } from "../../season/linked-seasons";
import { useSeasonStats } from "../../season/useSeasonStats";
import RoleIcon from "../../tierlist/RoleIcon";
import Art from "./Art";
import { artOf, readBackdrop, saveBackdrop, type Backdrop } from "./backdrop";
import BackdropPicker from "./BackdropPicker";
import { regionLabel, seasonYear, centeredOf } from "./dash-data";
import { championsLine, recentSource, seasonAt, seasonChampions, seasonFigures, seasonReason, seasonRoles, seasonSource, usableSeason } from "./dash-season";
import Figures from "../../../scene/Figures";
import { fmt } from "../../profile/Tiles";
import Reel from "../../../scene/Reel";
import { useScene } from "../../../scene/store";
import { usePresence } from "../../../ui/presence";
import { TierGem } from "../../profile/RankCard";
import Icon from "../../Icon";
import type { MatchSummary } from "../../../generated/MatchSummary";
import type { MetricId } from "../../profile/tiles-format";
import { useFriendsWatch } from "../useFriendsWatch";
import { liveSlide } from "./live-slot";
import { useClientMastery } from "./useMastery";

export const QUEUE_LABEL: Record<QueueKey, TKey> = {
  all: "dash.queue.all",
  solo: "dash.queue.solo",
  flex: "dash.queue.flex",
  normal: "queue.normal",
};
const NO_ACCOUNTS: readonly LinkedAccount[] = [];
const ROLES: readonly (Role | null)[] = [null, "top", "jungle", "mid", "adc", "support"];

interface Props {
  profile: PlayerProfile;
  catalog: Catalog | null;
  /** D'où vient le Riot ID (lu par les lecteurs d'écran). */
  source: string;
  onNavigate(tab: string): void;
  onSearch(id: RiotId): void;
  /** Ouvre le détail du patch (changements, rotation, serveur). */
  /** Ouvre le détail d'une partie. */
  onMatch(match: OpenMatch): void;
}

const FIRST: readonly MetricId[] = ["kda", "score", "kp", "csMin"];
const REST: readonly MetricId[] = ["dmgMin", "dmgShare", "goldMin", "visionMin"];
const AXIS: Record<string, TKey> = {
  combat: "dash.axis.combat",
  survival: "dash.axis.survival",
  vision: "dash.axis.vision",
  objectives: "dash.axis.objectives",
  farm: "dash.axis.farm",
};
const KIND: Record<string, TKey> = {
  penta: "dash.moment.penta",
  quadra: "dash.moment.quadra",
  triple: "dash.moment.triple",
  firstBlood: "dash.moment.firstBlood",
};
const one = numberFormat({ minimumFractionDigits: 1, maximumFractionDigits: 1 });
const day = dateFormat({ day: "numeric", month: "long" });
/** Cadres de la pellicule. */
const FRAMES = 8;

/** Mes amis en partie : le reste du temps, rien n'occupe l'écran. */
function LiveFriends({ catalog, onSearch, onNavigate }: Pick<Props, "catalog" | "onSearch" | "onNavigate">) {
  const { playing } = useFriendsWatch();
  const live = playing.flatMap(({ friend, game }) => liveSlide(game, friend.puuid, friend.riotId) ?? []);
  return (
    <>
      <p className="sr-only" aria-live="polite">
        {live.length > 0 ? t("friends.playingNames", { names: playing.map((p) => p.friend.riotId.gameName).join(", ") }) : ""}
      </p>
      {live.length > 0 && (
        <ul className="hm-live">
          {live.slice(0, 3).map((s) => (
            <li key={s.key}>
              <button
                type="button"
                aria-label={t("friends.watchFor", { name: `${s.friend!.gameName}#${s.friend!.tagLine}` })}
                onClick={() => {
                  onSearch(s.friend!);
                  onNavigate("scout");
                }}
              >
                <GameIcon src={championImage(catalog, s.lead.championId, "")} fallback={null} />
                <span>
                  <strong>{s.lead.name}</strong>
                  <small>
                    {t("dash.spot.live")}
                    <span className="sr-only">, {championName(catalog, s.lead.championId, "")}</span>
                  </small>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** Tableau de bord : l'historique déjà demandé, le profil, la méta, et la saison importée pour les champions et les rôles. */
export default function Dashboard({ profile, catalog, source: from, onNavigate, onSearch, onMatch }: Props) {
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
  const failed = history.status === "failed";

  const season = useSeasonStats(puuid, QUEUE_IDS[queue]);
  const seasonStart = season.stats?.import.seasonStart;

  const data = useMemo(() => {
    // La file se filtre sur les parties déjà chargées : changer de file ne coûte aucun appel.
    // La saison affichée en tête vaut pour tout l'écran : les parties d'avant n'y sont pas.
    const { inQueue, scanned, picked } = windowOf(ready?.matches ?? [], puuid, { queues: QUEUE_IDS[queue], role, seasonStart });
    return {
      count: picked.length,
      windowCount: inQueue.length,
      // Le filtre porte sur les dernières parties chargées, pas sur tout l'historique : jusqu'où on a regardé.
      scanned,
      roles: roleResults(inQueue, puuid),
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
  const fullChampions = role && shown ? seasonAt(shown, role) : shown;
  const reason = !full ? seasonReason(season) : shown && !fullChampions ? t("dash.source.roleForced") : "";
  const champions = fullChampions ? seasonChampions(fullChampions) : data.champions;

  const main = data.champions.top[0] ?? profile.topChampions[0];
  const region = regionLabel(account?.region);
  const year = seasonYear(season.stats?.import.seasonStart);
  // Période, file ou poste changés : les chiffres reviennent en fondu, les images restent.
  const filtered = `${queue}:${role}:${!!shown}`;
  const figuresFade = useFadeOnChange<HTMLElement>(filtered, ".figures");
  const seasonFade = useFadeOnChange<HTMLElement>(filtered, ".hm-cols");

  // La scène montre mon champion principal, ou celui de la partie survolée.
  const [peek, setPeek] = useState<MatchSummary | null>(null);
  const peeked = peek?.participants.find((p) => p.puuid === puuid);
  const star = peeked ?? main;
  // Le fond choisi remplace le champion principal ; le survol d'une partie garde la main.
  const [backdrop, setBackdrop] = useState<Backdrop | null>(readBackdrop);
  const [picking, setPicking] = useState(false);
  const picker = usePresence(picking);
  const onBackdrop = (next: Backdrop | null) => {
    setBackdrop(next);
    saveBackdrop(next);
  };
  const automatic = star ? centeredOf(catalog, star.championId, championName(null, star.championId, star.championName)) : null;
  useScene(backdrop && !peeked ? artOf(catalog, backdrop, "centered") : automatic, "wide", peeked ? 140 : 0);

  const flex = queue === "flex";
  const entry = flex ? profile.flex : profile.solo;
  const queueLabel = t(flex ? "profile.flex" : "profile.solo");
  const games = entry ? entryGames(entry) : 0;
  const all = [...champions.top, ...champions.rest];
  // Trop peu de dernières parties à ce poste ou dans cette file : la saison, elle, en a.
  const seasonal = data.tiles.length === 0 && fullChampions && fullChampions.games >= MIN_GAMES ? seasonFigures(fullChampions) : null;
  const lanes = shown ? seasonRoles(shown) : data.roles;
  const lanesTotal = Math.max(1, ...lanes.map((r) => r.games));
  // Les chiffres du haut portent toujours sur les dernières parties, combien, et sur combien de lues.
  const recent = recentSource(data.count, data.scanned);
  const source = championsLine(season, fullChampions, queue, recent);
  const masteryOf = (id: number, name: string) => {
    const m = mastery?.get(id);
    return m ? `${name} · ${t("dash.mastery", { level: m.level, points: count(m.points) })}` : name;
  };

  return (
    <>
      <section className="hm-stage" ref={figuresFade} aria-label={t("profile.player")}>
        <LiveFriends catalog={catalog} onSearch={onSearch} onNavigate={onNavigate} />
        <button type="button" className="hm-backdrop" aria-label={t("backdrop.title")} {...tip(t("backdrop.title"))} onClick={() => setPicking(true)}>
          <Icon name="picture" size={18} />
        </button>
        {picker.shown && (
          <BackdropPicker catalog={catalog} value={backdrop} start={main?.championId ?? null} closing={picker.closing} onPick={onBackdrop} onClose={() => setPicking(false)} />
        )}
        <div className="hm-who">
          <h1>
            <button
              type="button"
              aria-label={t("nav.openProfile", { name: `${profile.gameName}#${profile.tagLine}` })}
              onClick={() => {
                onSearch({ gameName: profile.gameName, tagLine: profile.tagLine });
                onNavigate("profile");
              }}
            >
              {profile.gameName}
            </button>
          </h1>
          <p className="hm-tag">
            <Facts of={[`#${profile.tagLine}`, region !== profile.tagLine && region]} />{" "}
            <span className="sr-only">{source && t("profile.level", { level: profile.summonerLevel, source: from })}</span>
          </p>
          <section className={`hm-rank ${entry ? `tier-${tierKey(entry.tier)}` : "unranked"}`} aria-label={entry ? queueLabel : t("rank.unrankedAria", { label: queueLabel })}>
            <TierGem tier={entry?.tier ?? null} />
            <p>
              <strong>
                {entry ? rankLabel(entry.tier, entry.division) : t("rank.unranked")}
                {entry && <b>{entry.lp} LP</b>}
              </strong>
              <small>
                <Facts of={entry ? [queueLabel, `${t("rank.wins", { n: entry.wins })} ${t("rank.losses", { n: entry.losses })}`, pct(winRate(entry.wins, games))] : [queueLabel, t("rank.noPlacement")]} />
              </small>
            </p>
          </section>
          {history.status === "failed" ? (
            <div className="hm-note">
              <p role="alert">{t("tiles.error")}</p>
              <button type="button" className="kb" onClick={history.reload}>
                {t("common.retry")}
              </button>
            </div>
          ) : !ready ? (
            <span className="skel hm-skel" aria-hidden="true" />
          ) : seasonal ? (
            <dl className="figures" aria-label={t("dash.source.seasonOption")}>
              {(
                [
                  ["dash.figure.games", count(seasonal.games)],
                  ["tierlist.col.winRate", pct(seasonal.winRate)],
                  ["tiles.kda", fmt("kda").value(seasonal.kda)],
                  ["tiles.short.csMin", fmt("csMin").value(seasonal.csMin)],
                ] as const
              ).map(([label, value]) => (
                <div key={label}>
                  <dt>{t(label)}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          ) : data.tiles.length === 0 ? (
            <p className="hm-note" role="status">
              {t("tiles.notEnough", { n: MIN_GAMES })}
            </p>
          ) : (
            <Figures tiles={data.tiles} ids={FIRST} />
          )}
        </div>

        <div className="hm-reel">
          <header>
            <h2 {...tip(ready ? recent : undefined)}>
              {t("home.me.lastGames")}
              {ready && <span className="sr-only"> : {recent}</span>}
            </h2>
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
            <button type="button" className="kb quiet" onClick={() => onNavigate("history")}>
              {t("scene.all")}
              <Icon name="chevronRight" size={13} />
            </button>
          </header>
          {failed ? (
            <p className="hm-note">{t("scene.noMatches")}</p>
          ) : !ready ? (
            <span className="skel hm-reel-skel" aria-hidden="true" />
          ) : data.matches.length === 0 ? (
            <p className="hm-note">{t("history.empty")}</p>
          ) : (
            <Reel
              matches={data.matches.slice(0, FRAMES)}
              puuid={puuid}
              scores={ready.scores}
              lp={lp && "points" in lp ? lp.points : []}
              lpGames={lp && "points" in lp ? lp.games : undefined}
              catalog={catalog}
              onPeek={setPeek}
              onOpen={(m) => onMatch({ match: m, puuid, scores: ready.scores.find((x) => x.matchId === m.matchId)?.players })}
            />
          )}
        </div>
      </section>

      <section className="hm-season" ref={seasonFade} aria-labelledby="hm-season">
        <header>
          <h2 id="hm-season">{shown && year !== null ? t("dash.season", { year }) : t("scene.yourChampions")}</h2>
          <div className="pills" role="group" aria-label={t("dash.source.label")}>
            <button type="button" aria-pressed={!!shown} disabled={!full} aria-describedby={reason ? "hm-why" : undefined} onClick={() => setWantSeason(true)}>
              {t("dash.source.seasonOption")}
            </button>
            <button type="button" aria-pressed={!shown} onClick={() => setWantSeason(false)}>
              {t("dash.source.recent")}
            </button>
          </div>
          <small role="status">{ready || (failed && fullChampions) ? source : failed ? t("scene.noMatches") : t("tiles.loading")}</small>
          {reason && <small id="hm-why">{reason}</small>}
        </header>
        {/* La saison importée se lit même sans les dernières parties. */}
        {(ready || (failed && fullChampions)) && (
          <div className="hm-cols">
            {/* Le ruban dit déjà qu'il n'y a aucune partie : pas deux fois la même phrase. */}
            {(all.length > 0 || data.matches.length > 0) && <div className="hm-champs">
              <ul className="hm-top" aria-label={t("dash.champions")}>
                {champions.top.map((c) => {
                  const name = championName(catalog, c.championId, c.championName);
                  return (
                    <li key={c.championId} {...tip(masteryOf(c.championId, name))}>
                      <Art src={centeredOf(catalog, c.championId, c.championName)} lazy />
                      <span>
                        <strong>{name}</strong>
                        <b>{pct(winRate(c.wins, c.games))}</b>
                        <small>
                          <Facts of={[`${t("rank.wins", { n: c.wins })} ${t("rank.losses", { n: c.losses })}`, `${one.format(c.avgKills)} / ${one.format(c.avgDeaths)} / ${one.format(c.avgAssists)}`]} />
                        </small>
                      </span>
                    </li>
                  );
                })}
              </ul>
              {all.length === 0 && <p className="hm-note">{t("history.filter.none")}</p>}
            </div>}
            <ul className="hm-lanes" aria-label={t("dash.lanes")} aria-description={shown ? seasonSource(shown, queue) : recentSource(data.windowCount, data.scanned)}>
              {lanes.map((r) => (
                <li key={r.role} className={r.games === 0 ? "none" : undefined}>
                  <RoleIcon role={r.role} />
                  <span>{ROLE_LABEL[r.role]}</span>
                  <i aria-hidden="true">
                    <i style={{ transform: `scaleX(${r.games / lanesTotal})` }} />
                  </i>
                  <b>{r.winRate === null ? "—" : pct(r.winRate)}</b>
                  <small>
                    {r.games > 0 && `${r.games} ${t(plural(r.games) ? "games.many" : "games.one")}`}
                  </small>
                </li>
              ))}
            </ul>
          </div>
        )}
        {ready && (
          <div className="hm-more">
              {data.tiles.length > 0 && <Figures tiles={data.tiles} ids={REST} />}
              {data.strong && <p className="hm-strong" {...tip(t("dash.strong.games", { n: data.strong.games }))}>{t("scene.strong", { axis: t(AXIS[data.strong.axis]!), n: data.strong.value })}</p>}
              {champions.rest.length > 0 && (
                <ul className="hm-rest">
                  {champions.rest.slice(0, 6).map((c) => {
                    const name = championName(catalog, c.championId, c.championName);
                    return (
                      <li key={c.championId} {...tip(masteryOf(c.championId, name))}>
                        <GameIcon src={championImage(catalog, c.championId, c.championName)} fallback={null} />
                        <span>{name}</span>
                        <b>{pct(winRate(c.wins, c.games))}</b>
                      </li>
                    );
                  })}
                </ul>
              )}
          </div>
        )}
        {data.moments.length > 0 && (
          <footer>
            <ul className="hm-moments" aria-label={t("dash.moments")}>
              {data.moments.slice(0, 3).map((m) => (
                <li key={`${m.matchId}-${m.kind}`}>
                  <GameIcon src={championImage(catalog, m.championId, m.championName)} fallback={null} />
                  <span>
                    <strong>
                      {t(KIND[m.kind]!)}
                      {m.count > 1 && ` ×${m.count}`}
                    </strong>
                    <small>
                      {championName(catalog, m.championId, m.championName)} · {queueName(m.queueId)} · {day.format(new Date(m.at))}
                    </small>
                  </span>
                </li>
              ))}
            </ul>
          </footer>
        )}
      </section>
    </>
  );
}
