import { tip } from "../../ui/Tips";
import { useEffect, useState } from "react";
import { useBridge } from "../../bridge";
import { count, initials, pct, toned } from "../../format";
import type { Bracket } from "../../generated/Bracket";
import type { Catalog } from "../../generated/Catalog";
import type { ChampionSummary } from "../../generated/ChampionSummary";
import type { CounterAdvice } from "../../generated/CounterAdvice";
import type { CounterStep } from "../../generated/CounterStep";
import type { Draft } from "../../generated/Draft";
import type { Role } from "../../generated/Role";
import type { Tier } from "../../generated/Tier";
import type { TierEntry } from "../../generated/TierEntry";
import { t, type TKey } from "../../i18n";
import { championImage, championName } from "../../profile-format";
import { isTransient, useRetry } from "../../retry";
import Art from "../home/dash/Art";
import { centeredOf } from "../home/dash/dash-data";
import GameIcon from "../GameIcon";
import PickCard from "./PickCard";
import { entryOf } from "./estimate";

const STEPS: Record<CounterStep, TKey> = {
  tier: "counters.stepTier",
  allRanks: "counters.stepAllRanks",
  twoPatches: "counters.stepTwoPatches",
};

interface Props {
  draft: Draft;
  catalog: Catalog | null;
  /** Tier list : devine la voie des adversaires. */
  entries: TierEntry[];
  /** La tier list n'est pas encore là. */
  loading: boolean;
  /** Elle n'a pas pu être lue : « Ton choix » le dit, rien à répéter ici. */
  failed: boolean;
  /** Ma voie ; `null` tant qu'on ne la connaît pas. */
  lane: Role | null;
  tier: Bracket | null;
  max: Tier | null;
  /** Champions des parties récentes (« tes champions »). */
  recent: ChampionSummary[];
  /** Mon champion une fois verrouillé. */
  mine: number | null;
  /** Le build affiché est déjà calculé contre un adversaire. */
  matchup?: boolean;
  /** Adversaire choisi à la main ; `null` : deviné. */
  picked: number | null;
  onPick(championId: number): void;
  /** Affiche le build d'un champion : rien n'est sélectionné ni importé. */
  onOpen(championId: number, role: Role): void;
}

/** Adversaires dont le champion est pris. */
export const revealed = (draft: Draft) => draft.enemies.filter((p) => p.championId !== 0 && !p.hovering);

/** Celui choisi à la main, sinon celui dont la voie la plus jouée est la mienne. */
export function opponentOf(draft: Draft, entries: TierEntry[], lane: Role | null, picked: number | null): number | null {
  const enemies = revealed(draft);
  if (enemies.some((p) => p.championId === picked)) return picked;
  const guessed = enemies
    .map((p) => entryOf({ ...p, role: null }, entries))
    .filter((e): e is TierEntry => e !== undefined && e.role === lane)
    .sort((a, b) => b.games - a.games)[0];
  return guessed?.championId ?? null;
}

type Loaded = { key: string; advice: CounterAdvice | null; err?: unknown };

/** Contres à l'adversaire de voie. La place est réservée dès le début. */
export default function Counters({ draft, catalog, entries, loading, failed: listFailed, lane, tier, max, recent, mine, matchup, picked, onPick, onOpen }: Props) {
  const bridge = useBridge();
  const enemies = revealed(draft);
  const opponent = opponentOf(draft, entries, lane, picked);

  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const target = opponent !== null && lane !== null ? `${opponent}:${lane}:${tier}:${max}` : null;
  // Ce que le cœur exclut du conseil : un changement le redemande.
  const taken = [...draft.allies, ...draft.enemies].map((p) => `${p.championId}${p.hovering ? "?" : ""}`).join(",");
  const state = `${taken}|${draft.bans?.join(",") ?? ""}|${recent.map((c) => `${c.championId}x${c.games}`).join(",")}`;
  const failed = loaded?.key === target && loaded?.err !== undefined;
  const [tick, retry] = useRetry(failed ? (isTransient(loaded.err) ? "transient" : "done") : loaded?.key === target ? "done" : "pending");

  useEffect(() => {
    if (opponent === null || lane === null || target === null) return;
    let alive = true;
    bridge
      .getCounters(opponent, lane, tier, max, recent)
      .then((advice) => alive && setLoaded({ key: target, advice }))
      .catch((err: unknown) => {
        console.error("get_counters", err);
        if (alive) setLoaded({ key: target, advice: null, err });
      });
    return () => {
      alive = false;
    };
    // `state` résume `draft` et `recent`, dont les identités changent à chaque évènement.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bridge, target, state, tick]);

  const current = loaded && loaded.key === target ? loaded : null;
  const advice = current?.advice ?? null;
  const name = (id: number) => championName(catalog, id, "");

  const face = (id: number) => (
    <span className="sx-face" aria-hidden="true">
      <GameIcon src={championImage(catalog, id, "")} fallback={initials(name(id))} />
    </span>
  );

  const card = (id: number, winRate: number, games: number, mineTag: boolean, step: string) => (
    <li key={id}>
      <PickCard
        championId={id}
        name={name(id)}
        catalog={catalog}
        value={pct(winRate)}
        thin={!toned(games)}
        badge={mineTag ? t("counters.mine") : undefined}
        detail={`${t("champpage.games", { n: count(games) })} · ${step}`}
        onClick={() => lane && onOpen(id, lane)}
      />
    </li>
  );

  const note = (text: string, again?: boolean) => (
    <div className="sx-cnote">
      <p role={again ? "alert" : "status"}>{text}</p>
      {again && (
        <button type="button" className="seg" onClick={retry}>
          {t("common.retry")}
        </button>
      )}
    </div>
  );

  let title: string = t("counters.title");
  let body;
  const skeleton = (
    <div className="sx-skel-list" role="status" aria-label={t("common.loading")}>
      <span className="skel block" />
      <span className="skel block" />
      <span className="skel block" />
    </div>
  );
  if (lane === null) body = note(t("counters.noLane"));
  // Sans tier list, l'adversaire ne se devine pas : rien à conclure.
  else if (opponent === null && (loading || listFailed)) {
    // Personne à désigner non plus : la panne est déjà dite plus bas.
    if (!loading && mine === null && enemies.length === 0) return null;
    if (listFailed) title = t("pick.who");
    body = loading ? skeleton : null;
  } else if (mine !== null) {
    // Verrouillé : il ne reste que mon duel.
    const duel = advice?.locked;
    if (opponent === null) body = note(t("counters.noOpponent"));
    else if (!current) body = <span className="skel block" role="status" aria-label={t("common.loading")} />;
    else if (current.err !== undefined) body = note(errorText(current.err), current.err !== "not_found");
    else
      body = duel ? (
        <div className="versus-art">
          <Art src={centeredOf(catalog, mine, "")} />
          <Art src={centeredOf(catalog, opponent, "")} />
          <p role="status">
            <span className="sr-only">
              {t("counters.locked", { mine: name(mine), theirs: name(opponent), winRate: pct(duel.winRate), games: count(duel.games), step: t(STEPS[duel.step]) })}
            </span>
            <strong className={toned(duel.games) && Math.abs(duel.winRate - 0.5) >= 0.01 ? (duel.winRate > 0.5 ? "up" : "down") : undefined} aria-hidden="true">
              {pct(duel.winRate)}
            </strong>
            <small aria-hidden="true">
              {t("champpage.games", { n: count(duel.games) })} · {t(STEPS[duel.step])}
            </small>
          </p>
          <b aria-hidden="true">{name(mine)}</b>
          <b aria-hidden="true">{name(opponent)}</b>
        </div>
      ) : (
        note(t("counters.lockedNone", { mine: name(mine), theirs: name(opponent) }))
      );
  } else if (opponent === null) {
    // « Ton choix » classe déjà tous les champions : rien à répéter ici.
    if (enemies.length === 0) return null;
    title = t("pick.who");
    body = null;
  } else if (!current) {
    title = t("pick.good", { name: name(opponent) });
    body = skeleton;
  } else if (current.err !== undefined) {
    body = note(errorText(current.err), current.err !== "not_found");
  } else {
    const picks = advice?.picks ?? [];
    if (picks.length === 0) body = note(t("counters.none"));
    else if (picks.length === 1) {
      // Règle Riot : plusieurs choix, sinon ce n'est qu'un chiffre.
      const d = picks[0]!.duel;
      body = note(t("counters.single", { name: name(d.championId), theirs: name(opponent), winRate: pct(d.winRate), games: count(d.games), step: t(STEPS[d.step]) }));
    } else {
      title = t("pick.good", { name: name(opponent) });
      body = (
        <ul className="pk-row" aria-label={t("counters.list")}>
          {picks.slice(0, 4).map((p) => card(p.duel.championId, p.duel.winRate, p.duel.games, p.mine, t(STEPS[p.duel.step])))}
        </ul>
      );
    }
  }

  return (
    <section className={mine === null ? "pk-group" : "sx-counters locked"} aria-label={t("counters.title")}>
      {mine !== null ? (
        <h3>{title}</h3>
      ) : (
        <header className="pk-title">
          <h3>{title}</h3>
          {opponent !== null && <small>{t("pick.goodWhy")}</small>}
          {/* Verrouillé, l'adversaire se choisit dans la liste à côté des rôles. */}
          {enemies.length > 0 && (
            <div className="sx-who-vs" role="group" aria-label={t("counters.opponent")}>
              {opponent !== null && <span aria-hidden="true">{t("counters.opponent")}</span>}
              {enemies.map((p) => (
                <button key={p.championId} type="button" aria-pressed={opponent === p.championId} aria-label={name(p.championId)} {...tip(name(p.championId))} onClick={() => onPick(p.championId)}>
                  {face(p.championId)}
                </button>
              ))}
            </div>
          )}
        </header>
      )}
      {body}
      {mine !== null && opponent !== null && !matchup && <small className="sx-cwarn">{t("counters.sameBuild")}</small>}
      {mine === null && advice && !advice.ownedChecked && advice.picks.length > 0 && <small className="sx-cwarn">{t("counters.unowned")}</small>}
    </section>
  );
}

function errorText(err: unknown): string {
  if (err === "not_found") return t("counters.unavailable");
  if (err === "unreachable") return t("counters.unreachable");
  return t("counters.failed");
}
