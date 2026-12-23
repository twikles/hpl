import { useEffect, useState } from "react";
import { useBridge } from "../../bridge";
import { bracketTag, count, ROLE_LABEL } from "../../format";
import type { Catalog } from "../../generated/Catalog";
import type { MatchScores } from "../../generated/MatchScores";
import type { MatchSummary } from "../../generated/MatchSummary";
import type { RankAverages } from "../../generated/RankAverages";
import { numberFormat, plural, t, type TKey } from "../../i18n";
import { championName } from "../../profile-format";
import { lensGames, metric, rankRange } from "../lens/metrics";
import { compare, followUp, MIN_MINE, readFocus, SOLO, suggest, writeFocus, type FocusId, type Gap } from "./progress";

const format = (digits: number) => numberFormat({ minimumFractionDigits: digits, maximumFractionDigits: digits });
const one = format(1);
const two = format(2);
function show(id: FocusId, value: number): string {
  const { unit } = metric(id);
  return unit === "big" ? count(Math.round(value)) : (unit === "dec2" ? two : one).format(value);
}
const label = (id: FocusId) => t(`progress.metric.${id}` as TKey);
const per = (id: FocusId) => t(id === "deaths" ? "progress.perGame" : "progress.perMin");
const figure = (g: Gap) => t("progress.figure", { label: label(g.id), mine: show(g.id, g.mine), per: per(g.id), reference: show(g.id, g.reference) });

interface Props {
  /** Historique déjà chargé par le Récap : aucune partie n'est redemandée. */
  matches: readonly MatchSummary[];
  scores: readonly MatchScores[];
  puuid: string;
  /** Palier solo du joueur ; `null` : non classé. */
  tier: string | null;
  account: string;
  catalog: Catalog | null;
}

/** Après la partie : un point à travailler, au choix, puis son suivi. */
export default function Progress({ matches, scores, puuid, tier, account, catalog }: Props) {
  const bridge = useBridge();
  const [focus, setFocus] = useState(() => readFocus(account));
  const games = lensGames(matches, scores, puuid);
  // La dernière partie dit le champion et le rôle.
  const last = games[0];
  const role = last?.queueId === SOLO ? last.role : null;
  const same = role ? games.filter((g) => g.queueId === SOLO && g.championId === last!.championId && g.role === role) : [];
  const range = tier ? rankRange(tier) : null;
  const asked = !focus && range && same.length >= MIN_MINE ? `${last!.championId}:${role}:${range.min}:${range.max}` : "";
  const [answer, setAnswer] = useState<{ key: string; data: RankAverages } | null>(null);

  useEffect(() => {
    if (!asked) return;
    let alive = true;
    bridge
      .getChampionAverages(last!.championId, role!, range!.min, range!.max)
      .then((data) => alive && setAnswer({ key: asked, data }))
      // Pas de moyenne : on ne propose rien, le reste du Récap suffit.
      .catch((err: unknown) => console.error("get_champion_averages", err));
    return () => {
      alive = false;
    };
    // `asked` résume le champion, le rôle et la tranche.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bridge, asked]);

  const keep = (next: typeof focus) => {
    writeFocus(account, next);
    setFocus(next);
  };

  if (focus) {
    const next = followUp(games, focus);
    return (
      <section className="card progress" aria-label={t("progress.followed")}>
        <h2 className="label">{t("progress.followed")}</h2>
        <p className="progress-main">{label(focus.id)}</p>
        <p className="muted">
          {championName(catalog, focus.championId, focus.championName)} · {ROLE_LABEL[focus.role]}
        </p>
        <p>
          {next.mean === null
            ? t("progress.noGame")
            : t(plural(next.games) ? "progress.sinceMany" : "progress.sinceOne", { n: next.games, mean: show(focus.id, next.mean), per: per(focus.id) })}
        </p>
        <p className="muted">
          {t("progress.compare", { baseline: show(focus.id, focus.baseline), reference: show(focus.id, focus.reference) })}
          {next.values.length > 1 && ` ${t("progress.values", { values: next.values.slice(-5).map((v) => show(focus.id, v)).join(" · ") })}`}
        </p>
        {next.games > 0 && next.games < MIN_MINE && <p className="muted">{t("progress.tooFew", { min: MIN_MINE })}</p>}
        <button type="button" className="seg" onClick={() => keep(null)}>
          {t("progress.stop")}
        </button>
      </section>
    );
  }

  const averages = answer && answer.key === asked ? answer.data : null;
  const found = averages && suggest(compare(same, averages, role!));
  if (!found) return null;
  const { main, others } = found;
  const follow = (g: Gap) => (
    <button
      type="button"
      className="seg"
      aria-label={t("progress.followThis", { label: label(g.id) })}
      onClick={() =>
        keep({ id: g.id, championId: last!.championId, championName: last!.championName, role: role!, since: last!.at, baseline: g.mine, reference: g.reference })
      }
    >
      {t("progress.follow")}
    </button>
  );

  return (
    <section className="card progress" aria-label={t("progress.title")}>
      <h2 className="label">{t("progress.title")}</h2>
      <p className="progress-main">{figure(main)}</p>
      <p className="muted">
        {t("progress.sample", {
          n: main.games,
          champion: championName(catalog, last!.championId, last!.championName),
          role: ROLE_LABEL[role!],
          bracket: bracketTag(averages.bracket, averages.bracketMax),
          games: count(averages.games),
          patch: averages.patch,
        })}
        {averages.fromPreviousPatch && ` ${t("souls.previousPatch")}`}
      </p>
      <p className="muted">{t(`progress.confidence.${main.confidence}` as TKey)}</p>
      {follow(main)}
      {others.length > 0 && (
        <>
          <h3 className="label" id="progress-others">
            {t("progress.others")}
          </h3>
          <ul className="progress-others" aria-labelledby="progress-others">
            {others.map((g) => (
              <li key={g.id}>
                <span>{figure(g)}</span>
                {follow(g)}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
