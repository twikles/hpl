import type { Catalog } from "../../generated/Catalog";
import type { LadderEntry } from "../../generated/LadderEntry";
import { count, pct } from "../../format";
import { t } from "../../i18n";
import { profileIconUrl, tierFr } from "../../profile-format";

export const nameOf = (e: LadderEntry): string | null => (e.gameName ? `${e.gameName}#${e.tagLine ?? ""}` : null);

interface Props {
  entries: LadderEntry[];
  catalog: Catalog | null;
  onOpen(e: LadderEntry): void;
}

/** Les trois premiers : le premier au centre, un peu plus haut. */
export default function Podium({ entries, catalog, onOpen }: Props) {
  const order = [entries[1], entries[0], entries[2]].filter((e): e is LadderEntry => !!e);
  return (
    <ol className="lad-podium" aria-label={t("ladder.podium")}>
      {order.map((e) => {
        const name = nameOf(e);
        const icon = e.profileIconId !== null ? profileIconUrl(catalog, e.profileIconId) : undefined;
        return (
          <li key={e.puuid} className={`lad-place p${e.rank}`} value={e.rank}>
            <span className="lad-rank mono" aria-label={t("ladder.place", { n: e.rank })}>
              {e.rank}
            </span>
            {icon ? <img src={icon} alt="" width="48" height="48" /> : <span className="lad-noicon" aria-hidden="true" />}
            {name ? (
              <button type="button" className="lad-name" aria-label={t("ladder.open", { name })} onClick={() => onOpen(e)}>
                {name}
              </button>
            ) : (
              <span className="muted">{t("ladder.unnamed")}</span>
            )}
            <span className="mono">
              {tierFr(e.tier)} {"\u00b7"} {count(e.lp)} LP
            </span>
            <span className="mono muted">
              {e.wins}V {e.losses}D {"\u00b7"} {pct(e.winRate)}
            </span>
            <span className="muted">{t("ladder.games", { n: count(e.games) })}</span>
          </li>
        );
      })}
    </ol>
  );
}
