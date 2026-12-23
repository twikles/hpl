import { nameOr } from "../../format";
import type { Catalog } from "../../generated/Catalog";
import type { ItemEvent } from "../../generated/ItemEvent";
import { t } from "../../i18n";
import { Pic } from "./parts";

/** Achats et ventes d'un joueur, groupés par minute de jeu. */
export default function Purchases({ items, catalog }: { items: ItemEvent[]; catalog: Catalog | null }) {
  if (items.length === 0) return <p className="muted">{t("game.buys.none")}</p>;
  const minutes = new Map<number, ItemEvent[]>();
  for (const e of items) {
    const minute = Math.floor(e.atMs / 60_000);
    minutes.set(minute, [...(minutes.get(minute) ?? []), e]);
  }
  return (
    <ol className="gd-buys" aria-label={t("game.buys.list")}>
      {[...minutes].map(([minute, events]) => (
        <li key={minute}>
          <span className="gd-buy-min mono">{t("game.buys.minute", { n: minute })}</span>
          <ul>
            {events.map((e, i) => (
              <li key={i} className={e.sold ? "sold" : undefined}>
                <Pic src={catalog?.itemIcons[e.itemId]} name={nameOr(catalog?.itemNames, e.itemId)} />
                {e.sold && <span className="gd-sold">{t("game.buys.sold")}</span>}
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ol>
  );
}
