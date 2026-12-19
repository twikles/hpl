import { useEffect, useState } from "react";
import { useBridge } from "../../bridge";
import type { Catalog } from "../../generated/Catalog";
import type { MatchSummary } from "../../generated/MatchSummary";
import { t } from "../../i18n";
import { championName, kdaRatio, queueName } from "../../profile-format";

type Result = "win" | "loss" | "remake";

const resultOf = (m: MatchSummary, puuid: string): Result | null => {
  const p = m.participants.find((x) => x.puuid === puuid);
  return p ? (m.remake ? "remake" : p.win ? "win" : "loss") : null;
};

/** Faits marquants récents, tirés des champs étendus (P2-04), 3 au plus. */
export function highlights(matches: MatchSummary[], puuid: string, catalog: Catalog | null): string[] {
  const out: string[] = [];
  for (const m of matches.slice(0, 10)) {
    const p = m.participants.find((x) => x.puuid === puuid);
    if (!p) continue;
    const champ = championName(catalog, p.championId, p.championName);
    if (p.pentaKills > 0) out.push(t("home.hl.penta", { champion: champ }));
    else if (p.quadraKills > 0) out.push(t("home.hl.quadra", { champion: champ }));
    else if (p.firstBlood) out.push(t("home.hl.firstBlood", { champion: champ }));
    if (out.length === 3) break;
  }
  return out;
}

interface Props {
  puuid: string;
  catalog: Catalog | null;
  onNavigate(tab: string): void;
}

/** Trois dernières parties (clic : Historique) et faits marquants. N'affiche rien sans historique. */
export default function RecentGames({ puuid, catalog, onNavigate }: Props) {
  const bridge = useBridge();
  const [loaded, setLoaded] = useState<{ puuid: string; matches: MatchSummary[] } | null>(null);
  useEffect(() => {
    let alive = true;
    bridge
      .getHistory(puuid, 0, null)
      .then((h) => alive && setLoaded({ puuid, matches: h.matches }))
      .catch((err: unknown) => console.error("get_history", err));
    return () => {
      alive = false;
    };
  }, [bridge, puuid]);
  const matches = loaded && loaded.puuid === puuid ? loaded.matches : [];
  if (matches.length === 0) return null;
  const marks = highlights(matches, puuid, catalog);
  return (
    <section className="card" aria-label={t("home.me.lastGames")}>
      <div className="card-head">
        <span className="label">{t("home.me.lastGames")}</span>
      </div>
      <ul className="home-games" aria-label={t("home.me.lastGames")}>
        {matches.slice(0, 3).map((m) => {
          const p = m.participants.find((x) => x.puuid === puuid);
          if (!p) return null;
          const res = resultOf(m, puuid) ?? "loss";
          return (
            <li key={m.matchId}>
              <button type="button" className={`home-game ${res}`} onClick={() => onNavigate("history")}>
                <span>{championName(catalog, p.championId, p.championName)}</span>
                <span className="mono">
                  {p.kills}/{p.deaths}/{p.assists} · {kdaRatio(p.kills, p.deaths, p.assists)}
                </span>
                <span className="muted">{queueName(m.queueId)}</span>
                <span className="home-res">{t(`home.res.${res}`)}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {marks.length > 0 && (
        <ul className="home-marks" aria-label={t("home.me.highlights")}>
          {marks.map((m) => (
            <li key={m}>{m}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
