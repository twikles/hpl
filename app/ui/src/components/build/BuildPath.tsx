import { Fragment, type ReactNode } from "react";
import { count, pct, pct0, toned } from "../../format";
import type { Catalog } from "../../generated/Catalog";
import type { ChampionDetails } from "../../generated/ChampionDetails";
import type { ChampionStats } from "../../generated/ChampionStats";
import { t } from "../../i18n";
import { championImage, championName } from "../../profile-format";
import { tip } from "../../ui/Tips";
import { ItemIcon } from "../champion/Icons";
import { THIN } from "../champion/enough";
import GameIcon from "../GameIcon";
import Arrow from "./Arrow";
import { EVERY_RANK, gamesText, type NextRank, nextRanks, type Suite, suitesOf } from "./builds";
import "./build.css";

function Step({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} className={className}>
      <span aria-hidden="true">{label}</span>
      <div>{children}</div>
    </div>
  );
}

interface Props {
  /** Départ, bottes et core à montrer, build choisi compris. */
  stats: ChampionStats;
  details: ChampionDetails | null;
  /** Les mêmes à tous les rangs, pour un rang d'objets qui manque de parties. */
  wide?: ChampionDetails | null;
  catalog: Catalog | null;
  /** Le core seul, quand un autre build se choisit juste au-dessus. */
  single?: boolean;
  /** 0 : les objets du build ; `n` : la suite n. Sans `onPickSuite`, les suites se lisent seulement. */
  suite?: number;
  onPickSuite?: (index: number) => void;
}

const Core = ({ ids, catalog }: { ids: readonly number[]; catalog: Catalog | null }) =>
  ids.map((id, i) => (
    <span key={id} className="bpath-it">
      {i > 0 && <Arrow />}
      <ItemIcon id={id} catalog={catalog} />
    </span>
  ));

/** Options montrées par rang ; la place manquante en cache une partie (build.css). */
const OPTIONS = 2;
const RANKS = { 3: "path.rank4", 4: "path.rank5", 5: "path.rank6" } as const;

/** Les objets d'un rang, du plus joué au moins joué : leurs victoires. Part et parties au survol. */
const Options = ({ rank: { items, games, own, wide }, catalog }: { rank: NextRank; catalog: Catalog | null }) =>
  items.slice(0, OPTIONS).map((r) => {
    const share = t("path.share", { share: pct0(r.games / games) });
    const note = [`${pct(r.winRate)} ${t("path.wins")}`, share, t("champpage.games", { n: count(r.games) }), !own && t("path.anyCore"), wide && t("path.allRanks")].filter(Boolean).join(" · ");
    return (
      <span key={r.value} className="next-it">
        <ItemIcon id={r.value} catalog={catalog} note={note} />
        <b aria-hidden="true" className={toned(r.games) ? undefined : "thin"}>
          {pct0(r.winRate)}
        </b>
        <span className="sr-only">{note}</span>
      </span>
    );
  });

/** Les suites jouées, toutes visibles : rien à choisir. Chacune mène à ses propres objets suivants. */
function Suites({ suites, next, foeId, everyRank, duelWide, catalog, picked, onPick }: { everyRank: boolean; duelWide: boolean; suites: Suite[]; next: NextRank[][]; foeId: number | undefined; catalog: Catalog | null; picked: number; onPick?: (index: number) => void }) {
  const slots = next[0]!.map((r) => r.slot).filter((_, k) => next.some((ranks) => ranks[k]!.items.length > 0));
  return (
    <ul className="suites" data-ranks={slots.length} aria-label={t("draft.builds")}>
      {suites.map(({ core, games, winRate, share, duel }, i) => {
        const pick = onPick && suites.length > 1 ? () => onPick(i) : undefined;
        const on = i === picked;
        return (
        // Toute la ligne choisit ; au clavier, c'est le bouton radio (son clic remonte ici).
        <li key={core.join()} className={pick ? (on ? "pickable on" : "pickable") : undefined} onClick={pick}>
          <span className="suite-items">
            {pick && (
              <button type="button" className="suite-pick" aria-pressed={on} aria-label={`${t("path.build", { n: i + 1 })} : ${t(on ? "path.picked" : "path.pick")}`}>
                <span className="suite-dot" aria-hidden="true" />
                <span aria-hidden="true">
                  {t("path.build", { n: i + 1 })}
                  {on && <small>✓ {t("path.picked")}</small>}
                </span>
              </button>
            )}
            <Core ids={core} catalog={catalog} />
          </span>
          {games > 0 && (
            <span className="suite-rate" {...tip([t("path.share", { share: share > 0 && share < 0.005 ? "< 1 %" : pct0(share) }), !toned(games) && t("uxmeta.indicative"), (everyRank || (duel && duelWide)) && t("path.allRanks")].filter(Boolean).join(" · "))}>
              {i === 0 && (
                <span className="suite-head" aria-hidden="true">
                  {t("path.wins")}
                </span>
              )}
              {/* Une poignée de parties ne fait pas un taux. */}
              {games >= THIN && (
                <b className={toned(games) ? undefined : "thin"}>
                  {pct0(winRate)} <span className="sr-only">{t("path.wins")}</span>
                </b>
              )}
              <small>{gamesText(games)}</small>
            </span>
          )}
          {duel && foeId !== undefined && (
            <span className="suite-foe" {...tip(t("livebuild.versus", { name: championName(catalog, foeId, "") }))}>
              <GameIcon src={championImage(catalog, foeId, "") || undefined} fallback={null} />
              <span className="sr-only">{t("livebuild.versus", { name: championName(catalog, foeId, "") })}</span>
            </span>
          )}
          {next[i]!
            .filter((r) => slots.includes(r.slot))
            .map((rank, k) => (
              <span key={rank.slot} className="suite-next" role="group" aria-label={t(RANKS[rank.slot])} style={{ gridColumn: 4 + k }}>
                {i === 0 && (
                  <span className="suite-head" aria-hidden="true">
                    {t(RANKS[rank.slot])} <small>{t("path.wins")}</small>
                  </span>
                )}
                <Options rank={rank} catalog={catalog} />
              </span>
            ))}
        </li>
        );
      })}
    </ul>
  );
}

/** Le build dans l'ordre d'achat : départ, bottes, core, puis les objets de chaque rang. */
export default function BuildPath({ stats, details, wide = null, catalog, single = false, suite = 0, onPickSuite }: Props) {
  const starts = [...new Set(stats.startItems.value)].map((id) => ({ id, n: stats.startItems.value.filter((x) => x === id).length }));
  const core = stats.coreItems.value;
  // Au choix, les suites se montrent même à côté des cartes de runes.
  const suites = single && !onPickSuite ? [] : suitesOf(stats);
  const shown = suite > 0 && suites[suite - 1] ? suite - 1 : 0;
  const after = (ids: readonly number[]) => nextRanks(details, ids, stats.boots?.value, wide);
  return (
    <div className={suites.length > 0 ? "bpath has-suites" : "bpath"}>
      {starts.length > 0 && (
        <>
          <Step label={t("path.start")}>
            {starts.map(({ id, n }) => (
              <span key={id} className="bpath-it">
                <ItemIcon id={id} catalog={catalog} />
                {n > 1 && <kbd>×{n}</kbd>}
              </span>
            ))}
          </Step>
          <Arrow />
        </>
      )}
      {stats.boots && (
        <>
          <Step label={t("path.boots")}>
            <ItemIcon id={stats.boots.value} catalog={catalog} />
          </Step>
          <Arrow />
        </>
      )}
      <Step label={t("path.core")} className="is-core">
        {suites.length > 0 ? <Suites everyRank={stats.bracket === EVERY_RANK} duelWide={!!stats.versus?.allRanks} suites={suites} next={suites.map((s) => after(s.core))} foeId={stats.versus?.championId} catalog={catalog} picked={shown} onPick={onPickSuite && ((i) => onPickSuite(i + 1))} /> : <Core ids={core} catalog={catalog} />}
      </Step>
      {suites.length === 0 &&
        after(core)
          .filter((r) => r.items.length > 0)
          .map((rank) => (
            <Fragment key={rank.slot}>
              <Arrow />
              <Step label={t(RANKS[rank.slot])}>
                <Options rank={rank} catalog={catalog} />
              </Step>
            </Fragment>
          ))}
    </div>
  );
}
