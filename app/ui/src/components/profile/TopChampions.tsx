import type { CSSProperties } from "react";
import { initials, pct, winrateOffset } from "../../format";
import type { Catalog } from "../../generated/Catalog";
import type { ChampionSummary } from "../../generated/ChampionSummary";
import { championImage, championName, kdaAverage, kdaRatio, winRate } from "../../profile-format";
import { t } from "../../i18n";
import GameIcon from "../GameIcon";

interface Props {
  champions: ChampionSummary[];
  catalog: Catalog | null;
}

export default function TopChampions({ champions, catalog }: Props) {
  if (champions.length === 0) {
    return <p className="lp-empty">{t("history.empty")}</p>;
  }
  return (
    <ul className="top-champs">
      {champions.map((c, i) => {
        const name = championName(catalog, c.championId, c.championName);
        const wr = winRate(c.wins, c.games);
        const off = winrateOffset(wr);
        return (
          <li key={c.championId} style={{ "--i": i } as CSSProperties}>
            <span className="champ-sq">
              <GameIcon src={championImage(catalog, c.championId, c.championName)} fallback={initials(name)} />
            </span>
            <span className="tc-name">
              <span className="tc-title">{name}</span>
              <span className="tc-sub mono">
                {c.games} {c.games > 1 ? t("games.many") : t("games.one")}
              </span>
            </span>
            <span className="tc-kda mono">
              <span>{kdaAverage(c.kills, c.deaths, c.assists, c.games)}</span>
              <span className="muted">{kdaRatio(c.kills, c.deaths, c.assists)} KDA</span>
            </span>
            <span className="tc-wr">
              <span className={`mono${wr < 0.5 ? " loss" : ""}`}>{pct(wr)}</span>
              <span className="mini diverging" aria-hidden="true">
                <span
                  className={`mini-fill${off < 0 ? " down" : ""}`}
                  style={{ "--v": Math.abs(off) / 2 } as CSSProperties}
                />
              </span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}
