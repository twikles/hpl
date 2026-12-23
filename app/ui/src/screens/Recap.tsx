import CopyImage from "../components/CopyImage";
import Icon from "../components/Icon";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useAccounts } from "../account";
import { useBridge, type Bridge } from "../bridge";
import GameIcon from "../components/GameIcon";
import MatchDetail from "../components/match/MatchDetail";
import type { OpenMatch } from "../components/match/match-data";
import ScoreChip from "../components/profile/ScoreChip";
import Art from "../components/home/dash/Art";
import { centeredOf } from "../components/home/dash/dash-data";
import EmptyBox from "../components/page/EmptyBox";
import PageHead from "../components/page/PageHead";
import { NO_LANES } from "../components/postgame/moments";
import PostGame from "../components/postgame/PostGame";
import { count, initials, nameOr } from "../format";
import type { HistoryPage } from "../generated/HistoryPage";
import type { LpRank } from "../generated/LpRank";
import type { RiotId } from "../generated/RiotId";
import type { PlayerScore } from "../generated/PlayerScore";
import type { Recap as RecapData } from "../generated/Recap";
import { t } from "../i18n";
import { championImage, championName, csPerMin, duration, kdaRatio, queueName, rankLabel, since } from "../profile-format";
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
const knownMatches = new Map<string, OpenMatch>();
const knownScores = new Map<string, PlayerScore>();
/** Historique lu avec la partie : sert à « Un point à travailler » sans autre demande. */
type Recent = Pick<HistoryPage, "matches" | "scores" | "puuid"> & { tier: string | null };
const knownRecent = new Map<string, Recent>();
/** Pour les tests : repart sans rien de gardé. */
export const forgetScores = () => {
  knownScores.clear();
  knownMatches.clear();
  knownRecent.clear();
};

type Score = { status: "loading" } | { status: "missing" } | { status: "ready"; score: PlayerScore };
const idText = (id: RiotId) => `${id.gameName}#${id.tagLine}`;
const sameId = (a: RiotId, b: RiotId) => idText(a).toLowerCase() === idText(b).toLowerCase();

/** `gameId` `null` : la dernière partie de l'historique de ce compte. Le puuid du client local n'est pas celui de l'API. */
async function lookUp(
  bridge: Bridge,
  account: RiotId | null,
  gameId: number | null,
): Promise<{ id?: RiotId; open?: OpenMatch; score?: PlayerScore; recent?: Recent }> {
  const id = account ?? (await bridge.getMyRiotId())?.riotId;
  if (!id) return {};
  const { puuid, solo } = await bridge.getProfile(id.gameName, id.tagLine);
  const page = await bridge.getHistory(puuid, 0, null, gameId ?? undefined);
  const match = gameId === null ? page.matches[0] : page.matches.find((m) => m.matchId.endsWith(`_${gameId}`));
  const players = page.scores.find((s) =>
    gameId === null ? s.matchId === match?.matchId : s.matchId.endsWith(`_${gameId}`),
  )?.players;
  return {
    id,
    open: match && { match, puuid, scores: players },
    score: players?.find((p) => p.puuid === puuid),
    recent: { puuid, matches: page.matches, scores: page.scores, tier: solo?.tier ?? null },
  };
}

type Found = { key: string; id?: RiotId; open?: OpenMatch; recent?: Recent; score: Score };

/**
 * Une seule lecture de l'historique pour le détail et la note ; la partie met un
 * moment à arriver chez Riot, d'où « Réessayer » (jamais de relance en boucle).
 * `key` (compte et partie) `null` : rien à chercher.
 */
function useGame(bridge: Bridge, account: RiotId | null, gameId: number | null, key: string | null) {
  const [found, setFound] = useState<Found | null>(null);
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    // Une partie précise déjà retrouvée ne se redemande pas ; « la dernière » peut avoir changé.
    if (key === null || (gameId !== null && knownScores.has(key) && knownMatches.has(key))) return;
    let alive = true;
    setFound({ key, score: { status: "loading" } });
    lookUp(bridge, account, gameId)
      .then(({ id, open, score, recent }) => {
        if (open) knownMatches.set(key, open);
        if (recent) knownRecent.set(key, recent);
        if (score && gameId !== null) knownScores.set(key, score);
        if (alive) setFound({ key, id, open, recent, score: score ? { status: "ready", score } : { status: "missing" } });
      })
      .catch((err: unknown) => {
        console.error("dernière partie", err);
        if (alive) setFound({ key, score: { status: "missing" } });
      });
    return () => {
      alive = false;
    };
    // La clé dit le compte et la partie : un nouvel objet pour les mêmes ne relance rien.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bridge, key, nonce]);
  const current = found?.key === key ? found : null;
  const kept = key === null ? undefined : knownScores.get(key);
  const score: Score = kept ? { status: "ready", score: kept } : (current?.score ?? { status: "loading" });
  return {
    open: key === null ? null : (current?.open ?? knownMatches.get(key) ?? null),
    recent: key === null ? null : (current?.recent ?? knownRecent.get(key) ?? null),
    id: current?.id,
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
  const accounts = useAccounts();
  const known = useRecap(bridge);
  // Le récap suit le compte actif, celui du menu. Le bloc de fin de partie, lui, est
  // toujours celui du compte connecté au client : les deux peuvent différer.
  const active = accounts?.active.riotId ?? null;
  const waiting = known === undefined || (accounts !== null && !accounts.state);
  const played = known?.gameName && known.tagLine ? { gameName: known.gameName, tagLine: known.tagLine } : null;
  const elsewhere = active !== null && played !== null && !sameId(active, played) ? played : null;
  const recap = elsewhere ? null : (known ?? null);
  const wanted = active ?? played;
  // Partie personnalisée ou annulée : rien à chercher. En fin de partie sans chiffres, pas l'ancienne partie.
  const skip =
    waiting || (recap ? recap.custom || recap.remake : elsewhere === null && state?.phase === "endOfGame");
  const gameId = recap?.gameId ?? null;
  const key = skip ? null : `${wanted ? idText(wanted).toLowerCase() : ""}|${gameId ?? "last"}`;
  const { open: last, recent, id, score, retry } = useGame(bridge, wanted, gameId, key);
  const account = wanted ?? id;
  const head = <PageHead icon={<Icon name="recap" size={22} />} title={t("recap.title")} subtitle={t("page.recap.sub")} />;

  const linked = elsewhere && accounts?.state?.accounts.some((a) => sameId(a.riotId, elsewhere));
  const other = elsewhere && (
    <div className="card recap-other" role="status">
      <p>{t("recap.otherAccount", { account: idText(elsewhere) })}</p>
      {linked && (
        <button type="button" className="seg" onClick={() => void accounts?.switchTo(elsewhere)}>
          {t("recap.switch", { account: idText(elsewhere) })}
        </button>
      )}
    </div>
  );
  const which = (text: string) => <p className="muted recap-which">{text}</p>;

  // L'écran d'après-partie dès que la partie est dans l'historique ; en attendant, les chiffres du client.
  if (last) {
    const openPlayer = (id: RiotId) => {
      onSearch(id);
      onNavigate("profile");
    };
    const me = last.match.participants.find((x) => x.puuid === last.puuid);
    const copy = me && (
      <CopyImage
        card={() => ({
          title: championName(catalog, me.championId, me.championName),
          subtitle: [t(last.match.remake ? "recap.remake" : me.win ? "match.win" : "match.loss"), queueName(last.match.queueId), duration(last.match.durationS)].join(" \u00b7 "),
          image: championImage(catalog, me.championId, me.championName),
          rows: [
            [t("recap.kda"), `${me.kills} / ${me.deaths} / ${me.assists}`],
            [t("recap.cs"), count(me.cs)],
            [t("recap.gold"), count(me.gold)],
            [t("recap.damage"), count(me.damage)],
          ],
        })}
      />
    );
    const notes = (
      <>
        {account &&
          which(
            recap
              ? t("recap.justFinished", { account: idText(account) })
              : t("recap.latest", {
                  account: idText(account),
                  queue: queueName(last.match.queueId),
                  when: since(last.match.gameCreation, Date.now()),
                }),
          )}
        {!recap && which(t("recap.customAbsent"))}
      </>
    );
    // ARAM : pas d'écran d'après-partie, le détail ordinaire reste.
    if (NO_LANES.includes(last.match.queueId))
      return (
        <main className="page recap detail" aria-label={t("recap.title")}>
          <PageHead icon={<Icon name="recap" size={22} />} title={t("recap.title")} subtitle={t("page.recap.sub")}>
            {copy}
          </PageHead>
          {other}
          {notes}
          <MatchDetail key={last.match.matchId} open={last} catalog={catalog} rank={null} lp={recap?.lp?.delta ?? null} onPlayer={openPlayer} />
        </main>
      );
    return (
      <main className="page recap postgame" aria-label={t("recap.title")}>
        {/* Même place que sans la partie (après le titre) : l'avis annoncé n'est pas recréé. */}
        {false}
        {other}
        <PostGame
          key={last.match.matchId}
          open={last}
          history={recent?.matches ?? [last.match]}
          catalog={catalog}
          tier={recent?.tier ?? null}
          lp={recap?.lp?.delta ?? null}
          onPlayer={openPlayer}
          coaching={state?.phase !== "champSelect" && state?.phase !== "inProgress"}
          footer={
            <>
              {copy}
              {notes}
            </>
          }
        />
      </main>
    );
  }

  if (!recap) {
    const empty = elsewhere
      ? "recap.none"
      : state?.phase !== "endOfGame"
        ? "recap.none"
        : isCustomQueue(state.queueId)
          ? "recap.custom"
          : "recap.waiting";
    return (
      <main className="page recap" aria-label={t("recap.title")}>
        {head}
        {other}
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
      <PageHead icon={<Icon name="recap" size={22} />} title={t("recap.title")} subtitle={t("page.recap.sub")}>
        {catalog && recap.championId !== null && (
          <CopyImage
            card={() => ({
              title: champion,
              subtitle: [t(result), recap.queueId === null ? null : queueName(recap.queueId), durationS === null ? null : duration(durationS)].filter(Boolean).join(" \u00b7 "),
              image,
              rows: [
                [t("recap.kda"), hasKda ? `${kills} / ${deaths} / ${assists}` : DASH],
                [t("recap.cs"), cs === null ? DASH : count(cs)],
                [t("recap.gold"), recap.gold === null ? DASH : count(recap.gold)],
                [t("recap.damage"), recap.damage === null ? DASH : count(recap.damage)],
              ],
            })}
          />
        )}
      </PageHead>
      {account && which(t("recap.justFinished", { account: idText(account) }))}
      <section className="card recap-head">
        {recap.championId !== null && <Art className="dbox-art" src={centeredOf(catalog, recap.championId, "")} />}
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
