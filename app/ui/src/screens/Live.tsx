import Icon from "../components/Icon";
import { ownProfile } from "../player";
import EmptyBox from "../components/page/EmptyBox";
import PageHead from "../components/page/PageHead";
import PlayerNoteBox from "../components/notes/PlayerNoteBox";
import PlayerCard, { Versus, type Side } from "../components/live/PlayerCard";
import { portraitOf } from "../components/home/dash/dash-data";
import { rankLabel } from "../profile-format";
import type { LiveTags } from "../generated/LiveTags";
import { useCallback, useEffect, useRef, useState } from "react";
import { useBridge } from "../bridge";
import { BLUE, RED, bansOf, clock, rankText, team } from "../components/live/live-format";
import type { Catalog } from "../generated/Catalog";
import type { LiveDetails } from "../generated/LiveDetails";
import type { LiveGame } from "../generated/LiveGame";
import type { LiveParticipant } from "../generated/LiveParticipant";
import type { RiotId } from "../generated/RiotId";
import { count, ROLE_BUTTONS, ROLE_LABEL } from "../format";
import { t } from "../i18n";
import { championName, profileErrorText, queueName } from "../profile-format";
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

/** Ce qui ne tient pas sur la carte : voie, sorts, rang détaillé, maîtrise. */
function facts(p: LiveParticipant, details: LiveDetails | null, catalog: Catalog | null) {
  const d = details?.players.find((x) => x.puuid === p.puuid);
  const spells = [p.spell1Id, p.spell2Id].map((id) => catalog?.spellNames[id] ?? t("live.unknownSpell")).join(" / ");
  // « Non classé » seulement si le serveur a bien répondu, sans partiel, avec ce joueur et sans rang.
  const unranked = !!d && !d.solo && !details?.partial;
  return {
    short: d?.solo ? rankLabel(d.solo.tier, d.solo.division) : unranked ? t("account.unranked") : "",
    lines: [
      p.role ? ["live-role", t("live.role", { role: ROLE_LABEL[p.role] })] : null,
      ["live-spells", spells],
      !p.bot && d?.solo ? ["live-rank", rankText(d.solo)] : null,
      !p.bot && d?.mastery ? ["live-mastery", t("live.mastery", { level: d.mastery.level, points: count(d.mastery.points) })] : null,
    ].filter((line): line is string[] => !!line),
  };
}

function Card({ p, me, other, details, tags, catalog, onOpen }: { p: LiveParticipant; me: boolean; other: string | null; details: LiveDetails | null; tags: LiveTags | null; catalog: Catalog | null; onOpen(p: LiveParticipant): void }) {
  const name = p.riotId ? `${p.riotId.gameName}#${p.riotId.tagLine}` : null;
  // Rien sur un joueur masqué ni un bot, quoi que dise le serveur.
  const seen = !p.bot && !!p.riotId && !!p.puuid;
  const { short, lines } = facts(p, details, catalog);
  return (
    <PlayerCard
      name={p.bot ? t("live.bot") : me && !other ? t("loading.you") : (p.riotId?.gameName ?? t("live.hidden"))}
      onOpen={name && !p.bot ? () => onOpen(p) : undefined}
      openLabel={name ? t("live.open", { name }) : undefined}
      champion={championName(catalog, p.championId, "")}
      art={portraitOf(catalog, p.championId, "")}
      rank={p.bot ? "" : short}
      read={seen ? tags?.players.find((x) => x.puuid === p.puuid) : undefined}
      me={me}
      self={me && !other}
      other={other ?? undefined}
      hint={[name, ...lines.map((l) => l[1])].filter(Boolean).join(" \u00b7 ")}
      details={lines.map(([kind, text]) => (
        <p key={kind} className={kind}>
          {text}
        </p>
      ))}
      // Jamais sur un bot ni un joueur masqué (sans Riot ID) : pas de dé-anonymisation.
      extra={seen && p.riotId ? <PlayerNoteBox key={p.puuid} puuid={p.puuid} riotId={p.riotId} /> : undefined}
    />
  );
}

/** Les deux équipes, la mienne d'abord. */
/** `other` : nom du joueur consulté quand ce n'est pas soi (on ne tutoie pas). */
function sides({ game, me, other, details, tags, catalog, onOpen }: { game: LiveGame; me: string; other: string | null; details: LiveDetails | null; tags: LiveTags | null; catalog: Catalog | null; onOpen(p: LiveParticipant): void }): Side[] {
  const mine = game.participants.find((p) => p.puuid === me)?.teamId;
  const rank = (p: LiveParticipant) => ROLE_BUTTONS.findIndex((r) => r.role === p.role);
  return [BLUE, RED]
    .sort((a, b) => (a === mine ? -1 : b === mine ? 1 : a - b))
    .map((id) => {
      const players = team(game.participants, id);
      // Rangés par voie seulement quand les cinq en ont une.
      if (players.every((p) => p.role)) players.sort((a, b) => rank(a) - rank(b));
      const bans = bansOf(game.bans, id);
      const banned = bans.length ? `${t("live.bans")} ${bans.map((b) => championName(catalog, b.championId, "")).join(", ")}` : undefined;
      return {
        label: mine !== undefined ? t(id === mine ? (other ? "live.theirTeam" : "loading.yourTeam") : "loading.enemyTeam") : t(id === BLUE ? "match.blueTeam" : "match.redTeam"),
        foe: mine !== undefined ? id !== mine : id === RED,
        hint: banned,
        details: banned && <p className="sr-only live-bans">{banned}</p>,
        cards: players.map((p, i) => <Card key={p.puuid || `bot-${i}`} p={p} me={p.puuid === me} other={other} details={details} tags={tags} catalog={catalog} onOpen={onOpen} />),
      };
    });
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

  // Joueur recherché : un autre que le compte actif.
  const mine = player.me?.riotId;
  const same = (id: RiotId) => mine?.gameName.toLowerCase() === id.gameName.toLowerCase() && mine.tagLine.toLowerCase() === id.tagLine.toLowerCase();
  const other = player.friend && !same(player.friend) ? player.friend.gameName : null;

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
        <RecentChampions champions={ownProfile(player)?.topChampions} catalog={catalog} onChampion={onChampion} />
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
        <p className="sr-only">
          {queueName(game.queueId)} {"\u00b7"} {clock(game.lengthS)}
        </p>
        {load.stale && (
          <p role="status" className="muted">
            {t("live.refreshFailed")}
          </p>
        )}
        {(!details || details.partial) && (
          <p role="status" className="sr-only">
            {t("live.partial")}
          </p>
        )}
        {game.participants.some((p) => p.role) && <p className="sr-only">{t("live.roleGuess")}</p>}
        <Versus sides={sides({ game, me: puuid, other, details, tags: read, catalog, onOpen: open })} />
      </>
    );
  }
  return (
    <main className="page live" aria-label={t("live.title")}>
      {/* La partie affichée suit la maquette, sans en-tête de page. */}
      {load.status === "ready" && puuid ? (
        <h1 className="sr-only">{t("live.title")}</h1>
      ) : (
        <PageHead icon={<Icon name="live" size={22} />} title={t("live.title")} />
      )}
      {body}
    </main>
  );
}
