import { useState, type ReactNode } from "react";
import { motion } from "motion/react";
import { completeSkillPath, count, nameOr, pct0 } from "../format";
import type { Ability } from "../generated/Ability";
import type { AppState } from "../generated/AppState";
import type { Catalog } from "../generated/Catalog";
import type { ChampionDetails } from "../generated/ChampionDetails";
import type { ChampionStats } from "../generated/ChampionStats";
import type { FlashKey } from "../generated/FlashKey";
import { t, type TKey } from "../i18n";
import { championName, runeTitle } from "../profile-format";
import { baselineNote, buildTone, gamesNote, ToneMark } from "../components/champion/BuildSection";
import GameIcon from "../components/GameIcon";
import { tip } from "../ui/Tips";
import { useTabKeys } from "../ui/tabs";
import { Group } from "./Draft";
import { extraItems } from "./extras";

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
              {v === current && <motion.i layoutId="bp-mark" transition={{ type: "spring", stiffness: 520, damping: 44 }} />}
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
  const itemName = (id: number) => labels?.itemNames?.[id] ?? nameOr(catalog?.itemNames, id);
  const base = state.stats!;
  const builds = base.builds?.length ? base.builds : [{ runes: base.runes.value, core: base.coreItems.value, games: base.coreItems.games, winRate: base.coreItems.winRate }];
  const picked = builds[buildChoice.runes] ? buildChoice.runes : 0;
  const page = stats.runes.value;
  const spells = [...stats.spells.value];
  const flash = spells.indexOf(FLASH);
  if (flash >= 0 && flashKey && flash !== (flashKey === "D" ? 0 : 1)) spells.reverse();

  const extras = extraItems(stats, details).slice(0, 4);
  const path = completeSkillPath(stats.skillPath.value, stats.skillMaxOrder);

  const rune = (id: number, cls: string) => (
    <span key={`${cls}${id}`} className={cls} {...tip(runeTitle(catalog, id, runeName(id)))}>
      <GameIcon src={runeIcon(id)} fallback={null} />
      <span className="sr-only">{runeName(id)}</span>
    </span>
  );
  const item = (id: number, key: number, n = 1, share: number | null = null) => (
    <span key={key} className={n > 1 ? "it key-cap" : "it"} {...tip(itemName(id))}>
      <GameIcon src={labels?.itemIcons?.[id] ?? catalog?.itemIcons?.[id]} fallback={null} />
      <span className="sr-only">{itemName(id)}</span>
      {n > 1 && <kbd>×{n}</kbd>}
      {share !== null && <small>{pct0(share)}</small>}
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
        <ul className="bp-builds" aria-label={t("draft.builds")}>
          {builds.map((b, i) => {
            const tone = buildTone(b.winRate, b.games, base.coreBaseline);
            const note = baselineNote(tone, base.coreBaseline);
            const title = [runeName(b.runes.perkIds[0]!), ...b.core.slice(0, 1).map(itemName)].join(" · ");
            const label = t("draft.buildRow", { title, items: b.core.map(itemName).join(", "), winRate: pct0(b.winRate), games: count(b.games) });
            return (
              <li key={i}>
                <button type="button" aria-pressed={picked === i} aria-label={note ? `${label} ${note}` : label} onClick={() => onChoose(i, i)}>
                  <span className="bp-icons" aria-hidden="true">
                    <GameIcon src={runeIcon(b.runes.perkIds[0]!)} fallback={null} />
                    {b.core.slice(0, 1).map((id) => (
                      <GameIcon key={id} src={labels?.itemIcons?.[id] ?? catalog?.itemIcons?.[id]} fallback={null} />
                    ))}
                  </span>
                  <span>
                    <strong {...tip(title)}>{runeName(b.runes.perkIds[0]!)}</strong>
                    <small>{gamesNote(b.games)}</small>
                  </span>
                  <b className={tone ?? undefined} {...tip(note)}>
                    <ToneMark tone={tone} />
                    {pct0(b.winRate)}
                  </b>
                </button>
              </li>
            );
          })}
        </ul>
      )}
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
          <Group title={t("build.start")}>
            <div className="bp-items">{[...new Set(stats.startItems.value)].map((id) => item(id, id, stats.startItems.value.filter((x) => x === id).length))}</div>
          </Group>
          <Group title={t("build.core")} className="core">
            <div className="bp-items">
              {stats.boots && item(stats.boots.value, -1)}
              {stats.coreItems.value.map((id) => item(id, id))}
            </div>
          </Group>
          {extras.length > 0 && (
            <Group title={t("draft.situational")} className="extra">
              <div className="bp-items">{extras.map((x) => item(x.id, x.id, 1, x.share))}</div>
            </Group>
          )}
        </div>
        <Group title={t("draft.skillOrder")} className="skills">
          <div className="bp-skills">
            <div className="bp-order">
              {stats.skillMaxOrder.map((k) => {
                const ability = kit.find((a) => a.key === k);
                return (
                  <span key={k} className="it key-cap" {...tip(ability?.name)}>
                    <GameIcon src={ability?.image} fallback={null} />
                    <kbd>{k}</kbd>
                  </span>
                );
              })}
            </div>
            <ol className="bp-levels" role="img" aria-label={t("skills.aria", { path: path.join(" ") })}>
              {path.map((k, i) => (
                <li key={i} className={k === "R" ? "r" : k === stats.skillMaxOrder[0] ? "first" : undefined}>
                  <small>{i + 1}</small>
                  {k}
                </li>
              ))}
            </ol>
          </div>
        </Group>
      </div>
    </>
  );
}
