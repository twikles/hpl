import { tip } from "../../ui/Tips";
import { forwardRef, Fragment } from "react";
import { initials, nameOr, pct0 as pct } from "../../format";
import type { AppState } from "../../generated/AppState";
import type { Catalog } from "../../generated/Catalog";
import type { ChampionDetails } from "../../generated/ChampionDetails";
import type { ChampionStats } from "../../generated/ChampionStats";
import type { FlashKey } from "../../generated/FlashKey";
import { t } from "../../i18n";
import { ItemIcon } from "../champion/Icons";
import GameIcon from "../GameIcon";
import { Imported } from "./Runes";

/** Identifiant Data Dragon du Saut éclair. */
const FLASH = 4;
/** Objets hors du build principal : les plus pris d'abord, puis les autres. */
const COMPLETED = 3;
const SITUATIONAL = 15;

interface Props {
  state: AppState;
  stats: ChampionStats | null;
  details: ChampionDetails | null;
  catalog: Catalog | null;
  flashKey: FlashKey | null;
  onSwap(): void;
}

/** Colonne droite : sorts (touches D et F) et objets. */
const Loadout = forwardRef<HTMLElement, Props>(function Loadout({ state, stats, details, catalog, flashKey, onSwap }, ref) {
  const { labels, lastImport } = state;
  const item = (id: number) => nameOr(labels?.itemNames, id);
  // Les icônes de la partie (libellés) d'abord : le catalogue peut ne pas être encore là.
  const known = {
    ...catalog,
    itemNames: { ...catalog?.itemNames, ...labels?.itemNames },
    itemIcons: { ...catalog?.itemIcons, ...labels?.itemIcons },
  } as Catalog;
  // Ordre D, F tel que l'import le posera.
  const spells = [...(stats?.spells.value ?? [])];
  const flash = spells.indexOf(FLASH);
  if (flash >= 0 && flashKey && flash !== (flashKey === "D" ? 0 : 1)) spells.reverse();

  // Fréquence de chaque objet acheté ; les listes par emplacement, tronquées, ne
  // servent qu'avec un serveur qui ne donne pas le compte complet.
  const all = details?.completedItems ?? [];
  const seen = new Map<number, number>();
  for (const r of all.length > 0 ? all : (details?.itemSlots.flat() ?? [])) seen.set(r.value, (seen.get(r.value) ?? 0) + r.games);
  const share = (id: number) => (details && details.games > 0 && seen.has(id) ? pct(seen.get(id)! / details.games) : null);
  const taken = new Set([...(stats?.coreItems.value ?? []), stats?.boots?.value ?? 0]);
  const situational = [...seen].filter(([id]) => !taken.has(id)).sort((a, b) => b[1] - a[1]).slice(0, COMPLETED + SITUATIONAL);
  const completed = situational.slice(0, COMPLETED);
  const others = situational.slice(COMPLETED);

  const cell = (id: number, note?: string | null) => (
    <>
      <ItemIcon id={id} catalog={known} />
      {/* Le bouton porte déjà le nom ; ce texte sert à la recherche dans la page. */}
      <span className="sr-only" aria-hidden="true">{item(id)}</span>
      {note && <small>{note}</small>}
    </>
  );

  // Sans stats : la colonne garde sa place et ses titres.
  if (!stats)
    return (
      <section ref={ref} className="sx-loadout" aria-label={t("draft.loadout")}>
        {(["build.spells", "draft.items"] as const).map((key) => (
          <div key={key} className="sx-empty">
            <h3>{t(key)}</h3>
            {state.loading ? <span className="skel block" /> : <p className="muted">—</p>}
          </div>
        ))}
      </section>
    );

  return (
    <section ref={ref} className="sx-loadout" aria-label={t("draft.loadout")}>
      <header className="sx-head">
        <h3>{t("build.spells")}</h3>
        <Imported on={lastImport?.result.spells === "ok"} />
      </header>
      <div className="sx-spells">
        {spells.map((id, i) => (
          <span key={id} {...tip(nameOr(labels?.spellNames, id))}>
            <GameIcon src={labels?.spellIcons?.[id]} fallback={<span className="sx-noimg">{initials(nameOr(labels?.spellNames, id))}</span>} />
            <span className="sr-only">{nameOr(labels?.spellNames, id)}</span>
            <kbd className="sr-only">{i === 0 ? "D" : "F"}</kbd>
          </span>
        ))}
        <button type="button" aria-label={t("draft.swap")} {...tip(t("draft.swap"))} disabled={flashKey === null} onClick={onSwap}>
          ⇄
        </button>
      </div>
      <header className="sx-head">
        <h3>{t("draft.items")}</h3>
        <Imported on={lastImport?.result.items === "ok"} />
      </header>
      <h4>{t("build.start")}</h4>
      <ul className="sx-items start">
        {stats.startItems.value.map((id, i) => (
          <li key={i}>{cell(id)}</li>
        ))}
      </ul>
      <h4>{t("build.core")}</h4>
      <ol className="sx-items path" aria-label={t("build.core")}>
        {stats.coreItems.value.map((id) => (
          <li key={id}>{cell(id)}</li>
        ))}
      </ol>
      {(
        [
          ["draft.completed", completed, false],
          ["draft.situational", others, true],
        ] as const
      ).map(
        ([key, items, grid]) =>
          items.length > 0 && (
            <Fragment key={key}>
              <h4>{t(key)}</h4>
              <ul className={grid ? "sx-items grid" : "sx-items"} aria-label={t(key)}>
                {items.map(([id]) => (
                  <li key={id}>{cell(id, share(id))}</li>
                ))}
              </ul>
            </Fragment>
          ),
      )}
    </section>
  );
});

export default Loadout;
