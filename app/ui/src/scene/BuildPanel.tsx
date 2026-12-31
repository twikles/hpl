import { Fragment, type ReactNode } from "react";
import { count, nameOr, patchName, pct0 } from "../format";
import type { Ability } from "../generated/Ability";
import type { AppState } from "../generated/AppState";
import type { Catalog } from "../generated/Catalog";
import type { ChampionStats } from "../generated/ChampionStats";
import type { FlashKey } from "../generated/FlashKey";
import { t } from "../i18n";
import { championName, runeTitle } from "../profile-format";
import Arrow from "../components/build/Arrow";
import BuildPath from "../components/build/BuildPath";
import { gamesText, pagesOf, type BuildDetails } from "../components/build/builds";
import GameIcon from "../components/GameIcon";
import { THIN } from "../components/champion/enough";
import { tip } from "../ui/Tips";
import { Group } from "./Draft";

/** Identifiant Data Dragon du Saut éclair. */
const FLASH = 4;

interface Props {
  state: AppState;
  /** Stats avec le build choisi appliqué. */
  stats: ChampionStats | null;
  details: BuildDetails | null;
  catalog: Catalog | null;
  kit: Ability[];
  flashKey: FlashKey | null;
  onSwap(): void;
  /** Choix de la suite d'objets (1 = la première), sans toucher aux runes. */
  onPickItems?(suite: number): void;
  /** Choix de la page de runes (0 = la première), sans toucher aux objets. */
  onPickPage?(page: number): void;
  /** Bouton d'import et son résultat. */
  tools?: ReactNode;
  /** À la place du build tant qu'il n'y en a pas : chargement, erreur, rôle sans données. */
  empty: ReactNode;
}

/** Sous le champion : tout ce qu'il faut pour jouer. */
export default function BuildPanel({ tools, empty, stats, ...rest }: Props) {
  return (
    <section className="bp" aria-label={t("champion.aria")}>
      <div className="bp-body">{stats ? <Summary stats={stats} {...rest} /> : empty}</div>
      {tools && <footer>{tools}</footer>}
    </section>
  );
}

function Summary({ state, stats, details, catalog, kit, flashKey, onSwap, onPickItems, onPickPage }: Omit<Props, "tools" | "empty" | "stats"> & { stats: ChampionStats }) {
  const { labels } = state;
  const runeIcon = (id: number) => labels?.runeIcons?.[id] ?? catalog?.runeIcons?.[id];
  const runeName = (id: number) => nameOr(labels?.runeNames, id);
  // Les libellés de la partie d'abord : le catalogue peut ne pas être encore là.
  const known = {
    championNames: {},
    championImages: {},
    ...catalog,
    itemNames: { ...catalog?.itemNames, ...labels?.itemNames },
    itemIcons: { ...catalog?.itemIcons, ...labels?.itemIcons },
    runeNames: { ...catalog?.runeNames, ...labels?.runeNames },
    runeIcons: { ...catalog?.runeIcons, ...labels?.runeIcons },
  } as Catalog;
  const base = state.stats!;
  const pages = pagesOf(stats);
  const picked = pages[state.buildChoice.page] ? state.buildChoice.page : 0;
  const page = pages[picked]!.value;
  const spells = [...stats.spells.value];
  const flash = spells.indexOf(FLASH);
  if (flash >= 0 && flashKey && flash !== (flashKey === "D" ? 0 : 1)) spells.reverse();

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
              {t("runes.previousPatch")} · {patchName(base.patch)}
            </span>
          )}
          {base.lowData && <span>{t("runes.lowData")}</span>}
        </p>
      )}
      <BuildPath stats={stats} details={details?.details ?? null} wide={details?.wide} catalog={known} suite={state.buildChoice.core} onPickSuite={onPickItems} />
      <div className="bp-line">
        <Group title={t("runes.title")} className="runes">
          {onPickPage && pages.length > 1 && (
            <div className="bp-pages" role="group" aria-label={t("runes.pages")}>
              {pages.map(({ value, games, winRate }, i) => (
                <button key={value.perkIds.join()} type="button" aria-pressed={i === picked} onClick={() => onPickPage(i)} {...tip([runeName(value.perkIds[0]!), games > 0 && gamesText(games)].filter(Boolean).join(" · "))}>
                  <GameIcon src={runeIcon(value.perkIds[0]!)} fallback={null} />
                  <span className="sr-only">
                    {t("runes.page", { n: i + 1 })} · {runeName(value.perkIds[0]!)}{" "}
                  </span>
                  {games >= THIN && <b>{pct0(winRate)}</b>}
                </button>
              ))}
            </div>
          )}
          <div className="bp-page">
            {rune(page.perkIds[0]!, "key")}
            {page.perkIds.slice(1).map((id) => rune(id, "perk"))}
          </div>
        </Group>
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
      </div>
    </>
  );
}
