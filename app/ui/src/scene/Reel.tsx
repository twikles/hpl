import Facts from "../ui/Facts";
import type { Catalog } from "../generated/Catalog";
import type { LpGame } from "../generated/LpGame";
import type { LpPoint } from "../generated/LpPoint";
import type { MatchScores } from "../generated/MatchScores";
import type { MatchSummary } from "../generated/MatchSummary";
import { ROLE_LABEL, signed } from "../format";
import { t } from "../i18n";
import { championName, queueName, since, endedAt } from "../profile-format";
import Art from "../components/home/dash/Art";
import { matchLp, portraitOf } from "../components/home/dash/dash-data";
import { scoreOf } from "../components/profile/score-format";
import { tip } from "../ui/Tips";

interface Props {
  matches: MatchSummary[];
  puuid: string;
  scores: readonly MatchScores[];
  lp: readonly LpPoint[];
  lpGames?: readonly LpGame[];
  catalog: Catalog | null;
  onOpen(m: MatchSummary): void;
  /** Partie survolée ou au clavier ; `null` : aucune. */
  onPeek(m: MatchSummary | null): void;
}

/** Nom court d'une file. */
export const shortQueue = (id: number) => (id === 420 ? t("dash.queue.soloDuo") : id === 440 ? t("dash.queue.flex") : queueName(id));

/** La pellicule : une partie = le portrait du champion. Gagnée en couleur, perdue éteinte. */
export default function Reel({ matches, puuid, scores, lp, lpGames, catalog, onOpen, onPeek }: Props) {
  const now = Date.now();
  return (
    <ul className="reel" aria-label={t("home.me.lastGames")} onMouseLeave={() => onPeek(null)} onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && onPeek(null)}>
      {matches.map((m) => {
        const p = m.participants.find((x) => x.puuid === puuid);
        if (!p) return null;
        const change = matchLp(m, puuid, lp, lpGames);
        const score = scoreOf(scores, m.matchId, puuid);
        return (
          <li key={m.matchId}>
            <button type="button" className={`frame ${p.win ? "win" : "loss"}`} onClick={() => onOpen(m)} onMouseEnter={() => onPeek(m)} onFocus={() => onPeek(m)}>
              <Art src={portraitOf(catalog, p.championId, p.championName)} />
              <span className="frame-top">
                <strong>{t(p.win ? "home.res.win" : "home.res.loss")}</strong>
                {score?.badge && <em>{t(score.badge === "mvp" ? "score.mvp" : "score.ace")}</em>}
              </span>
              <span className="frame-foot">
                <span className="sr-only">{[championName(catalog, p.championId, p.championName), p.role && ROLE_LABEL[p.role]].filter(Boolean).join(", ")}</span>
                {score && !m.remake && <span className="sr-only">{t("score.label", { n: score.points })}</span>}
                <b className="kda">
                  {p.kills}<i>/</i>{p.deaths}<i>/</i>{p.assists}
                </b>
                <small>
                  <Facts
                    of={[
                      shortQueue(m.queueId),
                      change && (
                        <span {...tip(change.approx ? t("lp.approx") : undefined)}>
                          {change.approx && "≈ "}
                          {signed(change.delta)} LP
                        </span>
                      ),
                    ]}
                  />
                </small>
                <small>{since(endedAt(m), now)}</small>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
