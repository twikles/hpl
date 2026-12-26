import type { MatchSummary } from "../../generated/MatchSummary";
import { t, plural } from "../../i18n";
import { duration, since, endedAt } from "../../profile-format";

/** Les parties chargées d'un champion, sous sa ligne ; leur nombre est écrit. */
export default function ChampionGames({ name, games, puuid, onOpen }: { name: string; games: readonly MatchSummary[]; puuid: string; onOpen?(m: MatchSummary): void }) {
  if (games.length === 0) return <p className="muted">{t("profile.champs.noGame")}</p>;
  return (
    <>
      <p className="muted">{t(plural(games.length) ? "profile.champs.loaded" : "profile.champs.loadedOne", { n: games.length })}</p>
      <ul className="pch-games" aria-label={t("profile.champs.gamesOf", { name })}>
        {games.map((m) => {
          const p = m.participants.find((x) => x.puuid === puuid)!;
          return (
            <li key={m.matchId}>
              <button type="button" onClick={() => onOpen?.(m)}>
                <strong className={p.win ? "win" : "loss"}>{t(p.win ? "match.win" : "match.loss")}</strong>
                <span className="mono">
                  {p.kills} / {p.deaths} / {p.assists}
                </span>
                <span className="mono">{t("profile.champs.gameCs", { n: p.cs })}</span>
                <span className="mono">{duration(m.durationS)}</span>
                <span className="muted">{since(endedAt(m), Date.now())}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}
