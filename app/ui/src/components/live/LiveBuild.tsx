// Les builds du champion joué, sur « En cours » : des agrégats connus avant la partie,
// tous montrés. Rien n'y suit la partie et rien n'est choisi d'après elle.
import { Fragment, useEffect, useState, type ReactNode } from "react";
import { useBridge } from "../../bridge";
import { completeSkillPath, count, pct, ROLE_LABEL } from "../../format";
import type { Ability } from "../../generated/Ability";
import type { Bracket } from "../../generated/Bracket";
import type { Catalog } from "../../generated/Catalog";
import type { ChampionDetails } from "../../generated/ChampionDetails";
import type { ChampionStats } from "../../generated/ChampionStats";
import type { Matchup } from "../../generated/Matchup";
import type { Role } from "../../generated/Role";
import type { Tier } from "../../generated/Tier";
import { t } from "../../i18n";
import { championImage, championName } from "../../profile-format";
import { tip } from "../../ui/Tips";
import Arrow from "../build/Arrow";
import BuildPath from "../build/BuildPath";
import { withUsualSuites } from "../build/builds";
import GameIcon from "../GameIcon";
import RoleIcon from "../tierlist/RoleIcon";

interface Props {
  championId: number;
  /** Voie probable ; `null` : la plus jouée du champion. */
  role: Role | null;
  /** Champion adverse de la même voie ; `null` s'il n'est pas connu. */
  opponentId: number | null;
  catalog: Catalog | null;
  tier: Bracket | null;
  max: Tier | null;
  /** Une ligne sous le nom : actualisation ratée. */
  note?: ReactNode;
}

interface Data {
  /** Champion et voie demandés : les données d'un autre ne s'affichent pas. */
  of: string;
  opponent: number | null;
  stats: ChampionStats;
  /** Build contre l'adversaire, seulement quand le serveur en a assez. */
  versus: ChampionStats | null;
  details: ChampionDetails | null;
  duel: Matchup | null;
  kit: Ability[];
}

const optional = <T,>(asked: Promise<T>): Promise<T | null> =>
  asked.catch((err: unknown) => {
    if (err !== "not_found") console.error("builds en cours", err);
    return null;
  });

export default function LiveBuild({ championId, role, opponentId, catalog, tier, max, note }: Props) {
  const bridge = useBridge();
  const of = `${championId}:${role}`;
  const [data, setData] = useState<Data | null>(null);
  const [failure, setFailure] = useState<{ of: string; missing: boolean } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    setFailure(null);
    const vs = role === null ? null : opponentId;
    bridge
      .getChampionStats(championId, role, tier, max)
      .then(async (stats) => {
        const lane = role ?? stats.role;
        const [versus, details, duels, kit] = await Promise.all([
          vs === null ? null : optional(bridge.getChampionStats(championId, lane, tier, max, vs)),
          optional(bridge.getChampionDetails(championId, lane, tier, max)),
          vs === null ? null : optional(bridge.getChampionMatchups(championId, lane, tier, max)),
          optional(bridge.getChampionKit(championId)),
        ]);
        if (!alive) return;
        setData({
          of,
          opponent: vs,
          stats,
          versus: versus?.versus ? versus : null,
          details,
          duel: duels?.matchups.find((m) => m.opponentId === vs) ?? null,
          kit: kit ?? [],
        });
      })
      .catch((err: unknown) => {
        if (!alive) return;
        if (err !== "not_found") console.error("get_champion_stats", err);
        setFailure({ of, missing: err === "not_found" });
      });
    return () => {
      alive = false;
    };
  }, [bridge, championId, role, opponentId, tier, max, attempt]);

  const shown = data?.of === of ? data : null;
  const name = championName(catalog, championId, "");
  const icon = (id: number) => <GameIcon src={championImage(catalog, id, "") || undefined} fallback={<span className="tl-noimg" aria-hidden="true" />} />;
  const lane = role ?? shown?.stats.role;
  const foe = shown?.opponent ?? null;

  let body;
  if (!shown) {
    body =
      failure?.of === of ? (
        <div className="lx-message">
          {failure.missing ? (
            <p role="status">{t("livebuild.none")}</p>
          ) : (
            <>
              <p role="alert">{t("livebuild.failed")}</p>
              <button type="button" className="kb" onClick={() => setAttempt((n) => n + 1)}>
                {t("common.retry")}
              </button>
            </>
          )}
        </div>
      ) : (
        <div className="lx-message" role="status" aria-label={t("live.loading")}>
          <span className="skel block" />
          <span className="skel block" />
        </div>
      );
  } else {
    // Le build contre l'adversaire quand il est connu, puis ce qui se joue d'habitude.
    const own = shown.versus ? withUsualSuites(shown.versus, shown.stats) : shown.stats;
    // Sans chemin connu, aucun niveau : compléter à partir de rien l'inventerait.
    const path = own.skillPath.value.length > 0 ? completeSkillPath(own.skillPath.value, own.skillMaxOrder) : [];
    body = (
      <div className="lx-body">
        <BuildPath stats={own} details={shown.details} catalog={catalog} />
        <section className="lx-skills">
          <h3>{t("build.skills")}</h3>
          <div className="bp-items" role="img" aria-label={t("champpage.order") + " : " + own.skillMaxOrder.join(", ")}>
            {own.skillMaxOrder.map((key, i) => (
              <Fragment key={key}>
                {i > 0 && <Arrow />}
                <span className="it key-cap" {...tip(shown.kit.find((a) => a.key === key)?.name)}>
                  <GameIcon src={shown.kit.find((a) => a.key === key)?.image} fallback={null} />
                  <kbd>{key}</kbd>
                </span>
              </Fragment>
            ))}
          </div>
          {path.length > 0 && (
            <ol className="bp-levels" role="img" aria-label={t("skills.aria", { path: path.join(" ") })}>
              {path.map((k, i) => (
                <li key={i} className={k === "R" ? "r" : k === own.skillMaxOrder[0] ? "first" : undefined}>
                  <small>{i + 1}</small>
                  {k}
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
    );
  }

  return (
    <section className="lx-game" aria-label={t("livebuild.builds")}>
      <div className="lx-hero">
        {lane && (
          <p className="star-lane">
            <RoleIcon role={lane} /> {ROLE_LABEL[lane]}
          </p>
        )}
        <h2>{name}</h2>
        {foe !== null && (
          <p className="lx-foe">
            {t("lx.against")} {icon(foe)} <strong>{championName(catalog, foe, "")}</strong>
            {shown?.duel && (
              <span>
                {pct(shown.duel.winRate)} <small>{t("champpage.games", { n: count(shown.duel.games) })}</small>
              </span>
            )}
          </p>
        )}
        {note}
      </div>
      <div className="bp lx-panel">{body}</div>
    </section>
  );
}
