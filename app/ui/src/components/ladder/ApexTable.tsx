import { rowClick } from "../tierlist/rowClick";
import type { Catalog } from "../../generated/Catalog";
import type { ChampionPlayer } from "../../generated/ChampionPlayer";
import { count, pct } from "../../format";
import { t, dateFormat, numberFormat } from "../../i18n";
import { championImage, championName, tierFr, tierKey } from "../../profile-format";
import { TierGem } from "../profile/RankCard";
import Pic from "../Pic";

const ratio = numberFormat({ minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dayFmt = dateFormat({ day: "2-digit", month: "2-digit" });

interface Props {
  players: readonly ChampionPlayer[];
  catalog: Catalog | null;
  /** Nom accessible du tableau. */
  label: string;
  /** Colonne du champion : inutile sur la page d'un champion. */
  champions?: boolean;
  onOpen(gameName: string, tagLine: string): void;
}

/** Joueurs d'apex dans l'ordre du classement officiel : aucun tri ni note de HPL. */
export default function ApexTable({ players, catalog, label, champions = false, onOpen }: Props) {
  return (
    <div className="apex-box">
      <table className="apex-table" aria-label={label}>
        <thead>
          <tr>
            <th scope="col" className="num">{t("ladder.col.rank")}</th>
            <th scope="col">{t("ladder.col.player")}</th>
            <th scope="col">{t("ladder.col.tier")}</th>
            {champions && <th scope="col">{t("tierlist.col.champion")}</th>}
            <th scope="col">{t("otp.col.games")}</th>
            <th scope="col" className="num">{t("ladder.col.kda")}</th>
            <th scope="col">{t("ladder.col.winRate")}</th>
          </tr>
        </thead>
        <tbody>
          {players.map((p) => {
            const img = champions ? championImage(catalog, p.championId, "") : undefined;
            const open = p.gameName && p.tagLine ? () => onOpen(p.gameName!, p.tagLine!) : null;
            return (
              <tr key={`${p.rank}-${p.championId}`} className={open ? "is-clickable" : undefined} onClick={open ? rowClick(open) : undefined}>
                <td className="num mono">{p.rank}</td>
                <th scope="row">
                  {p.gameName && p.tagLine ? (
                    <button type="button" className="tl-open lad-player" aria-label={t("ladder.open", { name: `${p.gameName}#${p.tagLine}` })} onClick={() => onOpen(p.gameName!, p.tagLine!)}>
                      <strong>{p.gameName}</strong>
                      <small className="muted">#{p.tagLine}</small>
                    </button>
                  ) : (
                    <span className="muted">{t("otp.unnamed")}</span>
                  )}
                </th>
                <td>
                  <span className={`lad-tier tier-${tierKey(p.tier)}`}>
                    <TierGem tier={p.tier} />
                    {tierFr(p.tier)} <strong className="mono">{count(p.lp)} LP</strong>
                  </span>
                </td>
                {champions && (
                  <td>
                    <span className="apex-champ">
                      <Pic src={img} width="22" height="22" />
                      {championName(catalog, p.championId, "")}
                    </span>
                  </td>
                )}
                <td>
                  <strong>{pct(p.share)}</strong>
                  <small className="muted">
                    {t("otp.share", { n: count(p.games), all: count(p.playerGames) })}
                    {p.sinceMs !== null && ` ${t("studio.since", { date: dayFmt.format(p.sinceMs) })}`}
                  </small>
                </td>
                <td className="num mono">{p.kda === null ? "\u2014" : ratio.format(p.kda)}</td>
                <td>
                  <strong>{pct(p.games > 0 ? p.wins / p.games : 0)}</strong>
                  <small className="muted">{t("lens.over", { n: count(p.games) })}</small>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
