import { tip } from "../../ui/Tips";
import { useId } from "react";
import type { MatchSummary } from "../../generated/MatchSummary";
import { t, type TKey, numberFormat, plural } from "../../i18n";

/** Même ordre que le serveur. */
const PINGS: readonly TKey[] = ["ping.allIn", "ping.assist", "ping.missing", "ping.onMyWay", "ping.vision", "ping.back", "ping.danger", "ping.push"];
const one = numberFormat({ maximumFractionDigits: 1 });

/** Pings moyens par partie, sur les parties chargées qui les donnent ; rien sans elles. */
export default function PingCard({ matches, puuid }: { matches: readonly MatchSummary[]; puuid: string }) {
  const title = useId();
  const games = matches.flatMap((m) => {
    const pings = m.remake ? undefined : m.participants.find((p) => p.puuid === puuid)?.extras?.pings;
    return pings?.length ? [pings] : [];
  });
  if (games.length === 0) return null;
  const averages = PINGS.map((_, i) => games.reduce((n, g) => n + (g[i] ?? 0), 0) / games.length);
  const top = Math.max(...averages);
  return (
    <section className="dbox ppings" aria-labelledby={title}>
      <h2 id={title} {...tip(t(plural(games.length) ? "profile.pings.games" : "profile.pings.game", { n: games.length }))}>
        {t("profile.pings.title")}
      </h2>
      <p className="ppings-n sr-only">{t(plural(games.length) ? "profile.pings.games" : "profile.pings.game", { n: games.length })}</p>
      <ul>
        {PINGS.map((label, i) => (
          <li key={label}>
            <span>{t(label)}</span>
            <span className="bar" aria-hidden="true">
              <span style={{ width: `${top > 0 ? (100 * averages[i]!) / top : 0}%` }} />
            </span>
            <strong className="mono">{one.format(averages[i]!)}</strong>
          </li>
        ))}
      </ul>
    </section>
  );
}
