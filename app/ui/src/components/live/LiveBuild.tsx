// Les builds du champion joué, sur « En cours » : des agrégats connus avant la partie,
// au choix du joueur. Rien n'y suit la partie et rien n'est choisi d'après elle.
import { useEffect, useState } from "react";
import { useBridge } from "../../bridge";
import { count, nameOr, pct, ROLE_LABEL } from "../../format";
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
import { useTabKeys } from "../../ui/tabs";
import { enough } from "../champion/enough";
import { Items, SkillOrder } from "../champion/Icons";
import GameIcon from "../GameIcon";

interface Props {
  championId: number;
  /** Voie probable ; `null` : la plus jouée du champion. */
  role: Role | null;
  /** Champion adverse de la même voie ; `null` s'il n'est pas connu. */
  opponentId: number | null;
  catalog: Catalog | null;
  tier: Bracket | null;
  max: Tier | null;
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

const SKILLS = ["Q", "W", "E", "R"] as const;

const optional = <T,>(asked: Promise<T>): Promise<T | null> =>
  asked.catch((err: unknown) => {
    if (err !== "not_found") console.error("builds en cours", err);
    return null;
  });

export default function LiveBuild({ championId, role, opponentId, catalog, tier, max }: Props) {
  const bridge = useBridge();
  const of = `${championId}:${role}`;
  const [data, setData] = useState<Data | null>(null);
  const [failure, setFailure] = useState<{ of: string; missing: boolean } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [picked, setPicked] = useState(0);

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
  // Le plus joué d'abord ; un serveur d'avant les builds n'en donne qu'un.
  const variants = shown
    ? shown.stats.builds.length > 0
      ? [...shown.stats.builds].sort((a, b) => b.games - a.games).slice(0, 3)
      : [{ runes: shown.stats.runes.value, core: shown.stats.coreItems.value, games: shown.stats.coreItems.games, winRate: shown.stats.coreItems.winRate }]
    : [];
  const versus = shown?.versus ?? null;
  const tabs = variants.length + (versus ? 1 : 0);
  const active = picked < tabs ? picked : 0;
  const tabKeys = useTabKeys(tabs, active, setPicked);

  const name = championName(catalog, championId, "");
  const icon = (id: number) => <GameIcon src={championImage(catalog, id, "") || undefined} fallback={<span className="tl-noimg" aria-hidden="true" />} />;
  const lane = role ?? shown?.stats.role;
  const foe = shown?.opponent ?? null;

  let body;
  if (!shown) {
    body =
      failure?.of === of ? (
        <div className="lv-message">
          {failure.missing ? (
            <p role="status">{t("livebuild.none")}</p>
          ) : (
            <>
              <p role="alert">{t("livebuild.failed")}</p>
              <button type="button" className="seg wide" onClick={() => setAttempt((n) => n + 1)}>
                {t("common.retry")}
              </button>
            </>
          )}
        </div>
      ) : (
        <div className="lv-message" role="status" aria-label={t("live.loading")} />
      );
  } else {
    const against = versus !== null && active === variants.length;
    // Départ, bottes et compétences : ceux du champion, sauf contre cet adversaire.
    const own = against ? versus : shown.stats;
    const core = against ? versus.coreItems.value : variants[active]!.core;
    const late = ([["livebuild.fourth", 3, 2], ["livebuild.fifth", 4, 3]] as const).map(([label, slot, most]) => ({
      label,
      rows: enough(shown.details?.itemSlots[slot] ?? [], shown.details?.games ?? 0)
        .filter((r) => !core.includes(r.value))
        .slice(0, most),
    }));
    const path = own.skillPath.value;
    body = (
      <>
        <div className="lv-tabs" role="tablist" aria-label={t("livebuild.builds")}>
          {variants.map((v, i) => (
            <button type="button" role="tab" key={i} id={`lv-tab-${i}`} aria-controls="lv-panel" aria-selected={active === i} {...tabKeys(i)} onClick={() => setPicked(i)}>
              <strong>
                {nameOr(catalog?.runeNames, v.runes.perkIds[0]!)}
                {v.core[0] !== undefined && ` · ${nameOr(catalog?.itemNames, v.core[0])}`}
              </strong>
              <span>
                <small className="lv-unit">{t("fiche.colWin")}</small> {pct(v.winRate)}
              </span>
            </button>
          ))}
          {versus && (
            <button type="button" role="tab" id={`lv-tab-${variants.length}`} aria-controls="lv-panel" aria-selected={against} {...tabKeys(variants.length)} onClick={() => setPicked(variants.length)}>
              <strong>{t("livebuild.versus", { name: championName(catalog, versus.versus!.championId, "") })}</strong>
              <span>{t("champpage.games", { n: count(versus.versus!.games) })}</span>
            </button>
          )}
        </div>
        <div className="lv-panel" role="tabpanel" id="lv-panel" aria-labelledby={`lv-tab-${active}`}>
          <div className="lv-items">
            <div role="group" aria-label={t("fiche.start")}>
              <h2>{t("fiche.start")}</h2>
              <Items ids={own.startItems.value} catalog={catalog} />
            </div>
            {own.boots && (
              <div role="group" aria-label={t("champpage.boots")}>
                <h2>{t("champpage.boots")}</h2>
                <Items ids={[own.boots.value]} catalog={catalog} />
              </div>
            )}
            <div role="group" aria-label={t("livebuild.core")} className="lv-core">
              <h2>{t("livebuild.core")}</h2>
              <Items ids={core} catalog={catalog} arrows />
            </div>
            {late.map(
              ({ label, rows }) =>
                rows.length > 0 && (
                  <div key={label} role="group" aria-label={t(label)} className="lv-late">
                    <h2>{t(label)}</h2>
                    <Items ids={rows.map((r) => r.value)} catalog={catalog} />
                  </div>
                ),
            )}
          </div>
          <div className="lv-skills">
            <SkillOrder order={own.skillMaxOrder} kit={shown.kit} label={t("champpage.order")} />
            {path.length > 0 && (
              <table aria-label={t("livebuild.skills")}>
                <thead>
                  <tr>
                    <td />
                    {path.map((_, level) => (
                      <th key={level} scope="col">
                        <span className="sr-only">{t("livebuild.level", { n: level + 1 })}</span>
                        <span aria-hidden="true">{level + 1}</span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {SKILLS.map((key) => (
                    <tr key={key}>
                      <th scope="row">{key}</th>
                      {path.map((skill, level) => (
                        <td key={level} className={skill === key ? "on" : undefined}>
                          {skill === key ? level + 1 : ""}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </>
    );
  }

  return (
    <section className="lv-build" aria-label={t("livebuild.builds")}>
      <div className="lv-duel">
        {icon(championId)}
        <strong>{name}</strong>
        {lane && <span className="muted">{ROLE_LABEL[lane]}</span>}
        {foe !== null && (
          <>
            <b>{t("livebuild.vs")}</b>
            {icon(foe)}
            <strong>{championName(catalog, foe, "")}</strong>
            {shown?.duel && (
              <span className="lv-rate">
                <small className="lv-unit">{t("fiche.colWin")}</small> {pct(shown.duel.winRate)} <span className="muted">· {t("champpage.games", { n: count(shown.duel.games) })}</span>
              </span>
            )}
          </>
        )}
      </div>
      {body}
    </section>
  );
}
