import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import type { Catalog } from "../generated/Catalog";
import type { Role } from "../generated/Role";
import type { TierGrade } from "../generated/TierGrade";
import { count, pct, ROLE_LABEL, toned } from "../format";
import { t } from "../i18n";
import { championImage } from "../profile-format";
import Art from "../components/home/dash/Art";
import { centeredOf, portraitOf } from "../components/home/dash/dash-data";
import type { Row } from "../components/tierlist/format";
import RoleIcon from "../components/tierlist/RoleIcon";
import Pic from "../components/Pic";
import { tip } from "../ui/Tips";
import { useScene } from "./store";

const GRADES: readonly TierGrade[] = ["S+", "S", "A", "B", "C", "D"];
/** Les meilleurs en portrait, les autres en vignette. */
const TALL = new Set<TierGrade>(["S+", "S"]);
const cls = (g: TierGrade) => g.toLowerCase().replace("+", "plus");

interface Props {
  /** Lignes déjà filtrées, dans l'ordre du rang. */
  rows: Row[];
  catalog: Catalog | null;
  hasPrevious: boolean;
  busy?: boolean;
  onChampion(id: number, role: Role): void;
}

/** Les étagères : une rangée par tier ; le champion survolé passe en scène avec ses chiffres. */
export default function Board({ rows, catalog, hasPrevious, busy, onChampion }: Props) {
  const [at, setAt] = useState<string | null>(null);
  const keyOf = (r: Row) => `${r.entry.championId}-${r.entry.role}`;
  const star = rows.find((r) => keyOf(r) === at) ?? rows[0]!;
  const e = star.entry;
  useScene(centeredOf(catalog, e.championId, ""), "right", at === null ? 0 : 110);
  const delta = hasPrevious ? e.winRateDelta : null;

  return (
    <div className="bd" aria-busy={busy || undefined}>
      <div className="bd-shelves">
        {GRADES.map((g) => {
          const shelf = rows.filter((r) => r.entry.grade === g);
          if (shelf.length === 0) return null;
          return (
            <section key={g} className={`shelf g-${cls(g)}${TALL.has(g) ? " tall" : ""}`} aria-label={`${t("tierlist.col.grade")} ${g}`}>
              <h2 aria-hidden="true">{g}</h2>
              <ul>
                {shelf.map((r) => (
                  <motion.li key={keyOf(r)} className={toned(r.entry.games) ? undefined : "thin"} layout="position" transition={{ duration: 0.38, ease: [0.16, 1, 0.3, 1] }}>
                    <button
                      type="button"
                      className={r === star ? "on" : undefined}
                      aria-label={`${t("tierlist.openChampion", { name: r.name })}, ${ROLE_LABEL[r.entry.role]}, ${t("tierlist.col.winRate")} ${pct(r.entry.winRate)}${r.entry.offMeta ? `, ${t("tierlist.offMeta")}` : ""}`}
                      onMouseEnter={() => setAt(keyOf(r))}
                      onFocus={() => setAt(keyOf(r))}
                      onClick={() => onChampion(r.entry.championId, r.entry.role)}
                    >
                      <span className="shelf-art">
                        {TALL.has(g) ? <Art src={portraitOf(catalog, r.entry.championId, "")} lazy /> : <Pic src={championImage(catalog, r.entry.championId, "")} loading="lazy" decoding="async" />}
                        <RoleIcon role={r.entry.role} />
                        {r.entry.offMeta && <i className="tl-off" />}
                      </span>
                      <span className="shelf-name">
                        {r.name}
                      </span>
                      <b>{pct(r.entry.winRate)}</b>
                    </button>
                  </motion.li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
      <aside className="star">
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.div key={keyOf(star)} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}>
            <p className="star-lane">
              <RoleIcon role={e.role} /> {ROLE_LABEL[e.role]}
              {star.roleShare !== null && <span {...tip(t("tierlist.laneShare"))}>{pct(star.roleShare)}</span>}
              {e.offMeta && (
                <span {...tip(t("tierlist.offMetaWhy"))}>
                  <i className="tl-off" /> <span>{t("tierlist.offMeta")}</span>
                </span>
              )}
            </p>
            <h2>{star.name}</h2>
            <p className="star-main">
              <span className={`star-grade g-${cls(e.grade)}`}>{e.grade}</span>
              <strong className={toned(e.games) ? undefined : "thin"}>{pct(e.winRate)}</strong>
              {delta != null && Math.abs(delta) >= 0.0005 && (
                <small className={toned(e.games) && Math.abs(delta) >= 0.005 ? (delta > 0 ? "up" : "down") : undefined}>
                  {(delta > 0 ? "+" : "\u2212") + pct(Math.abs(delta))}
                </small>
              )}
            </p>
            <dl className="figures">
              <div>
                <dt>{t("tierlist.col.pickRate")}</dt>
                <dd>{pct(e.pickRate)}</dd>
              </div>
              <div>
                <dt>{t("tierlist.col.banRate")}</dt>
                <dd>{pct(e.banRate)}</dd>
              </div>
              <div>
                <dt>{t("tierlist.col.games")}</dt>
                <dd>{count(e.games)}</dd>
              </div>
            </dl>
          </motion.div>
        </AnimatePresence>
      </aside>
    </div>
  );
}
