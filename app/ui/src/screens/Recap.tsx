import Icon from "../components/Icon";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useBridge, type Bridge } from "../bridge";
import GameIcon from "../components/GameIcon";
import MatchDetail from "../components/match/MatchDetail";
import type { OpenMatch } from "../components/match/match-data";
import ScoreChip from "../components/profile/ScoreChip";
import Art from "../components/home/dash/Art";
import { splashOf } from "../components/home/dash/dash-data";
import EmptyBox from "../components/page/EmptyBox";
import PageHead from "../components/page/PageHead";
import { count, initials, nameOr } from "../format";
import type { LpRank } from "../generated/LpRank";
import type { RiotId } from "../generated/RiotId";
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
function useRecap(bridge: Bridge): RecapData | null | undefined {
  // `undefined` : pas encore de réponse ; `null` : aucune fin de partie en attente.
  const [recap, setRecap] = useState<RecapData | null | undefined>(undefined);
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
      .catch((err: unknown) => {
        console.error("get_recap indisponible", err);
        if (alive && !gotEvent) setRecap(null);
      });
    return () => {
      alive = false;
      stop();
    };
  }, [bridge]);
  return recap;
}

/** Parties et notes déjà retrouvées : une réponse manquée plus tard ne les efface pas. */
const knownMatches = new Map<number, OpenMatch>();
const knownScores = new Map<number, PlayerScore>();
/** Pour les tests : repart sans rien de gardé. */
export const forgetScores = () => {
  knownScores.clear();
  knownMatches.clear();
};

type Score = { status: "loading" } | { status: "missing" } | { status: "ready"; score: PlayerScore };
/** Clé de la « dernière partie de l'historique », quand aucune fin de partie n'est connue. */
const LATEST = 0;

/** Riot ID, puis son dernier historique (le puuid du client local n'est pas celui de l'API). */
async function lookUp(bridge: Bridge, recap: RecapData | null): Promise<{ open?: OpenMatch; score?: PlayerScore }> {
  const id =
    recap?.gameName && recap.tagLine
      ? { gameName: recap.gameName, tagLine: recap.tagLine }
      : (await bridge.getMyRiotId())?.riotId;
  if (!id) return {};
  const { puuid } = await bridge.getProfile(id.gameName, id.tagLine);
  const page = await bridge.getHistory(puuid, 0, null, recap?.gameId);
  const match = recap ? page.matches.find((m) => m.matchId.endsWith(`_${recap.gameId}`)) : page.matches[0];
  const players = page.scores.find((s) =>
    recap ? s.matchId.endsWith(`_${recap.gameId}`) : s.matchId === match?.matchId,
  )?.players;
  return {
    open: match && { match, puuid, scores: players },
    score: players?.find((p) => p.puuid === puuid),
  };
}

/**
 * Une seule lecture de l'historique pour le détail et la note ; la partie met un
 * moment à arriver chez Riot, d'où « Réessayer » (jamais de relance en boucle).
 * `key` `null` : rien à chercher.
 */
function useGame(bridge: Bridge, recap: RecapData | null, key: number | null) {
  const [found, setFound] = useState<{ key: number; open?: OpenMatch; score: Score } | null>(null);
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    if (key === null || (key !== LATEST && knownScores.has(key) && knownMatches.has(key))) return;
    let alive = true;
    setFound({ key, score: { status: "loading" } });
    lookUp(bridge, recap)
      .then(({ open, score }) => {
        if (open) knownMatches.set(key, open);
        if (score && key !== LATEST) knownScores.set(key, score);
        if (alive) setFound({ key, open, score: score ? { status: "ready", score } : { status: "missing" } });
      })
      .catch((err: unknown) => {
        console.error("dernière partie", err);
        if (alive) setFound({ key, score: { status: "missing" } });
      });
    return () => {
      alive = false;
    };
    // Une autre partie relance la demande, pas un simple nouvel objet pour la même.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bridge, key, nonce]);
  const current = found?.key === key ? found : null;
  const kept = key === null ? undefined : knownScores.get(key);
  const score: Score = kept ? { status: "ready", score: kept } : (current?.score ?? { status: "loading" });
  return {
    open: key === null ? null : (current?.open ?? knownMatches.get(key) ?? null),
    score,
    retry: () => setNonce((n) => n + 1),
  };
}

/** Note /100 de la partie. */
function ScoreCard({ load, onRetry }: { load: Score; onRetry(): void }) {
  const status = useRef<HTMLDivElement>(null);
  const retry = () => {
    // Le bouton disparaît avec la réponse : le focus passe à la zone qui l'annonce.
    status.current?.focus();
    onRetry();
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
export default function Recap({ state, catalog, onSearch, onNavigate }: TabProps) {
  const bridge = useBridge();
  const known = useRecap(bridge);
  const recap = known ?? null;
  // Partie personnalisée ou annulée : rien à chercher. En fin de partie sans chiffres, pas l'ancienne partie.
  const skip = known === undefined || (recap ? recap.custom || recap.remake : state?.phase === "endOfGame");
  const { open: last, score, retry } = useGame(bridge, recap, skip ? null : (recap?.gameId ?? LATEST));
  const head = <PageHead icon={<Icon name="recap" size={22} />} title={t("recap.title")} subtitle={t("page.recap.sub")} />;

  // Le détail complet dès que la partie est dans l'historique ; en attendant, les chiffres du client.
  if (last) {
    const openPlayer = (id: RiotId) => {
      onSearch(id);
      onNavigate("profile");
    };
    return (
      <main className="page recap detail" aria-label={t("recap.title")}>
        {head}
        <MatchDetail
          key={last.match.matchId}
          open={last}
          catalog={catalog}
          rank={null}
          lp={recap?.lp?.delta ?? null}
          onPlayer={openPlayer}
        />
      </main>
    );
  }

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
        !recap.remake && <ScoreCard load={score} onRetry={retry} />
      )}
    </main>
  );
}
