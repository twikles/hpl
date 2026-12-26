import { tip } from "../../ui/Tips";
import { t } from "../../i18n";
import GameIcon from "../GameIcon";
import { rarityLabel, rp, type Item } from "./format";

type Open = (id: number, from: HTMLElement) => void;

/** Prix boutique, sinon « Obtenu » ; un manquant le dit en toutes lettres. */
function Caption({ item, skin }: { item: Item; skin: boolean }) {
  const price = item.price === null ? null : rp(item.price);
  if (!item.owned) return <span className="col-own">{[t("collection.missing"), price].filter(Boolean).join(", ")}</span>;
  return (
    <span className="col-own">
      {price && <span className="sr-only">{t("collection.owned")} </span>}
      {price ?? t(skin ? "collection.obtained" : "collection.owned")}
    </span>
  );
}

/** Une carte en portrait : visuel décoratif, losange de rareté, nom et prix sur un dégradé. */
function Card({ item, skin, onOpen }: { item: Item; skin: boolean; onOpen?: Open }) {
  const initials = <span className="col-noimg" aria-hidden="true">{item.name.slice(0, 1)}</span>;
  return (
    <li className={`col-card${item.owned ? "" : " missing"}${item.rarity ? ` r-${item.rarity}` : ""}`}>
      <span className="col-art">
        <GameIcon lazy src={item.image} fallback={<GameIcon lazy src={item.portrait} fallback={initials} />} />
      </span>
      {item.rarity && item.rarity !== "standard" && (
        <span className="col-badge" {...tip(rarityLabel(item.rarity))}>
          <span className={`col-gem r-${item.rarity}`} aria-hidden="true" />
          <span className="sr-only">{rarityLabel(item.rarity)}</span>
        </span>
      )}
      <span className="col-caption">
        <strong>{item.name}</strong>
        <Caption item={item} skin={skin} />
      </span>
      {onOpen && (
        <button type="button" className="col-open" aria-label={t("collection.viewer.open", { name: item.name })} onClick={(e) => onOpen(item.id, e.currentTarget)} />
      )}
    </li>
  );
}

export default function Cards({ list, skin, onOpen }: { list: readonly Item[]; skin: boolean; onOpen?: Open }) {
  return (
    <ul className="col-grid">
      {list.map((item) => (
        <Card key={item.id} item={item} skin={skin} onOpen={onOpen} />
      ))}
    </ul>
  );
}
