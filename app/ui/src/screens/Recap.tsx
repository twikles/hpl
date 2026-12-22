import Icon from "../components/Icon";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useBridge, type Bridge } from "../bridge";
import GameIcon from "../components/GameIcon";
import ScoreChip from "../components/profile/ScoreChip";
import Art from "../components/home/dash/Art";
import { splashOf } from "../components/home/dash/dash-data";
import EmptyBox from "../components/page/EmptyBox";
import PageHead from "../components/page/PageHead";
import { count, initials, nameOr } from "../format";
import type { LpRank } from "../generated/LpRank";
import type { PlayerScore } from "../generated/PlayerScore";
import type { Recap as RecapData } from "../generated/Recap";
import { t } from "../i18n";
import { championImage, championName, csPerMin, duration, kdaRatio, queueName, rankLabel } from "../profile-format";
import type { TabProps } from "../tabs";

const DASH = "\u2014";
/** Chiffre absent : un tiret à l'œil, « inconnu » au lecteur d'écran. */
const unknown = () => (
  <>
    <span aria-hidden="true">{DASH}</span>
    <span className="sr-only">{t("recap.figureUnknown")}</span>
  </>
);
const figure = (n: number | null) => (n === null ? unknown() : count(n));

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
  const page = await bridge.getHistory(puuid, 0, null, recap.gameId);
  const match = page.scores.find((s) => s.matchId.endsWith(`_${recap.gameId}`));
  return match?.players.find((p) => p.puuid === puuid) ?? null;
}

/** Notes déjà calculées, par partie : une réponse manquée plus tard ne les efface pas. */
const knownScores = new Map<number, PlayerScore>();
/** Pour les tests : repart sans note gardée. */
export const forgetScores = () => knownScores.clear();

type Score = { status: "loading" } | { status: "missing" } | { status: "ready"; score: PlayerScore };

/** Note /100 : la partie met un moment à arriver chez Riot, d'où le bouton « Réessayer » (jamais de relance en boucle). */
function ScoreCard({ recap }: { recap: RecapData }) {
  const bridge = useBridge();
  const [load, setLoad] = useState<Score>(() => {
    const kept = knownScores.get(recap.gameId);
    return kept ? { status: "ready", score: kept } : { status: "loading" };
  });
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    let alive = true;
    const kept = knownScores.get(recap.gameId);
    if (kept) {
      setLoad({ status: "ready", score: kept });
      return;
    }
    setLoad({ status: "loading" });
    fetchScore(bridge, recap)
      .then((score) => {
        if (score) knownScores.set(recap.gameId, score);
        if (alive) setLoad(score ? { status: "ready", score } : { status: "missing" });
      })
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

  const status = useRef<HTMLDivElement>(null);
  const retry = () => {
    // Le bouton disparaît avec la réponse : le focus passe à la zone qui l'annonce.
    status.current?.focus();
    setNonce((n) => n + 1);
  };

  return (
    <section className="card recap-score" aria-label={t("recap.score")}>
      <h2 className="label">{t("recap.score")}</h2>
      {/* Toujours présente : un lecteur d'écran n'annonce que les changements d'une zone déjà là. */}
      <div role="status" tabIndex={-1} ref={status}>
        {load.status === "loading" && <p className="muted">{t("recap.scoreLoading")}</p>}
        {load.status === "ready" && (
          <p className="recap-score-value">
            <ScoreChip score={load.score} />
            <span className="muted">
              {load.score.rank === 1 ? t("recap.scoreRankFirst") : t("recap.scoreRank", { rank: load.score.rank })}
            </span>
          </p>
        )}
        {load.status === "missing" && <p className="muted">{t("recap.scoreMissing")}</p>}
      </div>
      {load.status === "missing" && (
        <button type="button" className="seg wide" onClick={retry}>
          {t("recap.retry")}
        </button>
      )}
    </section>
  );
}

function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="recap-stat">
      <dt className="label">{label}</dt>
      <dd className="mono">{value}</dd>
      {hint && <dd className="muted recap-hint">{hint}</dd>}
    </div>
  );
}

/** Files des parties personnalisées (0, 31xx) : pas de récap garanti par le client. */
const isCustomQueue = (queue: number | null | undefined) =>
  queue === 0 || (queue != null && queue >= 3100 && queue <= 3199);
const rank = (r: LpRank) => t("recap.rank", { rank: rankLabel(r.tier, r.division), lp: r.lp });
/** `+18`, `−15` (vrai signe moins), `0`. */
const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `\u2212${-n}` : "0");

/** Récap de la partie qui vient de finir. */
export default function Recap({ state, catalog }: TabProps) {
  const bridge = useBridge();
  const recap = useRecap(bridge);
  const head = <PageHead icon={<Icon name="recap" size={22} />} title={t("recap.title")} subtitle={t("page.recap.sub")} />;

  if (!recap) {
    const empty =
      state?.phase !== "endOfGame" ? "recap.none" : isCustomQueue(state.queueId) ? "recap.custom" : "recap.waiting";
    return (
      <main className="page recap" aria-label={t("recap.title")}>
        {head}
        <EmptyBox>
          <p>{t(empty)}</p>
        </EmptyBox>
      </main>
    );
  }

  const { kills, deaths, assists, cs, durationS } = recap;
  const hasKda = kills !== null && deaths !== null && assists !== null;
  const champion = recap.championId === null ? DASH : championName(catalog, recap.championId, "");
  const image = recap.championId === null ? undefined : championImage(catalog, recap.championId, "");
  const result = recap.remake ? "recap.remake" : recap.win === null ? "recap.unknown" : recap.win ? "match.win" : "match.loss";

  return (
    <main className="page recap" aria-label={t("recap.title")}>
      {head}
      <section className="card recap-head">
        {recap.championId !== null && <Art className="dbox-art" src={splashOf(catalog, recap.championId, "")} />}
        <GameIcon src={image} fallback={<span className={catalog ? "tl-noimg" : "tl-noimg skel"} aria-hidden="true" />} />
        <div>
          <p className={`recap-result${recap.win ? " win" : ""}`}>{t(result)}</p>
          <p>
            {/* Sans catalogue : un bloc d'attente, jamais le numéro du champion. */}
            {catalog ? <strong>{champion}</strong> : <span className="skel recap-name" role="status" aria-label={t("tiles.loading")} />}
          </p>
          <p className="muted">
            {[recap.queueId === null ? null : queueName(recap.queueId), durationS === null ? null : duration(durationS)]
              .filter(Boolean)
              .join(" \u00b7 ")}
          </p>
        </div>
      </section>
      {recap.lp && (
        <section className="card recap-lp" aria-label={t("recap.lp")}>
          <h2 className="label">{t("recap.lp")}</h2>
          <p className={`mono recap-result${recap.lp.delta > 0 ? " win" : ""}`}>{t("recap.lpDelta", { n: signed(recap.lp.delta) })}</p>
          <p className="muted">
            {rank(recap.lp.before)} <span aria-hidden="true">{"\u2192"}</span>
            <span className="sr-only">{t("recap.then")}</span> {rank(recap.lp.after)}
          </p>
        </section>
      )}
      <dl className="card recap-stats">
        <Stat
          label={t("recap.kda")}
          value={hasKda ? `${kills} / ${deaths} / ${assists}` : unknown()}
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
            {!catalog
              ? recap.items.map((_, i) => (
                  <li key={i} aria-hidden="true">
                    <span className="skel recap-item" />
                  </li>
                ))
              : recap.items.map((id, i) => {
              const name = nameOr(catalog.itemNames, id);
              return (
                <li key={`${id}-${i}`} title={name}>
                  <GameIcon src={catalog.itemIcons[id]} fallback={<span aria-hidden="true">{initials(name)}</span>} />
                  <span className="sr-only">{name}</span>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {recap.custom ? (
        <p className="card muted">{t("recap.scoreCustom")}</p>
      ) : (
        !recap.remake && <ScoreCard recap={recap} />
      )}
    </main>
  );
}
