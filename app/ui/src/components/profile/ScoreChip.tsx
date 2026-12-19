import type { PlayerScore } from "../../generated/PlayerScore";
import { t } from "../../i18n";

/** Note /100 du joueur et, s'il y a lieu, sa distinction (MVP / ACE). */
export default function ScoreChip({ score }: { score: PlayerScore }) {
  return (
    <span className="score-chip">
      <span className="mono score-pts" aria-hidden="true">
        {score.points}
      </span>
      <span className="sr-only">{t("score.label", { n: score.points })}</span>
      {score.badge && <span className={`score-badge ${score.badge}`}>{t(score.badge === "mvp" ? "score.mvp" : "score.ace")}</span>}
    </span>
  );
}
