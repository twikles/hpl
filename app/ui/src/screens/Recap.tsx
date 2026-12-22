import { useEffect, useState } from "react";
import { useBridge, type Bridge } from "../bridge";
import GameIcon from "../components/GameIcon";
import ScoreChip from "../components/profile/ScoreChip";
import { count, initials, nameOr } from "../format";
import type { PlayerScore } from "../generated/PlayerScore";
import type { Recap as RecapData } from "../generated/Recap";
import { t } from "../i18n";
import { championImage, championName, csPerMin, duration, kdaRatio, queueName } from "../profile-format";
import type { TabProps } from "../tabs";

const DASH = "\u2014";
const figure = (n: number | null) => (n === null ? DASH : count(n));

/** Dernier récap connu : la réponse de `getRecap` ne remplace jamais un évènement. */
function useRecap(bridge: Bridge): RecapData | null {
  const [recap, setRecap] = useState<RecapData | null>(null);
  useEffect(() => {
    let gotEvent = false;
    let alive = true;
    const stop = bridge.onRecap((r) => {
      gotEvent = true;
      setRecap(r);
    });
    bridge
      .getRecap()
      .then((r) => alive && !gotEvent && setRecap(r))
      .catch((err: unknown) => console.error("get_recap indisponible", err));
    return () => {
      alive = false;
      stop();
    };
  }, [bridge]);
  return recap;
}

/** Note de la partie : Riot ID, puis son dernier historique (le puuid du client local n'est pas celui de l'API). */
async function fetchScore(bridge: Bridge, recap: RecapData): Promise<PlayerScore | null> {
  const id =
    recap.gameName && recap.tagLine
      ? { gameName: recap.gameName, tagLine: recap.tagLine }
      : (await bridge.getMyRiotId())?.riotId;
  if (!id) return null;
  const { puuid } = await bridge.getProfile(id.gameName, id.tagLine);
  const page = await bridge.getHistory(puuid, 0, null);
  const match = page.scores.find((s) => s.matchId.endsWith(`_${recap.gameId}`));
  return match?.players.find((p) => p.puuid === puuid) ?? null;
}

type Score = { status: "loading" } | { status: "missing" } | { status: "ready"; score: PlayerScore };

/** Note /100 : la partie met un moment à arriver chez Riot, d'où le bouton « Réessayer » (jamais de relance en boucle). */
function ScoreCard({ recap }: { recap: RecapData }) {
  const bridge = useBridge();
  const [load, setLoad] = useState<Score>({ status: "loading" });
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    let alive = true;
    setLoad({ status: "loading" });
    fetchScore(bridge, recap)
      .then((score) => alive && setLoad(score ? { status: "ready", score } : { status: "missing" }))
      .catch((err: unknown) => {
        console.error("note de la partie", err);
        if (alive) setLoad({ status: "missing" });
      });
    return () => {
      alive = false;
    };
    // Une autre partie relance la demande, pas un simple nouvel objet pour la même.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bridge, recap.gameId, nonce]);

  return (
    <section className="card recap-score" aria-label={t("recap.score")}>
      <h2 className="label">{t("recap.score")}</h2>
      {load.status === "loading" && (
        <p role="status" className="muted">
          {t("recap.scoreLoading")}
        </p>
      )}
      {load.status === "ready" && (
        <p className="recap-score-value">
          <ScoreChip score={load.score} />
          <span className="muted">{t("recap.scoreRank", { rank: load.score.rank })}</span>
        </p>
      )}
      {load.status === "missing" && (
        <>
          <p role="status" className="muted">
            {t("recap.scoreMissing")}
          </p>
          <button type="button" className="seg wide" onClick={() => setNonce((n) => n + 1)}>
            {t("recap.retry")}
          </button>
        </>
      )}
    </section>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="recap-stat">
      <dt className="label">{label}</dt>
      <dd className="mono">{value}</dd>
      {hint && <dd className="muted recap-hint">{hint}</dd>}
    </div>
  );
}

/** Récap de la partie qui vient de finir. */
export default function Recap({ state, catalog }: TabProps) {
  const bridge = useBridge();
  const recap = useRecap(bridge);

  if (!recap) {
    return (
      <main className="empty" aria-label={t("recap.title")}>
        <div className="empty-inner">
          <p>{state?.phase === "endOfGame" ? t("recap.waiting") : t("recap.none")}</p>
        </div>
      </main>
    );
  }

  const { kills, deaths, assists, cs, durationS } = recap;
  const hasKda = kills !== null && deaths !== null && assists !== null;
  const champion = recap.championId === null ? DASH : championName(catalog, recap.championId, "");
  const image = recap.championId === null ? undefined : championImage(catalog, recap.championId, "");
  const result = recap.remake ? "recap.remake" : recap.win === null ? "recap.unknown" : recap.win ? "match.win" : "match.loss";

  return (
    <main className="recap" aria-label={t("recap.title")}>
      <div className="tl-bar card">
        <h1 className="label">{t("recap.title")}</h1>
      </div>
      <section className="card recap-head">
        <GameIcon src={image} fallback={<span className="tl-noimg" aria-hidden="true" />} />
        <div>
          <p className={`recap-result${recap.win ? " win" : ""}`}>{t(result)}</p>
          <p>
            <strong>{champion}</strong>
          </p>
          <p className="muted">
            {[recap.queueId === null ? null : queueName(recap.queueId), durationS === null ? null : duration(durationS)]
              .filter(Boolean)
              .join(" \u00b7 ")}
          </p>
        </div>
      </section>
      <dl className="card recap-stats">
        <Stat
          label={t("recap.kda")}
          value={hasKda ? `${kills} / ${deaths} / ${assists}` : DASH}
          hint={hasKda ? t("recap.ratio", { ratio: kdaRatio(kills, deaths, assists) }) : undefined}
        />
        <Stat
          label={t("recap.cs")}
          value={figure(cs)}
          hint={cs !== null && durationS !== null ? t("recap.perMin", { n: csPerMin(cs, durationS) }) : undefined}
        />
        <Stat label={t("recap.gold")} value={figure(recap.gold)} />
        <Stat label={t("recap.damage")} value={figure(recap.damage)} />
        <Stat label={t("recap.vision")} value={figure(recap.visionScore)} />
        <Stat label={t("recap.level")} value={figure(recap.level)} />
      </dl>
      {recap.items.length > 0 && (
        <section className="card" aria-label={t("recap.items")}>
          <h2 className="label">{t("recap.items")}</h2>
          <ul className="recap-items">
            {recap.items.map((id, i) => {
              const name = nameOr(catalog?.itemNames, id);
              return (
                <li key={`${id}-${i}`} title={name}>
                  <GameIcon src={catalog?.itemIcons[id]} fallback={<span aria-hidden="true">{initials(name)}</span>} />
                  <span className="sr-only">{name}</span>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {!recap.remake && <ScoreCard recap={recap} />}
    </main>
  );
}
