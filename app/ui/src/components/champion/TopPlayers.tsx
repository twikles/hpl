import type { ChampionPlayers } from "../../generated/ChampionPlayers";
import { count, pct } from "../../format";
import { t } from "../../i18n";
import { tip } from "../../ui/Tips";
import { tierFr } from "../../profile-format";
import { TierGem } from "../profile/RankCard";

interface Props {
  name: string;
  /** `undefined` : en cours ; `null` : erreur ; `"old"` : serveur sans cette liste. */
  data: ChampionPlayers | "old" | null | undefined;
  onOpen(gameName: string, tagLine: string): void;
  onAll(): void;
}

/** Les joueurs d'apex du champion : rang officiel, victoires et parties. */
export default function TopPlayers({ name, data, onOpen, onAll }: Props) {
  const found = data && data !== "old" ? data : null;
  return (
    <section className="fx-box fx-players" aria-label={t("otp.top")}>
      <h2 {...tip(t("otp.source"))}>{t("fiche.players", { name })}</h2>
      {!found ? (
        <p className="muted" role="status">
          {data === undefined ? t("common.loading") : data === "old" ? t("otp.oldServer") : t("otp.unavailable")}
        </p>
      ) : found.players.length === 0 ? (
        <p className="muted" role="status">
          {t("otp.pendingChampion", { n: found.minGames })}
        </p>
      ) : (
        <>
          <table aria-label={t("otp.top")}>
            <colgroup>
              <col className="rank" />
              <col />
              <col className="num" />
              <col className="num" />
            </colgroup>
            <thead>
              <tr>
                <th scope="col" colSpan={2}>
                  {t("ladder.col.player")}
                </th>
                <th scope="col">{t("fiche.wr")}</th>
                <th scope="col">{t("champpage.sample")}</th>
              </tr>
            </thead>
            <tbody>
              {found.players.map((p) => (
                <tr key={`${p.rank}-${p.championId}`}>
                  <td>{p.rank}</td>
                  <th scope="row">
                    <span className="fx-player">
                      <span {...tip(`${tierFr(p.tier)} ${count(p.lp)} LP`)}>
                        <TierGem tier={p.tier} />
                      </span>
                      {p.gameName && p.tagLine ? (
                        <button type="button" className="tl-open" aria-label={t("ladder.open", { name: `${p.gameName}#${p.tagLine}` })} onClick={() => onOpen(p.gameName!, p.tagLine!)}>
                          {p.gameName}
                        </button>
                      ) : (
                        <span className="muted">{t("otp.unnamed")}</span>
                      )}
                    </span>
                  </th>
                  <td>{p.games > 0 ? pct(p.wins / p.games) : "\u2014"}</td>
                  <td>{count(p.games)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <button type="button" className="seg wide" onClick={onAll}>
            {t("fiche.allPlayers")}
          </button>
        </>
      )}
    </section>
  );
}
