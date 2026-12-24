// Rang ACTUEL des joueurs : Riot ne donne pas celui du jour de la partie.
import Info from "../page/Info";
import { tip } from "../../ui/Tips";
import type { MatchRanks } from "../../generated/MatchRanks";
import type { RankedEntry } from "../../generated/RankedEntry";
import { t } from "../../i18n";
import { rankLabel, tierKey } from "../../profile-format";
import { TierGem } from "../profile/RankCard";
import type { OnDemand } from "./useOnDemand";

/** File dont on montre le rang : flex pour une partie flex, solo/duo sinon. */
export const rankQueue = (queueId: number): "solo" | "flex" => (queueId === 440 ? "flex" : "solo");

/** `undefined` : pas (encore) lu, on n'affiche rien ; `null` : non classé. */
export type SlotRank = RankedEntry | null | undefined;

/** Place de taille fixe : l'emblème y arrive sans rien décaler. */
export function RankSlot({ rank }: { rank: SlotRank }) {
  if (rank === undefined) return <span className="gd-rk" />;
  if (rank === null)
    return (
      <span className="gd-rk unranked">
        <TierGem tier={null} />
        {t("rank.unranked")}
      </span>
    );
  const label = rankLabel(rank.tier, rank.division);
  return (
    <span className={`gd-rk tier-${tierKey(rank.tier)}`} {...tip(t("game.ranks.title", { rank: label, lp: Math.round(rank.lp) }))}>
      <TierGem tier={rank.tier} />
      <span className="sr-only">{t("game.rankNow")} : </span>
      {label}
    </span>
  );
}

/** Ce que veulent dire les emblèmes, et ce qui manque. */
export function RankNote({ ranks, queueId, players }: { ranks: OnDemand<MatchRanks>; queueId: number; players: number }) {
  const { data, error, loading, retry } = ranks;
  const queue = t(rankQueue(queueId) === "flex" ? "game.ranks.flex" : "game.ranks.solo");
  // Le serveur lit dix joueurs au plus : au-delà, réessayer ne servirait à rien
  // sauf s'il en manque parmi les dix premiers.
  const missing = data?.currentRank.slice(0, 10).some((r) => r === null) ?? false;
  const partial = Boolean(data?.partial);
  const problem = loading
    ? null
    : error
      ? t("game.ranks.failed")
      : partial && missing
        ? t("game.ranks.partial")
        : partial && players > 10
          ? t("game.ranks.ten")
          : null;
  return (
    <p className="gd-ranknote muted">
      <Info text={t("game.ranks.note", { queue })} />
      <span role="status">{problem}</span>
      {!loading && (Boolean(error) || (partial && missing)) && (
        <button type="button" className="chip" onClick={retry}>
          {t("common.retry")}
        </button>
      )}
    </p>
  );
}
