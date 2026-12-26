// Les builds du champion joué, sur « En cours » : des agrégats connus avant la partie,
// au choix du joueur. Rien n'y suit la partie et rien n'est choisi d'après elle.
import { useEffect, useState, type ReactNode } from "react";
import { useBridge } from "../../bridge";
import { motion } from "motion/react";
import { completeSkillPath, count, nameOr, pct, ROLE_LABEL } from "../../format";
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
import { useTabKeys } from "../../ui/tabs";
import { enough } from "../champion/enough";
import { ItemIcon } from "../champion/Icons";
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
  /** Une ligne sous le nom : partie pas encore visible, actualisation ratée. */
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
    const against = versus !== null && active === variants.length;
    // Départ, bottes et compétences : ceux du champion, sauf contre cet adversaire.
    const own = against ? versus : shown.stats;
    const core = against ? versus.coreItems.value : variants[active]!.core;
    const late = ([["livebuild.fourth", 3, 2], ["livebuild.fifth", 4, 3]] as const).map(([label, slot, most]) => ({
      label,
      rows: enough(shown.details?.itemSlots[slot] ?? [], shown.details?.games ?? 0)
        .filter((r) => !core.includes(r.value) && r.value !== own.boots?.value)
        .slice(0, most),
    }));
    // Sans chemin connu, aucun niveau : compléter à partir de rien l'inventerait.
    const path = own.skillPath.value.length > 0 ? completeSkillPath(own.skillPath.value, own.skillMaxOrder) : [];
    const starts = [...new Set(own.startItems.value)].map((id) => ({ id, n: own.startItems.value.filter((x) => x === id).length }));
    const orders = ["lx.maxFirst", "lx.maxSecond", "lx.maxLast"] as const;
    const group = (name: string, items: ReactNode, cls?: string) => (
      <div role="group" aria-label={name} className={cls}>
        <h3>{name}</h3>
        <div>{items}</div>
      </div>
    );
    // La rune maîtresse distingue les builds ; la même sur deux builds, c'est le premier objet.
    const rune = (v: (typeof variants)[number]) => nameOr(catalog?.runeNames, v.runes.perkIds[0]!);
    const first = (v: (typeof variants)[number]) => (v.core[0] === undefined ? "" : nameOr(catalog?.itemNames, v.core[0]));
    const label = (v: (typeof variants)[number]) => (variants.filter((x) => x.runes.perkIds[0] === v.runes.perkIds[0]).length > 1 && first(v) ? first(v) : rune(v));
    const mark = (i: number) => active === i && <motion.i layoutId="lx-mark" transition={{ type: "spring", stiffness: 520, damping: 44 }} />;
    body = (
      <>
        <header>
          <div className="bp-tabs" role="tablist" aria-label={t("livebuild.builds")}>
            {variants.map((v, i) => (
              <button type="button" role="tab" key={i} id={`lv-tab-${i}`} aria-controls="lv-panel" aria-selected={active === i} {...tabKeys(i)} {...tip([rune(v), first(v), t("champpage.games", { n: count(v.games) })].filter(Boolean).join(" · "))} onClick={() => setPicked(i)}>
                <strong>{i === 0 ? t("lx.first") : variants.length === 2 ? t("lx.second") : t(i === 1 ? "lx.rank2" : "lx.rank3")}</strong>
                <small>
                  <span>{label(v)}</span>
                  <b>{` · ${t("lx.wins", { rate: pct(v.winRate) })}`}</b>
                </small>
                {mark(i)}
              </button>
            ))}
            {versus && (
              <button type="button" role="tab" id={`lv-tab-${variants.length}`} aria-controls="lv-panel" aria-selected={against} {...tabKeys(variants.length)} onClick={() => setPicked(variants.length)}>
                <strong>{t("livebuild.versus", { name: championName(catalog, versus.versus!.championId, "") })}</strong>
                <small>{t("champpage.games", { n: count(versus.versus!.games) })}</small>
                {mark(variants.length)}
              </button>
            )}
          </div>
        </header>
        <div className="lx-body" role="tabpanel" id="lv-panel" aria-labelledby={`lv-tab-${active}`}>
          <section className="lx-buy">
            <h2>{t("lx.buy")}</h2>
            <div>
              {group(
                t("lx.start"),
                starts.map(({ id, n }) => (
                  <span key={id} className="lx-it">
                    <ItemIcon id={id} catalog={catalog} />
                    {n > 1 && <kbd>{t("lx.times", { n })}</kbd>}
                  </span>
                )),
              )}
              {own.boots && group(t("lx.boots"), <ItemIcon id={own.boots.value} catalog={catalog} />)}
              {group(
                t("lx.core"),
                core.map((id, i) => (
                  <span key={`${id}-${i}`} className="lx-step">
                    <ItemIcon id={id} catalog={catalog} />
                    <span>
                      <b>{i + 1}</b> {nameOr(catalog?.itemNames, id)}
                    </span>
                  </span>
                )),
                "core",
              )}
              {late.map(
                ({ label, rows }, n) =>
                  rows.length > 0 && (
                    <div key={label} role="group" aria-label={t(label)} className="late">
                      <h3>{t(n === 0 ? "lx.fourth" : "lx.fifth")}</h3>
                      <div>
                        {rows.map((r) => (
                          <ItemIcon key={r.value} id={r.value} catalog={catalog} />
                        ))}
                      </div>
                    </div>
                  ),
              )}
            </div>
          </section>
          <section className="lx-skills">
            <h2>
              {t("lx.level")} <small>{t("lx.ult")}</small>
            </h2>
            <ol className="lx-order" aria-label={t("champpage.order")}>
              {own.skillMaxOrder.map((key, i) => {
                const ability = shown.kit.find((a) => a.key === key);
                return (
                  <li key={key}>
                    <span className="lx-it">
                      <GameIcon src={ability?.image} fallback={null} />
                      <kbd>{key}</kbd>
                    </span>
                    <span>
                      <strong>{ability?.name ?? key}</strong>
                      <small>{t(orders[i] ?? "lx.maxLast")}</small>
                    </span>
                  </li>
                );
              })}
            </ol>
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
      </>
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
                {t("lx.duel", { name, rate: pct(shown.duel.winRate) })} <small>{t("champpage.games", { n: count(shown.duel.games) })}</small>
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
