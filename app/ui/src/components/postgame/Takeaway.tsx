// Le conseil de la partie, avec son instant sur la carte.
import { t } from "../../i18n";
import { duration } from "../../profile-format";
import type { Takeaway as Item } from "./coach";

export default function Takeaway({ item, onShow }: { item: Item & { good: boolean }; onShow: (atMs: number) => void }) {
  const time = duration(item.atMs / 1000);
  return (
    <p className={`pg-takeaway ${item.good ? "strong" : "weak"}`}>
      <b className={item.good ? "good" : "bad"}>{t(item.good ? "postgame.strength" : "postgame.improve")}</b>
      <span>{item.text}</span>
      <button type="button" className="seg" aria-label={t("postgame.seeAt", { time, what: item.text })} onClick={() => onShow(item.atMs)}>
        {t("postgame.see", { time })}
      </button>
    </p>
  );
}
