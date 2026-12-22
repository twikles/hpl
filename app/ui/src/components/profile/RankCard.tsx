import type { CSSProperties } from "react";
import { t } from "../../i18n";
import { pct } from "../../format";
import type { RankedEntry } from "../../generated/RankedEntry";
import { entryGames, rankLabel, tierFr, tierKey, winRate } from "../../profile-format";
import AnimatedNumber from "../AnimatedNumber";

/** Emblèmes de rang officiels de Riot (kit développeur « Ranked Emblems »), réduits à 160 px. */
const EMBLEMS = import.meta.glob<string>("../../assets/ranks/*.png", { eager: true, query: "?url", import: "default" });

/** Emblème du palier ; sans rang (ou palier inconnu), un hexagone vide en pointillés. */
export function TierGem({ tier }: { tier: string | null }) {
  const src = tier ? EMBLEMS[`../../assets/ranks/${tier.toLowerCase()}.png`] : undefined;
  if (src) return <img className="gem" src={src} alt="" />;
  return (
    <svg className="gem" viewBox="0 0 48 48" aria-hidden="true">
      <path d="M24 3 L42 13.5 V34.5 L24 45 L6 34.5 V13.5 Z" fill="none" stroke="var(--line2)" strokeWidth="1.5" strokeDasharray="3 3" />
      <text x="24" y="29.5" textAnchor="middle" className="gem-letter">
        {tier ? tierFr(tier).slice(0, 1) : "–"}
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
