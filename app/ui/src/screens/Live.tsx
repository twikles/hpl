import Icon from "../components/Icon";
import { ownProfile } from "../player";
import EmptyBox from "../components/page/EmptyBox";
import PageHead from "../components/page/PageHead";
import LiveBuild from "../components/live/LiveBuild";
import LivePlayers from "../components/live/LivePlayers";
import type { CurrentPick } from "../generated/CurrentPick";
import { useCallback, useEffect, useRef, useState } from "react";
import { useBridge } from "../bridge";
import { clock } from "../components/live/live-format";
import type { LiveDetails } from "../generated/LiveDetails";
import type { LiveGame } from "../generated/LiveGame";
import type { LiveParticipant } from "../generated/LiveParticipant";
import type { RiotId } from "../generated/RiotId";
import { t } from "../i18n";
import { profileErrorText, queueName } from "../profile-format";
import { isTransient, useRetry } from "../retry";
import type { TabProps } from "../tabs";
import RecentChampions from "./RecentChampions";
import { LiveSkeleton } from "./Skeletons";
import { watchWindow } from "../window-visible";

/** Actualisation automatique tant que l'écran est visible. */
export const REFRESH_MS = 30_000;

type Load =
  | { status: "loading" }
  | { status: "none"; pick?: CurrentPick }
  | { status: "failed"; err: unknown }
  | { status: "ready"; game: LiveGame; details: LiveDetails | null; stale?: boolean };

/** Partie en cours du joueur affiché : consultation seulement, aucun overlay. */
export default function Live({ state, player, catalog, onSearch, onNavigate, onSettings, onChampion }: TabProps) {
  const bridge = useBridge();
  const puuid = player.status === "ready" ? player.profile?.puuid : undefined;
  const [load, setLoad] = useState<Load>({ status: "loading" });
  // Joueur recherché : un autre que le compte actif.
  const mine = player.me?.riotId;
  const same = (id: RiotId) => mine?.gameName.toLowerCase() === id.gameName.toLowerCase() && mine.tagLine.toLowerCase() === id.tagLine.toLowerCase();
  const other = player.friend && !same(player.friend) ? player.friend.gameName : null;

  // Lu par `refresh`, qui ne change pas avec lui.
  const own = useRef(true);
  own.current = other === null;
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
          // Détails manqués : ceux de la même partie restent à l'écran.
          setLoad((prev) => ({ status: "ready", game, details: details ?? (prev.status === "ready" && prev.game.gameId === game.gameId ? prev.details : null) }));
        })
        .catch(async (err: unknown) => {
          if (mine !== seq.current) return;
          if (err === "not_found") {
            // La partie vient de commencer : le champion importé suffit à ses builds.
            const pick = own.current
              ? await bridge.getCurrentPick().catch((e: unknown) => {
                  console.error("get_current_pick", e);
                  return null;
                })
              : null;
            if (mine === seq.current) setLoad({ status: "none", pick: pick ?? undefined });
            return;
          }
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

  const tier = state?.bracket ?? null;
  const max = state?.bracketMax ?? null;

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
  } else if (load.status === "none" && load.pick) {
    body = (
      <>
        <p role="status" className="muted">
          {t("livebuild.pending")}
        </p>
        <LiveBuild championId={load.pick.championId} role={load.pick.role} opponentId={null} catalog={catalog} tier={tier} max={max} />
      </>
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
    const me = game.participants.find((p) => p.puuid === puuid);
    // Adversaire : la même voie dans l'autre équipe, si les voies sont connues.
    const foe = me?.role ? game.participants.find((p) => p.teamId !== me.teamId && p.role === me.role) : undefined;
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
        {/* Builds de la Faille seulement. */}
        {game.mapId === 11 && me && <LiveBuild championId={me.championId} role={me.role ?? null} opponentId={foe?.championId ?? null} catalog={catalog} tier={tier} max={max} />}
        <LivePlayers game={game} me={puuid} other={other} details={details} catalog={catalog} onOpen={open} />
      </>
    );
  }
  return (
    <main className="page live" aria-label={t("live.title")}>
      {/* La partie affichée suit la maquette, sans en-tête de page. */}
      {(load.status === "ready" || (load.status === "none" && load.pick)) && puuid ? (
        <h1 className="sr-only">{t("live.title")}</h1>
      ) : (
        <PageHead icon={<Icon name="live" size={22} />} title={t("live.title")} />
      )}
      {body}
    </main>
  );
}
