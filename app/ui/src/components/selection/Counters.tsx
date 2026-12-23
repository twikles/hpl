import { useEffect, useState } from "react";
import { useBridge } from "../../bridge";
import { count, initials, pct, ROLE_LABEL } from "../../format";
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
import GameIcon from "../GameIcon";
import { entryOf, MIN_GAMES } from "./estimate";

/** Contres et choix généraux proposés au plus. */
const PICKS = 3;

const STEPS: Record<CounterStep, TKey> = {
  tier: "counters.stepTier",
  allRanks: "counters.stepAllRanks",
  twoPatches: "counters.stepTwoPatches",
};

interface Props {
  draft: Draft;
  catalog: Catalog | null;
  /** Tier list : devine la voie des adversaires et donne les choix généraux. */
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
export default function Counters({ draft, catalog, entries, loading, failed: listFailed, lane, tier, max, recent, mine, picked, onPick, onOpen }: Props) {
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

  const row = (id: number, winRate: number, games: number, tags: string[]) => (
    <li key={id}>
      <button type="button" onClick={() => lane && onOpen(id, lane)}>
        {face(id)}
        <span className="sx-cname">
          <strong>{name(id)}</strong>
          <small>{tags.join(" · ")}</small>
        </span>
        <span className="sx-crate">
          <strong>{pct(winRate)}</strong>
          <small>{t("champpage.games", { n: count(games) })}</small>
        </span>
      </button>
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
  // Sans tier list, ni adversaire deviné ni choix généraux : rien à conclure.
  else if (opponent === null && (loading || listFailed)) {
    if (mine === null) title = t("counters.general", { role: ROLE_LABEL[lane] });
    body = loading ? skeleton : null;
  } else if (mine !== null) {
    // Verrouillé : il ne reste que mon duel.
    const duel = advice?.locked;
    if (opponent === null) body = note(t("counters.noOpponent"));
    else if (!current) body = <span className="skel block" role="status" aria-label={t("common.loading")} />;
    else if (current.err !== undefined) body = note(errorText(current.err), current.err !== "not_found");
    else
      body = note(
        duel
          ? t("counters.locked", { mine: name(mine), theirs: name(opponent), winRate: pct(duel.winRate), games: count(duel.games), step: t(STEPS[duel.step]) })
          : t("counters.lockedNone", { mine: name(mine), theirs: name(opponent) }),
      );
  } else if (opponent === null) {
    title = t("counters.general", { role: ROLE_LABEL[lane] });
    const out = new Set([...(draft.bans ?? []), ...[...draft.allies, ...draft.enemies].filter((p) => !p.hovering).map((p) => p.championId)]);
    const best = entries
      .filter((e) => e.role === lane && e.games >= MIN_GAMES && !out.has(e.championId))
      .sort((a, b) => b.score - a.score)
      .slice(0, PICKS);
    body =
      best.length >= 2 ? (
        <ul className="sx-clist" aria-label={t("counters.list")}>
          {best.map((e) => row(e.championId, e.winRate, e.games, [t("counters.tierlist", { grade: e.grade })]))}
        </ul>
      ) : (
        note(t("counters.noGeneral"))
      );
  } else if (!current) {
    title = t("counters.against", { name: name(opponent), role: ROLE_LABEL[lane] });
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
      title = t("counters.against", { name: name(opponent), role: ROLE_LABEL[lane] });
      body = (
        <ul className="sx-clist" aria-label={t("counters.list")}>
          {picks.map((p) => row(p.duel.championId, p.duel.winRate, p.duel.games, [...(p.mine ? [t("counters.mine")] : []), t(STEPS[p.duel.step])]))}
        </ul>
      );
    }
  }

  return (
    <section className={mine === null ? "sx-counters" : "sx-counters locked"} aria-label={t("counters.title")}>
      <h3>{title}</h3>
      {/* Verrouillé, l'adversaire se choisit dans la liste à côté des rôles. */}
      {mine === null && enemies.length > 0 && (
        <div className="sx-who-vs" role="group" aria-label={t("counters.opponent")}>
          <span aria-hidden="true">{t("counters.opponent")}</span>
          {enemies.map((p) => (
            <button key={p.championId} type="button" aria-pressed={opponent === p.championId} aria-label={name(p.championId)} title={name(p.championId)} onClick={() => onPick(p.championId)}>
              {face(p.championId)}
            </button>
          ))}
        </div>
      )}
      {body}
      {mine !== null && opponent !== null && <small className="sx-cwarn">{t("counters.sameBuild")}</small>}
      {mine === null && advice && !advice.ownedChecked && advice.picks.length > 0 && <small className="sx-cwarn">{t("counters.unowned")}</small>}
    </section>
  );
}

function errorText(err: unknown): string {
  if (err === "not_found") return t("counters.unavailable");
  if (err === "unreachable") return t("counters.unreachable");
  return t("counters.failed");
}
