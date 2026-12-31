// « En direct » : les dix joueurs de la partie, leur rang et, à la demande, leurs dernières parties.
import { useState } from "react";
import { useActiveAccount } from "../account";
import { useBridge } from "../bridge";
import Icon from "../components/Icon";
import GameIcon from "../components/GameIcon";
import { Items, ScoreRing, SpellsRunes } from "../components/match/parts";
import { BLUE, RED, bansOf, clock, points, team } from "../components/live/live-format";
import { rankTags, recentOf, teamAverage, type Game, type Recent, type Tag } from "../components/live/scout-data";
import { useLiveBoard } from "../components/live/useLiveBoard";
import { useLiveGame } from "../components/live/useLiveGame";
import EmptyBox from "../components/page/EmptyBox";
import RoleIcon from "../components/tierlist/RoleIcon";
import { count, pct0, ROLE_BUTTONS } from "../format";
import { numberFormat } from "../i18n";
import type { Catalog } from "../generated/Catalog";
import type { LiveBoardSeat } from "../generated/LiveBoardSeat";
import type { LiveDetails } from "../generated/LiveDetails";
import type { LiveParticipant } from "../generated/LiveParticipant";
import type { RiotId } from "../generated/RiotId";
import { t } from "../i18n";
import { championImage, championName, ladderLabel, profileErrorText, queueName, rankLabel, tierKey, winRate } from "../profile-format";
import { useScene } from "../scene/store";
import type { TabProps } from "../tabs";
import { tip } from "../ui/Tips";
import { LiveSkeleton } from "./Skeletons";

const one = numberFormat({ maximumFractionDigits: 1 });
const thousands = (value: number) => `${one.format(value / 1000)} k`;

const tagText = (tag: Tag) => t(`scout.${tag.key}`, { n: tag.n ?? 0 });

function Tags({ of }: { of: Tag[] }) {
  return (
    <>
      {of.map((tag) => (
        <span key={tag.key} className={tag.good ? "sc-tag good" : "sc-tag bad"}>
          {tagText(tag)}
        </span>
      ))}
    </>
  );
}

type Asked = { status: "loading" } | { status: "failed"; err: unknown } | { status: "ready"; recent: Recent };

/** Une partie passée, complète : sorts, runes, KDA, objets, sbires, or, dégâts, note. */
function GameLine({ game, catalog }: { game: Game; catalog: Catalog | null }) {
  const { me } = game;
  const champion = championName(catalog, me.championId, me.championName);
  const result = t(me.win ? "friends.win" : "friends.loss");
  const minutes = Math.max(1, game.durationS / 60);
  const kda = me.deaths === 0 ? "∞" : one.format((me.kills + me.assists) / me.deaths);
  return (
    <li className={me.win ? "win" : "loss"}>
      <span className="sc-face" {...tip(champion)}>
        <GameIcon src={championImage(catalog, me.championId, me.championName)} fallback={<span className="sc-noimg" />} />
        <span className="sr-only">{champion}</span>
      </span>
      <SpellsRunes p={me} catalog={catalog} />
      <span className="sc-kda">
        <strong>
          {me.kills}/{me.deaths}/{me.assists}
        </strong>
        <small>{t("scout.kda", { kda })}</small>
      </span>
      <Items items={me.items} catalog={catalog} />
      <span className="sc-num">
        <span>{t("scout.cs", { cs: count(me.cs), per: one.format(me.cs / minutes) })}</span>
        <span>
          {t("scout.gold", { gold: thousands(me.gold) })} · {t("scout.damage", { damage: thousands(me.damage) })}
        </span>
      </span>
      <span className="sc-num">
        <strong>{result}</strong>
        <span>
          {queueName(game.queueId)} · {clock(game.durationS)}
        </span>
      </span>
      {game.score ? <ScoreRing score={game.score} size={30} /> : <span />}
    </li>
  );
}

interface RowProps {
  p: LiveParticipant;
  /** Ses chiffres en direct, dans ma propre partie. */
  now: LiveBoardSeat | undefined;
  me: boolean;
  details: LiveDetails | null;
  catalog: Catalog | null;
  onOpen(id: RiotId): void;
}

function Row({ p, now, me, details, catalog, onOpen }: RowProps) {
  const bridge = useBridge();
  const [open, setOpen] = useState(false);
  const [asked, setAsked] = useState<Asked | null>(null);
  // Rien sur un joueur masqué ni un bot, quoi que dise le serveur.
  const id = !p.bot && p.puuid ? (p.riotId ?? null) : null;
  const d = id ? details?.players.find((x) => x.puuid === p.puuid) : undefined;
  const ranked = d?.solo ?? d?.flex;
  const games = ranked ? ranked.wins + ranked.losses : 0;
  const recent = asked?.status === "ready" ? asked.recent : null;
  const champion = championName(catalog, p.championId, "");
  const shown = p.bot ? t("live.bot") : (p.riotId?.gameName ?? t("live.hidden"));
  const name = id ? `${id.gameName}#${id.tagLine}` : shown;

  // Une seule demande par joueur, au clic : le serveur n'est pas sollicité d'avance.
  const read = () => {
    setAsked({ status: "loading" });
    bridge
      .getHistory(p.puuid, 0, null)
      .then((page) => setAsked({ status: "ready", recent: recentOf(page.matches, p, page.scores ?? []) }))
      .catch((err: unknown) => {
        console.error("get_history", err);
        setAsked({ status: "failed", err });
      });
  };
  const toggle = () => {
    if (!open && (!asked || asked.status === "failed")) read();
    setOpen(!open);
  };

  return (
    <li className={me ? "sc-row me" : "sc-row"}>
      <div className="sc-main">
        <span className="sc-champ" {...tip(champion)}>
          <GameIcon src={championImage(catalog, p.championId, "")} fallback={<span className="sc-noimg" />} />
          <span className="sr-only">{champion}</span>
        </span>
        <span className="sc-kit">
          {[p.spell1Id, p.spell2Id].map((spell, i) => (
            <span key={i} {...tip(catalog?.spellNames[spell] ?? t("live.unknownSpell"))}>
              <GameIcon src={catalog?.spellIcons?.[spell]} fallback={<span className="sc-noimg" />} />
            </span>
          ))}
          {[p.keystoneId, p.subStyle].map((rune, i) => (
            <span key={i} {...tip((rune && catalog?.runeNames?.[rune]) || "")}>
              <GameIcon src={rune ? catalog?.runeIcons?.[rune] : undefined} fallback={<span className="sc-noimg" />} />
            </span>
          ))}
        </span>
        <span className="sc-who">
          <span className="sc-name">
            {p.role && <RoleIcon role={p.role} />}
            {id ? (
              <button type="button" aria-label={t("live.open", { name })} onClick={() => onOpen(id)}>
                {shown}
              </button>
            ) : (
              <span>{shown}</span>
            )}
          </span>
          <small>{champion}{d?.mastery?.points ? ` · ${t("live.mastery", { points: points(d.mastery.points) })}` : ""}</small>
        </span>
        <span className="sc-rank">
          {ranked ? (
            <>
              <strong className={`tier-${tierKey(ranked.tier)}`}>
                {rankLabel(ranked.tier, ranked.division)} · {ranked.lp} LP
              </strong>
              {games > 0 && <small>{t("live.winRate", { rate: pct0(winRate(ranked.wins, games)), games })}</small>}
            </>
          ) : (
            d && <small>{t("live.unranked")}</small>
          )}
        </span>
        <span className="sc-tags">
          <Tags of={[...rankTags(d), ...(recent?.tags ?? [])]} />
        </span>
        {id ? (
          <button type="button" className="sc-more" aria-expanded={open} aria-label={t("scout.recentFor", { name })} {...tip(t("scout.recent"))} onClick={toggle}>
            <Icon name="chevronDown" size={16} />
          </button>
        ) : (
          <span />
        )}
      </div>
      {now && (
        <div className="sc-now">
          <strong>{t("scout.level", { n: now.level })}</strong>
          <strong>
            {now.kills}/{now.deaths}/{now.assists}
          </strong>
          <span>{t("scout.csNow", { cs: count(now.cs) })}</span>
          <Items items={now.items} catalog={catalog} />
        </div>
      )}
      {open && (
        <div className="sc-recent">
          {asked?.status === "loading" && <span role="status">{t("history.loading")}</span>}
          {asked?.status === "failed" && (
            <>
              <span role="alert">{profileErrorText(asked.err)}</span>
              <button type="button" className="seg" onClick={read}>
                {t("common.retry")}
              </button>
            </>
          )}
          {recent && recent.games.length === 0 && <span>{t("scout.noGames")}</span>}
          {recent && recent.games.length > 0 && (
            <>
              <p>
                <strong>{t("scout.record", { wins: recent.wins, losses: recent.games.length - recent.wins })}</strong>
                {recent.champion.wins + recent.champion.losses > 0 && ` · ${t("scout.onChampion", { wins: recent.champion.wins, losses: recent.champion.losses })}`}
              </p>
              <ul aria-label={t("scout.recent")}>
                {recent.games.map((g) => (
                  <GameLine key={g.id} game={g} catalog={catalog} />
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </li>
  );
}

export default function Scout({ player, catalog, onSearch, onNavigate, onSettings }: TabProps) {
  const puuid = player.status === "ready" || player.status === "loading" ? player.profile?.puuid : undefined;
  const mine = player.me?.riotId;
  const account = useActiveAccount().riotId ?? mine;
  const same = (id: RiotId) => account?.gameName.toLowerCase() === id.gameName.toLowerCase() && account.tagLine.toLowerCase() === id.tagLine.toLowerCase();
  const other = !!player.friend && !same(player.friend);
  const { load, details, refresh } = useLiveGame(puuid, !other);
  useScene(null, "veil");
  const board = useLiveBoard(!other && load.status === "ready" ? load.game : undefined);

  const open = (id: RiotId) => {
    onSearch(id);
    onNavigate("profile");
  };

  if (puuid && load.status === "ready") {
    const { game } = load;
    const own = game.participants.find((p) => p.puuid === puuid)?.teamId ?? BLUE;
    const teams = [BLUE, RED].map((teamId) => {
      const players = team(game.participants, teamId);
      const order = (p: LiveParticipant) => ROLE_BUTTONS.findIndex((r) => r.role === p.role);
      if (players.every((p) => p.role)) players.sort((a, b) => order(a) - order(b));
      return { teamId, players, average: teamAverage(players, details), bans: bansOf(game.bans, teamId) };
    });
    const [blue, red] = [teams[0]!, teams[1]!];
    const compare = (label: string, a: number | undefined, b: number | undefined, show: (value: number) => string) =>
      a !== undefined &&
      b !== undefined && (
        <div className="sc-compare">
          <strong>{show(a)}</strong>
          <span>
            <small>{label}</small>
            <span className="sc-bar" aria-hidden="true">
              <i style={{ flexGrow: a }} />
              <i style={{ flexGrow: b }} />
            </span>
          </span>
          <strong>{show(b)}</strong>
        </div>
      );
    return (
      <main className="sc" aria-label={t("tab.scout")}>
        <header className="sc-head">
          <h1>{t("tab.scout")}</h1>
          <span>
            {queueName(game.queueId)} · {clock(game.lengthS)}
          </span>
          {load.stale && <span role="status">{t("live.refreshFailed")}</span>}
        </header>
        <div className="sc-summary">
          {compare(t("scout.avgRank"), blue.average?.ladder, red.average?.ladder, ladderLabel)}
          {compare(t("scout.avgWinRate"), blue.average?.winRate, red.average?.winRate, pct0)}
        </div>
        <div className="sc-teams">
          {teams.map(({ teamId, players, bans }) => {
            const label = t(teamId === BLUE ? "scout.blue" : "scout.red");
            return (
              <section key={teamId} className={teamId === BLUE ? "sc-team blue" : "sc-team red"} aria-label={label}>
                <header>
                  <h2>
                    {label}
                    {teamId === own && !other && <small> · {t("scout.mine")}</small>}
                  </h2>
                  {board.size > 0 && <strong className="sc-kills">{t("scout.kills", { n: players.reduce((sum, p) => sum + (board.get(`${teamId}-${p.championId}`)?.kills ?? 0), 0) })}</strong>}
                  {bans.length > 0 && (
                    <span className="sc-bans" role="group" aria-label={t("scout.bans")}>
                      <small>{t("scout.bans")}</small>
                      {bans.map((b) => (
                        <span key={b.pickTurn} {...tip(championName(catalog, b.championId, ""))}>
                          <GameIcon src={championImage(catalog, b.championId, "")} fallback={<span className="sc-noimg" />} />
                          <span className="sr-only">{championName(catalog, b.championId, "")}</span>
                        </span>
                      ))}
                    </span>
                  )}
                </header>
                <ul aria-label={label}>
                  {players.map((p, i) => (
                    <Row key={`${game.gameId}-${p.puuid || i}`} p={p} me={p.puuid === puuid} now={board.get(`${teamId}-${p.championId}`)} details={details} catalog={catalog} onOpen={open} />
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      </main>
    );
  }

  let body;
  if (player.status === "no_id") {
    body = (
      <EmptyBox pulse>
        <p>{t("live.noId")}</p>
        <button type="button" className="seg wide" onClick={() => onSettings("accounts")}>
          {t("common.openSettings")}
        </button>
      </EmptyBox>
    );
  } else if (player.status === "error") {
    body = (
      <EmptyBox>
        <p role="alert">{player.error}</p>
        <button type="button" className="seg wide" onClick={player.reload}>
          {t("common.retry")}
        </button>
      </EmptyBox>
    );
  } else if (puuid && load.status === "none") {
    body = (
      <EmptyBox>
        <p>{t("live.notInGame")}</p>
      </EmptyBox>
    );
  } else if (puuid && load.status === "failed") {
    body = (
      <EmptyBox>
        <p role="alert">{profileErrorText(load.err)}</p>
        <button type="button" className="seg wide" onClick={() => refresh(puuid, false)}>
          {t("common.retry")}
        </button>
      </EmptyBox>
    );
  } else body = <LiveSkeleton label={t("history.loading")} />;

  return (
    <main className="sc" aria-label={t("tab.scout")}>
      <header className="sc-head">
        <h1>{t("tab.scout")}</h1>
      </header>
      {body}
    </main>
  );
}
