import Icon from "../components/Icon";
import GameIcon from "../components/GameIcon";
import RoleIcon from "../components/tierlist/RoleIcon";
import EmptyBox from "../components/page/EmptyBox";
import PageHead from "../components/page/PageHead";
import PlayerNoteBox from "../components/notes/PlayerNoteBox";
import PlayerRead from "../components/live/PlayerRead";
import type { LiveTags } from "../generated/LiveTags";
import { useCallback, useEffect, useRef, useState } from "react";
import { useBridge } from "../bridge";
import { BLUE, RED, bansOf, clock, rankText, team } from "../components/live/live-format";
import type { Catalog } from "../generated/Catalog";
import type { LiveDetails } from "../generated/LiveDetails";
import type { LiveGame } from "../generated/LiveGame";
import type { LiveParticipant } from "../generated/LiveParticipant";
import { count, ROLE_BUTTONS, ROLE_LABEL } from "../format";
import { t } from "../i18n";
import { championImage, championName, profileErrorText, queueName } from "../profile-format";
import { isTransient, useRetry } from "../retry";
import type { TabProps } from "../tabs";
import RecentChampions from "./RecentChampions";
import { LiveSkeleton } from "./Skeletons";
import { watchWindow } from "../window-visible";

/** Actualisation automatique tant que l'écran est visible. */
export const REFRESH_MS = 30_000;

type Load =
  | { status: "loading" }
  | { status: "none" }
  | { status: "failed"; err: unknown }
  | { status: "ready"; game: LiveGame; details: LiveDetails | null; stale?: boolean };

function Player({ p, details, tags, catalog, onOpen }: { p: LiveParticipant; details: LiveDetails | null; tags: LiveTags | null; catalog: Catalog | null; onOpen(p: LiveParticipant): void }) {
  const champ = championName(catalog, p.championId, "");
  const img = championImage(catalog, p.championId, "");
  const d = details?.players.find((x) => x.puuid === p.puuid);
  // Rien sur un joueur masqué ni un bot, quoi que dise le serveur.
  const read = !p.bot && p.riotId && p.puuid ? tags?.players.find((x) => x.puuid === p.puuid) : undefined;
  const spells = [p.spell1Id, p.spell2Id].map((id) => catalog?.spellNames[id] ?? t("live.unknownSpell")).join(" / ");
  const name = p.riotId ? `${p.riotId.gameName}#${p.riotId.tagLine}` : null;
  return (
    <li className="live-player">
      <GameIcon src={img || undefined} fallback={<span className="tl-noimg" aria-hidden="true" />} />
      <span className="live-id">
        <strong>{champ}</strong>
        {p.role && (
          <span className="live-role">
            <RoleIcon role={p.role} />
            {t("live.role", { role: ROLE_LABEL[p.role] })}
          </span>
        )}
        {p.bot ? (
          <span className="muted">{t("live.bot")}</span>
        ) : name ? (
          <button type="button" className="tl-sort" aria-label={t("live.open", { name })} onClick={() => onOpen(p)}>
            {name}
          </button>
        ) : (
          <span className="muted">{t("live.hidden")}</span>
        )}
        <span className="muted live-spells">{spells}</span>
        {/* Jamais sur un bot ni un joueur masqué (sans Riot ID) : pas de dé-anonymisation. */}
        {read && <PlayerRead read={read} champion={champ} />}
        {!p.bot && p.riotId && p.puuid && <PlayerNoteBox key={p.puuid} puuid={p.puuid} riotId={p.riotId} />}
      </span>
      {!p.bot && (
        <span className="live-rank mono">
          {/* « Non classé » seulement si le serveur a bien répondu, sans partiel, avec ce joueur et sans rang. */}
          {d?.solo ? rankText(d.solo) : d && !details?.partial ? t("account.unranked") : "\u2014"}
          {d?.mastery && (
            <span className="muted">
              {t("live.mastery", { level: d.mastery.level, points: count(d.mastery.points) })}
            </span>
          )}
        </span>
      )}
    </li>
  );
}

function Team({ id, game, details, tags, catalog, onOpen }: { id: number; game: LiveGame; details: LiveDetails | null; tags: LiveTags | null; catalog: Catalog | null; onOpen(p: LiveParticipant): void }) {
  const label = id === BLUE ? t("match.blueTeam") : t("match.redTeam");
  const bans = bansOf(game.bans, id);
  const rank = (p: LiveParticipant) => ROLE_BUTTONS.findIndex((r) => r.role === p.role);
  const players = team(game.participants, id);
  // Rangés par voie seulement quand les cinq en ont une.
  if (players.every((p) => p.role)) players.sort((a, b) => rank(a) - rank(b));
  return (
    <section className={`card live-team ${id === BLUE ? "blue" : "red"}`} aria-label={label}>
      <h2 className="label">{label}</h2>
      <ul className="live-list">
        {players.map((p) => (
          <Player key={p.puuid} p={p} details={details} tags={tags} catalog={catalog} onOpen={onOpen} />
        ))}
      </ul>
      {bans.length > 0 && (
        <p className="muted live-bans">
          {t("live.bans")} {bans.map((b) => championName(catalog, b.championId, "")).join(", ")}
        </p>
      )}
    </section>
  );
}

/** Partie en cours du joueur affiché : consultation seulement, aucun overlay. */
export default function Live({ player, catalog, onSearch, onNavigate, onSettings, onChampion }: TabProps) {
  const bridge = useBridge();
  const puuid = player.status === "ready" ? player.profile?.puuid : undefined;
  const [load, setLoad] = useState<Load>({ status: "loading" });
  // Étiquettes : un plus, lu à part ; un échec garde les précédentes.
  const [tags, setTags] = useState<LiveTags | null>(null);
  // Numéro de la requête en cours : une réponse plus ancienne que la dernière est ignorée.
  const seq = useRef(0);
  const refresh = useCallback(
    (who: string, quiet: boolean) => {
      const mine = ++seq.current;
      if (!quiet) setLoad({ status: "loading" });
      bridge
        .getLiveGame(who)
        .then(async (game) => {
          // Les détails (rang, maîtrise) peuvent manquer sans gâcher la partie : mention « incomplètes ».
          const details = await bridge.getLivePlayers(who).catch((err: unknown) => {
            console.error("get_live_players", err);
            return null;
          });
          if (mine !== seq.current) return;
          bridge.getLiveTags(who).then(
            (found) => mine === seq.current && setTags(found),
            (err: unknown) => err !== "not_found" && console.error("get_live_tags", err),
          );
          // Détails manqués : ceux de la même partie restent à l'écran.
          setLoad((prev) => ({ status: "ready", game, details: details ?? (prev.status === "ready" && prev.game.gameId === game.gameId ? prev.details : null) }));
        })
        .catch((err: unknown) => {
          if (mine !== seq.current) return;
          if (err === "not_found") return setLoad({ status: "none" });
          console.error("get_live_game", err);
          // Actualisation discrète qui échoue : la partie déjà affichée reste, avec une mention.
          setLoad((prev) => (quiet && prev.status === "ready" ? { ...prev, stale: true } : { status: "failed", err }));
        });
    },
    [bridge],
  );
  useEffect(() => {
    if (!puuid) return;
    refresh(puuid, false);
    const view = watchWindow(bridge);
    const timer = setInterval(() => {
      if (view.shown()) refresh(puuid, true);
    }, REFRESH_MS);
    return () => {
      view.stop();
      clearInterval(timer);
      seq.current++;
    };
  }, [bridge, puuid, refresh]);

  // Panne passagère : redemandée toute seule, sans effacer l'erreur affichée.
  const [tick] = useRetry(load.status === "failed" ? (isTransient(load.err) ? "transient" : "done") : load.status === "loading" ? "pending" : "done");
  useEffect(() => {
    if (tick && puuid) refresh(puuid, true);
  }, [tick]);

  const open = (p: LiveParticipant) => {
    if (!p.riotId) return;
    onSearch(p.riotId);
    onNavigate("profile");
  };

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
  } else if (!puuid || load.status === "loading") {
    body = (
      <LiveSkeleton label={t("live.loading")} />
    );
  } else if (load.status === "none") {
    body = (
      <>
        <EmptyBox>
          <p role="status">{t("live.notInGame")}</p>
        </EmptyBox>
        <RecentChampions champions={player.profile?.topChampions} catalog={catalog} onChampion={onChampion} />
      </>
    );
  } else if (load.status === "failed") {
    body = (
      <EmptyBox>
        <p role="alert">{load.err === "unreachable" ? t("live.unreachable") : profileErrorText(load.err)}</p>
        <button type="button" className="seg wide" onClick={() => puuid && refresh(puuid, false)}>
          {t("common.retry")}
        </button>
      </EmptyBox>
    );
  } else {
    const { game, details } = load;
    const read = tags?.gameId === game.gameId ? tags : null;
    body = (
      <>
        <p className="page-note">
          <strong>
            {queueName(game.queueId)} {"\u00b7"} {clock(game.lengthS)}
          </strong>
        </p>
        {load.stale && (
          <p role="status" className="muted">
            {t("live.refreshFailed")}
          </p>
        )}
        {(!details || details.partial) && (
          <p role="status" className="page-warn">
            {t("live.partial")}
          </p>
        )}
        {game.participants.some((p) => p.role) && <p className="muted live-guess">{t("live.roleGuess")}</p>}
        <div className="live-teams">
          <Team id={BLUE} game={game} details={details} tags={read} catalog={catalog} onOpen={open} />
          <Team id={RED} game={game} details={details} tags={read} catalog={catalog} onOpen={open} />
        </div>
      </>
    );
  }
  return (
    <main className="page live" aria-label={t("live.title")}>
      <PageHead icon={<Icon name="live" size={22} />} title={t("live.title")} subtitle={t("page.live.sub")} />
      {body}
    </main>
  );
}
