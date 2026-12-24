import Info from "../page/Info";
import { tip } from "../../ui/Tips";
import CopyImage from "../CopyImage";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useBridge } from "../../bridge";
import { pct, ROLE_LABEL, toned } from "../../format";
import { QUEUE_IDS, QUEUE_KEYS, useFilters } from "../../filters";
import type { Catalog } from "../../generated/Catalog";
import type { PlayerProfile } from "../../generated/PlayerProfile";
import type { RiotId } from "../../generated/RiotId";
import type { Role } from "../../generated/Role";
import { t, type TKey, numberFormat } from "../../i18n";
import { championImage, championName, profileIconUrl, rankLabel, since, thousands } from "../../profile-format";
import GameIcon from "../GameIcon";
import Lens from "../lens/Lens";
import Art from "../home/dash/Art";
import { QUEUE_LABEL } from "../home/dash/Dashboard";
import { regionLabel, centeredOf } from "../home/dash/dash-data";
import { DashChampions, DashLanes } from "../home/dash/DashSide";
import { useProfileMastery } from "../home/dash/useMastery";
import type { OpenMatch } from "../match/match-data";
import RoleIcon from "../tierlist/RoleIcon";
import { championResults, recentMatches, roleResults } from "./dashboard-format";
import LpChart from "./LpChart";
import PingCard from "./PingCard";
import ProfileChampions from "./ProfileChampions";
import ProfileHistory from "./ProfileHistory";
import { playedWith, records, type RecordId } from "./profile-data";
import RankCard from "./RankCard";
import TileGrid from "./Tiles";
import { buildTiles, gamesOf, MIN_GAMES } from "./tiles-format";
import { useLp } from "./useLp";
import { usePlayerHistory } from "./usePlayerHistory";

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
  /** Mon propre profil : les écarts se lisent « vs ta moyenne ». */
  own: boolean;
  tab: ProfileTab;
  onTab(tab: ProfileTab): void;
  onSearch(id: RiotId): void;
  onMatch(match: OpenMatch): void;
}

/** Profil d'un joueur, disposé comme le tableau de bord : carte, historique, records et colonne de droite. */
export default function ProfileView({ profile, catalog, source, note, own, tab, onTab, onSearch, onMatch }: Props) {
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

  const data = useMemo(() => {
    // File et voie se filtrent sur les parties déjà chargées : aucun appel de plus.
    const ids: readonly number[] | null = QUEUE_IDS[queue];
    const inQueue = history.matches.filter((m) => ids === null || ids.includes(m.queueId));
    const byRole = role ? inQueue.filter((m) => m.participants.find((p) => p.puuid === puuid)?.role === role) : inQueue;
    const window = recentMatches(byRole, puuid);
    return {
      matches: byRole,
      window,
      tiles: buildTiles(gamesOf(window, puuid, history.scores)),
      champions: championResults(window, puuid),
      roles: roleResults(recentMatches(inQueue, puuid), puuid),
      together: playedWith(byRole, puuid),
      records: records(byRole, history.scores, puuid),
    };
  }, [history.matches, history.scores, puuid, queue, role]);

  const main = data.champions.top[0] ?? profile.topChampions[0];
  const first = history.loading && history.matches.length === 0;
  const counted = t("dash.countOne", { n: data.window.length });
  const games = data.window.length > 1 ? t("dash.count", { n: data.window.length }) : counted;
  // Les moyennes portent sur les dernières parties, parfois à cheval sur deux saisons : on le dit.
  const years = [...new Set(data.window.map((m) => new Date(m.gameCreation).getFullYear()))].sort();
  const from =
    years.length === 0
      ? games
      : `${games} · ${years.length === 1 ? t("dash.season", { year: years[0]! }) : t("profile.seasons", { from: years[0]!, to: years.at(-1)! })}`;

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

  return (
    <div className="pgrid swap" key={puuid}>
      <div className="pmain">
        <div className="pfilters">
          <div className="dpills" role="group" aria-label={t("history.filter.queue")}>
            {QUEUE_KEYS.map((q) => (
              <button key={q} type="button" aria-pressed={queue === q} onClick={() => setQueue(q)}>
                {t(QUEUE_LABEL[q])}
              </button>
            ))}
          </div>
          <span className="dash-count" role="status">
            {history.loading ? t("history.loading") : from}
          </span>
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
        <section className="dbox dhero" aria-label={t("profile.player")}>
          {main && <Art className="dbox-art" src={centeredOf(catalog, main.championId, championName(null, main.championId, main.championName))} />}
          <div className="dhero-id">
            <span className="dhero-av">
              {region && <span className="dhero-region">{regionLabel(region)}</span>}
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
            {/* Absente d'un serveur plus ancien : rien plutôt qu'une date fausse. */}
            {!!profile.fetchedAtMs && <small className="dhero-fresh">{t("profile.updated", { ago: since(profile.fetchedAtMs, Date.now()) })}</small>}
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
            {/* Sans écart sur aucune tuile, le libellé n'annoncerait rien. */}
            {data.tiles.some((x) => x.delta !== null) && <Info text={t(own ? "dash.vsAverage" : "profile.vsAverage")} />}
          </div>
          {first ? (
            <p className="dhero-note">{t("tiles.loading")}</p>
          ) : data.tiles.length === 0 ? (
            <p className="dhero-note" role="status">
              {t("tiles.notEnough", { n: MIN_GAMES })}
            </p>
          ) : (
            <TileGrid tiles={data.tiles} />
          )}
        </section>
        {tab === "champions" ? (
          <ProfileChampions
            puuid={puuid}
            matches={data.matches}
            scores={history.scores}
            seasonQueue={QUEUE_IDS[queue]?.length === 1 ? QUEUE_IDS[queue]![0]! : null}
            seasonAllowed={role === null && (queue === "all" || queue === "solo" || queue === "flex")}
            catalog={catalog}
            onOpen={(m) => onMatch({ match: m, puuid, scores: history.scores.find((x) => x.matchId === m.matchId)?.players })}
          />
        ) : (
          <div className="pcols">
            <ProfileHistory
              matches={data.matches}
              loaded={history.matches.length}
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
            <div className="pmid">
              <section className="dbox prec" aria-label={t("profile.records")}>
                <h2>{t("profile.records")}</h2>
                {data.records.length === 0 ? (
                  <p className="dbox-empty">{t("history.filter.none")}</p>
                ) : (
                  <ul>
                    {data.records.map((r) => (
                      <li key={r.id}>
                        <button
                          type="button"
                          onClick={() =>
                            onMatch({ match: r.match, puuid, scores: history.scores.find((x) => x.matchId === r.match.matchId)?.players })
                          }
                        >
                          <span>{t(RECORD[r.id])}</span>
                          <strong className="mono">{r.id === "damage" ? thousands(r.value) : one.format(r.value)}</strong>
                          <small>{since(r.match.gameCreation, Date.now())}</small>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
              <section className="dbox plp" aria-label={t("profile.lpAria")}>
                <h2>{t("profile.lpTitle")}</h2>
                {lp !== null && "error" in lp ? <p className="lp-empty">{lp.error}</p> : points && <LpChart points={points} />}
              </section>
            </div>
          </div>
        )}
      </div>
      <div className="pside">
        <RankCard label={t("profile.solo")} entry={profile.solo} index={0} />
        <RankCard label={t("profile.flex")} entry={profile.flex} index={1} />
        <DashChampions {...data.champions} source={games} catalog={catalog} mastery={mastery} onAll={() => onTab("champions")} />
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
        <DashLanes roles={data.roles} source={games} />
        <PingCard matches={data.matches} puuid={puuid} />
        {note}
      </div>
    </div>
  );
}
