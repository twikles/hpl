import Facts from "../ui/Facts";
import { ownProfile } from "../player";
import EmptyBox from "../components/page/EmptyBox";
import PageHead from "../components/page/PageHead";
import LiveBuild from "../components/live/LiveBuild";
import LiveTeam from "../components/live/LivePlayers";
import { centeredOf } from "../components/home/dash/dash-data";
import { useScene } from "../scene/store";
import type { CurrentPick } from "../generated/CurrentPick";
import { useCallback, useEffect, useRef, useState } from "react";
import { useBridge } from "../bridge";
import { clock } from "../components/live/live-format";
import type { LiveDetails } from "../generated/LiveDetails";
import type { LiveGame } from "../generated/LiveGame";
import type { LiveParticipant } from "../generated/LiveParticipant";
import type { Role } from "../generated/Role";
import type { RiotId } from "../generated/RiotId";
import { t, type TKey } from "../i18n";
import { championName, profileErrorText, queueName } from "../profile-format";
import { isTransient, useRetry } from "../retry";
import type { TabProps } from "../tabs";
import { useActiveAccount } from "../account";
import { inGame } from "../components/postgame/moments";
import { storedMission } from "../components/postgame/mission";
import RecentChampions from "./RecentChampions";
import { LiveSkeleton } from "./Skeletons";
import { watchWindow } from "../window-visible";

/** Actualisation automatique tant que l'écran est visible. */
export const REFRESH_MS = 30_000;

type Load =
  | { status: "loading" }
  | { status: "none"; pick?: CurrentPick }
  | { status: "failed"; err: unknown }
  | { status: "ready"; game: LiveGame; stale?: boolean };

/** Partie en cours du joueur affiché : consultation seulement, aucun overlay. */
export default function Live({ state, player, catalog, onSearch, onNavigate, onSettings, onChampion }: TabProps) {
  const bridge = useBridge();
  // Relu, le profil affiché reste celui du joueur.
  const puuid = player.status === "ready" || player.status === "loading" ? player.profile?.puuid : undefined;
  const [load, setLoad] = useState<Load>({ status: "loading" });
  // Joueur recherché : un autre que le compte actif.
  const mine = player.me?.riotId;
  const account = useActiveAccount().riotId ?? mine;
  const same = (id: RiotId) => mine?.gameName.toLowerCase() === id.gameName.toLowerCase() && mine.tagLine.toLowerCase() === id.tagLine.toLowerCase();
  const other = player.friend && !same(player.friend) ? player.friend.gameName : null;

  // Rang et maîtrise des dix joueurs, demandés à part : la partie s'affiche sans les attendre.
  const gameId = load.status === "ready" ? load.game.gameId : undefined;
  const [details, setDetails] = useState<LiveDetails | null>(null);
  useEffect(() => {
    if (!puuid || gameId === undefined) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let left = 3;
    const ask = () =>
      bridge
        .getLivePlayers(puuid)
        .then((read) => {
          if (!alive) return;
          setDetails(read);
          // Quota atteint : le reste un peu plus tard.
          if (read.partial && --left > 0) timer = setTimeout(ask, REFRESH_MS);
        })
        // Un ancien serveur ou une erreur : la partie reste, sans rang.
        .catch((err: unknown) => console.error("get_live_players", err));
    setDetails(null);
    ask();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [bridge, puuid, gameId]);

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
        .then((game) => {
          if (mine === seq.current) setLoad({ status: "ready", game });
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
  // Le même joueur relu : la partie affichée reste jusqu'à la réponse.
  const read = useRef<string>(undefined);
  useEffect(() => {
    if (!puuid) return;
    refresh(puuid, read.current === puuid);
    read.current = puuid;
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

  const [refused, setRefused] = useState(false);
  const correct = (game: LiveGame, me: LiveParticipant) => (role: Role) => {
    setRefused(false);
    bridge
      .setLiveRole(game.gameId, me.teamId, me.championId, role)
      .then(() => puuid && refresh(puuid, true))
      .catch((err: unknown) => {
        console.error("set_live_role", err);
        setRefused(true);
      });
  };

  const open = (p: LiveParticipant) => {
    if (!p.riotId) return;
    onSearch(p.riotId);
    onNavigate("profile");
  };

  const mineNow = load.status === "ready" ? load.game.participants.find((p) => p.puuid === puuid)?.championId : load.status === "none" ? load.pick?.championId : undefined;
  useScene(mineNow ? centeredOf(catalog, mineNow, "") : null, !mineNow ? "veil" : load.status === "ready" ? "center" : "wide");

  // En partie : la fenêtre entière, comme en Sélection.
  if (puuid && load.status === "none" && load.pick)
    return (
      <main className="dr lx solo" aria-label={t("live.title")}>
        <h1 className="sr-only">{t("live.title")}</h1>
        <LiveBuild
          championId={load.pick.championId}
          role={load.pick.role}
          opponentId={null}
          catalog={catalog}
        />
      </main>
    );
  if (puuid && load.status === "ready") {
    const { game } = load;
    const me = game.participants.find((p) => p.puuid === puuid);
    // Adversaire : la même voie dans l'autre équipe, si les voies sont connues.
    const foe = me?.role ? game.participants.find((p) => p.teamId !== me.teamId && p.role === me.role) : undefined;
    const stale = (load.stale || refused) && (
      <p role="status" className="lx-note">
        {t(refused ? "draft.actionFailed" : "live.refreshFailed")}
      </p>
    );
    const teams = { game, me: puuid, other, catalog, details, onOpen: open };
    return (
      <main className="dr lx" aria-label={t("live.title")}>
        <h1 className="sr-only">{t("live.title")}</h1>
        <LiveTeam {...teams} side="mine" />
        <div className="dr-mid">
          <p className="sr-only">
            <Facts of={[queueName(game.queueId), clock(game.lengthS)]} />
          </p>
          {game.participants.some((p) => p.role && !p.roleSure) && <p className="sr-only">{t("live.roleGuess")}</p>}
          {/* Builds de la Faille seulement. */}
          {game.mapId === 11 && me ? (
            <LiveBuild championId={me.championId} role={me.role ?? null} onRole={other || me.roleSure ? undefined : correct(game, me)} opponentId={foe?.championId ?? null} catalog={catalog} note={stale} />
          ) : (
            <div className="lx-hero">
              {me && <h2>{championName(catalog, me.championId, "")}</h2>}
              <p className="lx-note">{queueName(game.queueId)}</p>
              {stale}
            </div>
          )}
        </div>
        <LiveTeam {...teams} side="theirs" foe={foe?.puuid} />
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
  } else if (!puuid || load.status === "loading") {
    body = (
      <LiveSkeleton label={t("live.loading")} />
    );
  } else if (load.status === "none") {
    // Ma mission, rappelée avant la partie suivante.
    const goal = !player.friend && account && !inGame(state?.phase) ? storedMission(account) : null;
    body = (
      <>
        <EmptyBox>
          <p role="status">{t("live.notInGame")}</p>
          {goal && <p className="sx-mission">{t("selection.mission", { goal: t(`postgame.mission.${goal}` as TKey) })}</p>}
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
  }
  return (
    <main className="page live" aria-label={t("live.title")}>
      <PageHead title={t("live.title")} />
      {body}
    </main>
  );
}
