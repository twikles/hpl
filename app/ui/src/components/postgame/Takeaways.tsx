// « À retenir » : un point fort, au plus deux axes, chacun avec son instant sur la carte.
import { t } from "../../i18n";
import { duration } from "../../profile-format";
import type { Takeaway } from "./coach";

interface Props {
  strength: Takeaway | null;
  improve: Takeaway[];
  onShow: (atMs: number) => void;
}

export default function Takeaways({ strength, improve, onShow }: Props) {
  const items = [...(strength ? [{ ...strength, good: true }] : []), ...improve.map((i) => ({ ...i, good: false }))];
  if (items.length === 0) return null;
  return (
    <ul className="pg-takeaways" aria-label={t("postgame.takeaways")}>
      {items.map((item) => (
        <li key={item.text} className={item.good ? "strong" : "weak"}>
          <b className={item.good ? "good" : "bad"}>{t(item.good ? "postgame.strength" : "postgame.improve")}</b>
          <span>{item.text}</span>
          <button type="button" className="seg" aria-label={t("postgame.seeAt", { time: duration(item.atMs / 1000), what: item.text })} onClick={() => onShow(item.atMs)}>
            {t("postgame.see", { time: duration(item.atMs / 1000) })}
          </button>
        </li>
      ))}
    </ul>
  );
}
