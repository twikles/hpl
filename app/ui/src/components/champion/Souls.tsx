import type { ChampionSouls } from "../../generated/ChampionSouls";
import type { SoulGames } from "../../generated/SoulGames";
import { count, pct, toned } from "../../format";
import { t, type TKey, dateFormat } from "../../i18n";

const sinceFmt = dateFormat({ day: "numeric", month: "short" });

const ELEMENTS: Record<string, TKey> = {
  FIRE: "souls.FIRE", WATER: "souls.WATER", EARTH: "souls.EARTH", AIR: "souls.AIR", HEXTECH: "souls.HEXTECH", CHEMTECH: "souls.CHEMTECH",
};

/** `undefined` : en cours ; `null` : erreur ; `"none"` : rien de collecté. */
export default function Souls({ data }: { data: ChampionSouls | "none" | null | undefined }) {
  const known = data && data !== "none" && data.games > 0 ? data : null;
  return (
    <section className="card cp-souls" aria-label={t("souls.title")}>
      <h2 className="label">{t("souls.title")}</h2>
      {!known ? (
        <p className="muted" role="status">
          {data === undefined ? t("common.loading") : data === null ? t("souls.unavailable") : t("souls.pending")}
        </p>
      ) : (
        <>
          <p className="muted">
            {t(known.sinceMs === null ? "souls.subNoDate" : "souls.sub", {
              patch: known.patch,
              n: count(known.games),
              date: known.sinceMs === null ? "" : sinceFmt.format(known.sinceMs),
              none: count(known.noSoul),
            })}
            {known.fromPreviousPatch && <> {t("souls.previousPatch")}</>}
          </p>
          {known.souls.length === 0 ? (
            <p className="muted">{t("souls.none", { n: known.minGames })}</p>
          ) : (
            <>
              <table>
                <thead>
                  <tr>
                    <th scope="col">{t("souls.element")}</th>
                    <th scope="col">{t("souls.taken")}</th>
                    <th scope="col">{t("souls.conceded")}</th>
                  </tr>
                </thead>
                <tbody>
                  {known.souls.map((s) => (
                    <tr key={s.element}>
                      <th scope="row">{t(ELEMENTS[s.element] ?? "common.unknown")}</th>
                      <Side value={s.taken} min={known.minGames} />
                      <Side value={s.conceded} min={known.minGames} />
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="muted">{t("souls.why")}</p>
            </>
          )}
        </>
      )}
    </section>
  );
}

function Side({ value, min }: { value: SoulGames | null; min: number }) {
  if (!value || value.games === 0) return <td className="muted">{t("souls.under", { n: min })}</td>;
  const rate = value.wins / value.games;
  return (
    <td>
      <span className={rate < 0.5 && toned(value.games) ? "tl-wr low" : "tl-wr"}>{pct(rate)}</span> · {t("souls.value", { n: count(value.games) })}
    </td>
  );
}
