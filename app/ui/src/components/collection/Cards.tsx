import { t } from "../../i18n";
import GameIcon from "../GameIcon";
import { rarityLabel, type Item } from "./format";

/** Une carte : image décorative, puis le nom et « Possédé » / « Manquant » en texte. */
function Card({ item }: { item: Item }) {
  const initials = <span className="col-noimg" aria-hidden="true">{item.name.slice(0, 1)}</span>;
  return (
    <li className={item.owned ? "col-card" : "col-card missing"}>
      <span className="col-art">
        <GameIcon
          lazy
          src={item.image}
          fallback={<GameIcon lazy src={item.portrait} fallback={initials} />}
        />
      </span>
      <strong>{item.name}</strong>
      {(item.champion !== null || item.rarity !== null) && (
        <small>{[item.champion, item.rarity && rarityLabel(item.rarity)].filter(Boolean).join(" · ")}</small>
      )}
      <span className="col-own">
        <span aria-hidden="true">{item.owned ? "\u2713 " : ""}</span>
        {item.owned ? t("collection.owned") : t("collection.missing")}
      </span>
    </li>
  );
}

export default function Cards({ list }: { list: readonly Item[] }) {
  return (
    <ul className="col-grid">
      {list.map((item) => (
        <Card key={item.id} item={item} />
      ))}
    </ul>
  );
}
