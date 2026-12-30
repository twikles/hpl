import { useState } from "react";
import Facts from "../ui/Facts";
import { ownProfile } from "../player";
import EmptyBox from "../components/page/EmptyBox";
import PageHead from "../components/page/PageHead";
import LiveBuild from "../components/live/LiveBuild";
import LiveTeam from "../components/live/LivePlayers";
import { centeredOf } from "../components/home/dash/dash-data";
import { useScene } from "../scene/store";
import { useBridge } from "../bridge";
import { clock } from "../components/live/live-format";
import type { LiveGame } from "../generated/LiveGame";
import type { LiveParticipant } from "../generated/LiveParticipant";
import type { Role } from "../generated/Role";
import type { RiotId } from "../generated/RiotId";
import { t, type TKey } from "../i18n";
import { championName, profileErrorText, queueName } from "../profile-format";
import type { TabProps } from "../tabs";
import { useActiveAccount } from "../account";
import { inGame } from "../components/postgame/moments";
import { storedMission } from "../components/postgame/mission";
import RecentChampions from "./RecentChampions";
import { LiveSkeleton } from "./Skeletons";

import { REFRESH_MS, useLiveGame } from "../components/live/useLiveGame";

export { REFRESH_MS };

/** Partie en cours du joueur affiché : consultation seulement, aucun overlay. */
export default function Live({ state, player, catalog, onSearch, onNavigate, onSettings, onChampion }: TabProps) {
  const bridge = useBridge();
  // Relu, le profil affiché reste celui du joueur.
  const puuid = player.status === "ready" || player.status === "loading" ? player.profile?.puuid : undefined;
  // Joueur recherché : un autre que le compte actif.
  const mine = player.me?.riotId;
  const account = useActiveAccount().riotId ?? mine;
  const same = (id: RiotId) => mine?.gameName.toLowerCase() === id.gameName.toLowerCase() && mine.tagLine.toLowerCase() === id.tagLine.toLowerCase();
  const other = player.friend && !same(player.friend) ? player.friend.gameName : null;

  const { load, details, refresh } = useLiveGame(puuid, other === null);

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
