import { Fragment, useState, type ReactNode } from "react";
import { SlideMark } from "../ui/slide";
import { completeSkillPath, count, nameOr } from "../format";
import type { Ability } from "../generated/Ability";
import type { AppState } from "../generated/AppState";
import type { Catalog } from "../generated/Catalog";
import type { ChampionDetails } from "../generated/ChampionDetails";
import type { ChampionStats } from "../generated/ChampionStats";
import type { FlashKey } from "../generated/FlashKey";
import { t, type TKey } from "../i18n";
import { championName, runeTitle } from "../profile-format";
import Arrow from "../components/build/Arrow";
import BuildCard, { buildHint } from "../components/build/BuildCard";
import BuildPath from "../components/build/BuildPath";
import { buildsOf } from "../components/build/builds";
import GameIcon from "../components/GameIcon";
import { tip } from "../ui/Tips";
import { useTabKeys } from "../ui/tabs";
import { Group } from "./Draft";

const VIEWS = ["build", "runes", "items", "duel", "pros", "teams"] as const;
export type BuildView = (typeof VIEWS)[number];
/** Identifiant Data Dragon du Saut éclair. */
const FLASH = 4;

interface Props {
  state: AppState;
  /** Stats avec le build choisi appliqué. */
  stats: ChampionStats | null;
  details: ChampionDetails | null;
  catalog: Catalog | null;
  kit: Ability[];
  flashKey: FlashKey | null;
  onSwap(): void;
  onChoose(runes: number, core: number): void;
  /** Bouton d'import et son résultat. */
  tools?: ReactNode;
  /** À la place du build tant qu'il n'y en a pas : chargement, erreur, rôle sans données. */
  empty: ReactNode;
  /** Contenu des onglets de détail ; absent : pas d'onglet. */
  views: Partial<Record<Exclude<BuildView, "build">, ReactNode>>;
}

/** Sous le champion : tout ce qu'il faut pour jouer, sans changer d'onglet ; le reste est derrière. */
export default function BuildPanel({ state, stats, details, catalog, kit, flashKey, onSwap, onChoose, tools, empty, views }: Props) {
  const [view, setView] = useState<BuildView>("build");
  const shown = VIEWS.filter((v) => v === "build" || views[v]);
  const current = shown.includes(view) ? view : "build";
  const keys = useTabKeys(shown.length, shown.indexOf(current), (i) => setView(shown[i]!));
  return (
    <section className="bp" aria-label={t("champion.aria")}>
      <header>
        <div className="bp-tabs" role="tablist" aria-label={t("scene.tabs")}>
          {shown.map((v, i) => (
            <button key={v} type="button" role="tab" {...keys(i)} aria-selected={v === current} onClick={() => setView(v)}>
              {t(`scene.tab.${v}` as TKey)}
              {v === current && <SlideMark group="build" />}
            </button>
          ))}
        </div>
        {tools}
      </header>
      <div key={current} className={`bp-body ${current}`} role="tabpanel" aria-label={t(`scene.tab.${current}` as TKey)}>
        {current !== "build" ? views[current] : stats ? <Summary {...{ state, stats, details, catalog, kit, flashKey, onSwap, onChoose }} /> : empty}
      </div>
    </section>
  );
}

function Summary({ state, stats, details, catalog, kit, flashKey, onSwap, onChoose }: Omit<Props, "tools" | "views" | "empty" | "stats"> & { stats: ChampionStats }) {
  const { labels, buildChoice } = state;
  const runeIcon = (id: number) => labels?.runeIcons?.[id] ?? catalog?.runeIcons?.[id];
  const runeName = (id: number) => nameOr(labels?.runeNames, id);
  // Les libellés de la partie d'abord : le catalogue peut ne pas être encore là.
  const known = {
    ...catalog,
    itemNames: { ...catalog?.itemNames, ...labels?.itemNames },
    itemIcons: { ...catalog?.itemIcons, ...labels?.itemIcons },
    runeNames: { ...catalog?.runeNames, ...labels?.runeNames },
    runeIcons: { ...catalog?.runeIcons, ...labels?.runeIcons },
  } as Catalog;
  const base = state.stats!;
  const builds = buildsOf(base);
  const picked = builds[buildChoice.runes] ? buildChoice.runes : 0;
  const page = stats.runes.value;
  const spells = [...stats.spells.value];
  const flash = spells.indexOf(FLASH);
  if (flash >= 0 && flashKey && flash !== (flashKey === "D" ? 0 : 1)) spells.reverse();

  const path = completeSkillPath(stats.skillPath.value, stats.skillMaxOrder);

  const rune = (id: number, cls: string) => (
    <span key={`${cls}${id}`} className={cls} {...tip(runeTitle(catalog, id, runeName(id)))}>
      <GameIcon src={runeIcon(id)} fallback={null} />
      <span className="sr-only">{runeName(id)}</span>
    </span>
  );

  return (
    <>
      {base.versus && <p className="sr-only">{t("draft.against", { name: championName(catalog, base.versus.championId, ""), n: count(base.versus.games) })}</p>}
      {(base.fromPreviousPatch || base.lowData) && (
        <p className="bp-flags" role="note">
          {base.fromPreviousPatch && (
            <span>
              {t("runes.previousPatch")} · {base.patch}
            </span>
          )}
          {base.lowData && <span>{t("runes.lowData")}</span>}
        </p>
      )}
      {builds.length > 1 && (
        <ul className="bcards" aria-label={t("draft.builds")}>
          {builds.map((b, i) => (
            <li key={i}>
              <button type="button" className="bcard" aria-pressed={picked === i} {...buildHint(b, known, base.coreBaseline)} onClick={() => onChoose(i, i)}>
                <BuildCard build={b} catalog={known} baseline={base.coreBaseline} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <BuildPath stats={stats} details={details} catalog={known} />
      <div className="bp-line">
        <Group title={t("runes.title")} className="runes">
          <div className="bp-page">
            <p className="keyrune">
              {rune(page.perkIds[0]!, "key")}
              <span aria-hidden="true">{runeName(page.perkIds[0]!)}</span>
            </p>
            {[page.perkIds.slice(1, 4), page.perkIds.slice(4)].map((ids, n) => (
              <ul key={n}>
                {ids.map((id) => (
                  <li key={id}>
                    {rune(id, "perk")}
                    <span aria-hidden="true">{runeName(id)}</span>
                  </li>
                ))}
                {n === 1 && (
                  <li>
                    <span className="shards">
                      {page.shardIds.map((id, i) => (
                        <span key={i} className="shard" {...tip(runeName(id))}>
                          <GameIcon src={runeIcon(id)} fallback={null} />
                          <span className="sr-only">{runeName(id)}</span>
                        </span>
                      ))}
                    </span>
                  </li>
                )}
              </ul>
            ))}
          </div>
        </Group>
        <div className="bp-buy">
          <Group title={t("build.spells")}>
            <div className="bp-items">
              {spells.map((id, i) => (
                <span key={id} className="it key-cap" {...tip(nameOr(labels?.spellNames, id))}>
                  <GameIcon src={labels?.spellIcons?.[id] ?? catalog?.spellIcons?.[id]} fallback={null} />
                  <span className="sr-only">{nameOr(labels?.spellNames, id)}</span>
                  <kbd>{i === 0 ? "D" : "F"}</kbd>
                </span>
              ))}
              <button type="button" className="bp-swap" aria-label={t("draft.swap")} {...tip(t("draft.swap"))} disabled={flashKey === null} onClick={onSwap}>
                <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M4 7h11M12 4l3 3-3 3M16 13H5M8 10l-3 3 3 3" />
                </svg>
              </button>
            </div>
          </Group>
          <Group title={t("build.skills")}>
            <div className="bp-items">
              {stats.skillMaxOrder.map((k, i) => {
                const ability = kit.find((a) => a.key === k);
                return (
                  <Fragment key={k}>
                    {i > 0 && <Arrow />}
                    <span className="it key-cap" {...tip(ability?.name)}>
                      <GameIcon src={ability?.image} fallback={null} />
                      <kbd>{k}</kbd>
                    </span>
                  </Fragment>
                );
              })}
            </div>
          </Group>
          <ol className="bp-levels" role="img" aria-label={t("skills.aria", { path: path.join(" ") })}>
            {path.map((k, i) => (
              <li key={i} className={k === "R" ? "r" : k === stats.skillMaxOrder[0] ? "first" : undefined}>
                <small>{i + 1}</small>
                {k}
              </li>
            ))}
          </ol>
        </div>
      </div>
    </>
  );
}
