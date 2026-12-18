import type { CSSProperties } from "react";
import { t } from "../../i18n";
import { pct } from "../../format";
import type { RankedEntry } from "../../generated/RankedEntry";
import { entryGames, rankLabel, tierFr, tierKey, winRate } from "../../profile-format";
import AnimatedNumber from "../AnimatedNumber";

/** Blason dessiné (aucune image Riot) : gemme à la couleur du palier. */
export function TierGem({ tier }: { tier: string | null }) {
  const letter = tier ? tierFr(tier).slice(0, 1) : "–";
  return (
    <svg className="gem" viewBox="0 0 48 48" aria-hidden="true">
      <defs>
        <linearGradient id={`gem-${tier ?? "none"}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--tier-hi)" />
          <stop offset="1" stopColor="var(--tier)" />
        </linearGradient>
      </defs>
      <path
        d="M24 3 L42 13.5 V34.5 L24 45 L6 34.5 V13.5 Z"
        fill={tier ? `url(#gem-${tier})` : "none"}
        stroke={tier ? "var(--tier-hi)" : "var(--line2)"}
        strokeWidth="1.5"
        strokeDasharray={tier ? undefined : "3 3"}
      />
      <path d="M24 9 L36.5 16.2 V31.8 L24 39 L11.5 31.8 V16.2 Z" fill="var(--bg-72)" opacity={tier ? 0.55 : 0} />
      <text x="24" y="29.5" textAnchor="middle" className="gem-letter">
        {letter}
      </text>
    </svg>
  );
}

interface Props {
  label: string;
  entry: RankedEntry | null;
  index?: number;
}

export default function RankCard({ label, entry, index = 0 }: Props) {
  const style = { "--i": index } as CSSProperties;
  if (!entry) {
    return (
      <section className="rank-card unranked" style={style} aria-label={t("rank.unrankedAria", { label })}>
        <span className="label">{label}</span>
        <div className="rank-main">
          <TierGem tier={null} />
          <div>
            <div className="rank-name">{t("rank.unranked")}</div>
            <div className="rank-sub">{t("rank.noPlacement")}</div>
          </div>
        </div>
      </section>
    );
  }
  const games = entryGames(entry);
  const wr = winRate(entry.wins, games);
  return (
    <section className={`rank-card tier-${tierKey(entry.tier)}`} style={style} aria-label={label}>
      <span className="label">{label}</span>
      <div className="rank-main">
        <TierGem tier={entry.tier} />
        <div>
          <div className="rank-name">{rankLabel(entry.tier, entry.division)}</div>
          <div className="rank-lp mono">
            <AnimatedNumber value={entry.lp} format={(n) => String(Math.round(n))} /> LP
          </div>
        </div>
      </div>
      <div className="rank-foot mono">
        <span>
          {t("rank.wins", { n: entry.wins })} · <span className="loss">{t("rank.losses", { n: entry.losses })}</span>
        </span>
        <span className="rank-wr">
          <AnimatedNumber value={wr} format={pct} />
        </span>
      </div>
      <div className="bar" aria-hidden="true">
        <div style={{ "--v": wr } as CSSProperties} />
      </div>
    </section>
  );
}
