// Colonne de droite : rang, dernières parties, champions, rôles.
import Icon from "../../Icon";
import RoleIcon from "../../tierlist/RoleIcon";
import { ROLE_LABEL, pct } from "../../../format";
import type { Catalog } from "../../../generated/Catalog";
import type { LpPoint } from "../../../generated/LpPoint";
import type { MatchScores } from "../../../generated/MatchScores";
import type { MatchSummary } from "../../../generated/MatchSummary";
import type { PlayerProfile } from "../../../generated/PlayerProfile";
import { t } from "../../../i18n";
import { championImage, championName, duration, entryGames, kdaRatio, queueName, rankLabel, since, tierKey, winRate } from "../../../profile-format";
import GameIcon from "../../GameIcon";
import type { ChampionResult, RoleResult } from "../../profile/dashboard-format";
import { TierGem } from "../../profile/RankCard";
import { scoreOf } from "../../profile/score-format";
import { lpDelta } from "./dash-data";
import { lastSlide } from "./live-slot";

/** Rang de la file choisie (Flex), sinon solo/duo ; ouvre le profil complet (courbe de LP). */
export function DashRank({ profile, flex, onOpen }: { profile: PlayerProfile; flex: boolean; onOpen(): void }) {
  const entry = flex ? profile.flex : profile.solo;
  const label = t(flex ? "profile.flex" : "profile.solo");
  const games = entry ? entryGames(entry) : 0;
  return (
    <section className={`dbox drank ${entry ? `tier-${tierKey(entry.tier)}` : "unranked"}`} aria-label={entry ? label : t("rank.unrankedAria", { label })}>
      <p className="dsmall">{label}</p>
      <h2>{entry ? rankLabel(entry.tier, entry.division) : t("rank.unranked")}</h2>
      {entry ? (
        <p>
          <strong>{entry.lp} LP</strong>
          <span className="dsmall">
            {t("rank.wins", { n: entry.wins })} - {t("rank.losses", { n: entry.losses })} ({pct(winRate(entry.wins, games))})
          </span>
        </p>
      ) : (
        <p className="dsmall">{t("rank.noPlacement")}</p>
      )}
      <TierGem tier={entry?.tier ?? null} />
      <button type="button" className="drank-open" aria-label={t("dash.rank.open")} title={t("dash.rank.open")} onClick={onOpen} />
    </section>
  );
}

/** Nom court dans la colonne étroite : « Solo/Duo », « Flex ». */
const shortQueue = (id: number) => (id === 420 ? t("dash.queue.soloDuo") : id === 440 ? t("dash.queue.flex") : queueName(id));
const ordinal = (n: number) => t(n === 1 ? "dash.rank.first" : "dash.rank.nth", { n });
const scoreTone = (points: number) => (points >= 90 ? "top" : points >= 80 ? "high" : points >= 50 ? "mid" : "low");

interface MatchesProps {
  matches: MatchSummary[];
  scores: MatchScores[];
  puuid: string;
  lp: readonly LpPoint[];
  catalog: Catalog | null;
  onOpen(): void;
}

export function DashMatches({ matches, scores, puuid, lp, catalog, onOpen }: MatchesProps) {
  const now = Date.now();
  return (
    <>
      <div className="dmatch-col">
      <ul className="dmatches" aria-label={t("home.me.lastGames")}>
        {matches.slice(0, 6).map((m) => {
          const p = m.participants.find((x) => x.puuid === puuid);
          if (!p) return null;
          const score = scoreOf(scores, m.matchId, puuid);
          const delta = lpDelta(m, puuid, lp);
          const foe = lastSlide(m, puuid)?.foe;
          return (
            <li key={m.matchId}>
              <button type="button" className={`dmatch ${p.win ? "win" : "loss"}`} onClick={onOpen}>
                <span className="dmatch-when">
                  <span>
                    {delta === null ? (
                      <strong>{duration(m.durationS)}</strong>
                    ) : (
                      <strong className={delta < 0 ? "lp-down" : "lp-up"}>
                        {delta > 0 ? "+" : "−"}
                        {Math.abs(delta)} LP
                      </strong>
                    )}{" "}
                    <small>{since(m.gameCreation + m.durationS * 1000, now)}</small>
                  </span>
                  <span>{shortQueue(m.queueId)}</span>
                  <span className="sr-only">
                    , {t(p.win ? "home.res.win" : "home.res.loss")}, {championName(catalog, p.championId, p.championName)},
                  </span>
                </span>
                <span className="dmatch-art">
                  <span className="dmatch-me">
                    <GameIcon src={championImage(catalog, p.championId, p.championName)} fallback={<span className="dnoimg" />} />
                    {p.role && (
                      <span className="dmatch-role">
                        <RoleIcon role={p.role} />
                        <span className="sr-only">{ROLE_LABEL[p.role]}</span>
                      </span>
                    )}
                  </span>
                  {foe && (
                    <span className="dmatch-foe" aria-hidden="true">
                      <GameIcon src={championImage(catalog, foe.championId, foe.championName)} fallback={<span className="dnoimg" />} />
                      {foe.role && (
                        <span className="dmatch-role">
                          <RoleIcon role={foe.role} />
                        </span>
                      )}
                    </span>
                  )}
                </span>
                <span className="dmatch-kda">
                  <strong>
                    {p.kills} / <em>{p.deaths}</em> / {p.assists}
                  </strong>
                  <small>
                    <b>{kdaRatio(p.kills, p.deaths, p.assists)}</b> KDA
                  </small>
                </span>
                {score && (
                  <span className="dscore">
                    <span aria-hidden="true">
                      <strong>{score.points}</strong>
                      <small>{score.badge ? t(score.badge === "mvp" ? "score.mvp" : "score.ace") : ordinal(score.rank)}</small>
                    </span>
                    <span className="sr-only">{t("score.label", { n: score.points })}</span>
                    <svg className={`donut ${scoreTone(score.points)}`} viewBox="0 0 24 24" aria-hidden="true">
                      <circle cx="12" cy="12" r="9.5" className="track" />
                      <circle cx="12" cy="12" r="9.5" pathLength="100" strokeDasharray={`${score.points} 100`} transform="rotate(-90 12 12)" />
                    </svg>
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
      {matches.length === 0 && <p className="dbox-empty dbox">{t("history.empty")}</p>}
      <button type="button" className="dmore" aria-label={t("dash.history")} title={t("dash.history")} onClick={onOpen}>
        <Icon name="more" size={14} />
      </button>
      </div>
    </>
  );
}

const one = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

interface ChampionsProps {
  top: ChampionResult[];
  rest: ChampionResult[];
  /** D'où viennent les chiffres (saison ou dernières parties) et où en est l'import. */
  source: string;
  catalog: Catalog | null;
  onAll(): void;
}

export function DashChampions({ top, rest, source, catalog, onAll }: ChampionsProps) {
  // Podium : le plus joué au milieu.
  const podium = [top[1], top[0], top[2]];
  return (
    <section className="dbox dperf" aria-labelledby="dash-perf" title={source}>
      <h2 id="dash-perf">
        <Icon name="champion" size={14} /> {t("dash.champions")}
      </h2>
      <p className="sr-only">
        {source}
      </p>
      {top.length === 0 ? (
        <p className="dbox-empty">{t("history.empty")}</p>
      ) : (
        <>
          <div className="dpodium">
            {podium.map((c, i) =>
              c ? (
                <div key={c.championId} className={i === 1 ? "first" : ""}>
                  <GameIcon src={championImage(catalog, c.championId, c.championName)} fallback={<span className="dnoimg" />} />
                  <span>{championName(catalog, c.championId, c.championName)}</span>
                  <strong>
                    {t("rank.wins", { n: c.wins })} - {t("rank.losses", { n: c.losses })}
                  </strong>
                  <small>
                    {one.format(c.avgKills)}/{one.format(c.avgDeaths)}/{one.format(c.avgAssists)}
                  </small>
                </div>
              ) : (
                <div key={i} />
              ),
            )}
          </div>
          <div className="dminis">
            {rest.slice(0, 5).map((c) => (
              <span key={c.championId} title={championName(catalog, c.championId, c.championName)}>
                <GameIcon src={championImage(catalog, c.championId, c.championName)} fallback={<span className="dnoimg" />} />
              </span>
            ))}
            <button type="button" onClick={onAll} aria-label={t("dash.champions.all")}>
              {t("dash.champions.allShort")}
            </button>
          </div>
        </>
      )}
    </section>
  );
}

export function DashLanes({ roles, source }: { roles: RoleResult[]; source: string }) {
  return (
    <section className="dlanes-box" aria-label={t("dash.lanes")} title={source}>
      <ul className="dlanes">
        {roles.map((r) => (
          <li key={r.role}>
            <RoleIcon role={r.role} />
            <span className="sr-only">{ROLE_LABEL[r.role]}</span>
            <strong>{r.winRate === null ? "—" : pct(r.winRate)}</strong>
            <small>
              {r.games} {t(r.games > 1 ? "games.many" : "games.one")}
            </small>
          </li>
        ))}
      </ul>
      <p className="sr-only">{source}</p>
    </section>
  );
}
