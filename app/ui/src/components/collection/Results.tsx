import { useEffect, useRef, useState } from "react";
import { count } from "../../format";
import { t } from "../../i18n";
import EmptyBox from "../page/EmptyBox";
import Cards from "./Cards";
import type { Group } from "./format";

/** Cartes ajoutées à chaque palier : plus de 1500 skins d'un coup alourdiraient l'affichage. */
const STEP = 60;

/**
 * Les sections, chargées au fil du défilement. Le bouton reste là pour le clavier
 * et quand `IntersectionObserver` manque. À remonter (`key`) quand les critères changent.
 */
export default function Results({ groups, skin }: { groups: readonly Group[]; skin: boolean }) {
  const [limit, setLimit] = useState(STEP);
  const end = useRef<HTMLDivElement>(null);
  /** Le dernier palier a été demandé au bouton : lui rendre un point d'ancrage. */
  const asked = useRef(false);
  const done = useRef<HTMLParagraphElement>(null);
  const total = groups.reduce((n, g) => n + g.items.length, 0);
  const more = total > limit;

  useEffect(() => {
    if (!more || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setLimit((n) => n + STEP);
      },
      { rootMargin: "600px" },
    );
    if (end.current) observer.observe(end.current);
    return () => observer.disconnect();
    // Ré-observer après chaque palier : la fin peut être restée visible.
  }, [more, limit]);

  useEffect(() => {
    if (!more && asked.current) done.current?.focus();
  }, [more]);

  if (total === 0) {
    return (
      <EmptyBox>
        <p>{t("collection.none")}</p>
      </EmptyBox>
    );
  }
  let room = limit;
  return (
    <>
      {groups.map((g) => {
        if (room <= 0) return null;
        const shown = g.items.slice(0, room);
        room -= shown.length;
        return (
          <section key={g.key} className="col-section" aria-label={g.title || undefined}>
            {g.title && (
              <div className="col-section-head">
                <h2>{g.title}</h2>
                <span>
                  {count(g.owned)} / {count(g.items.length)}
                </span>
              </div>
            )}
            <Cards list={shown} skin={skin} />
          </section>
        );
      })}
      {total > STEP && (
        <div ref={end} className="col-more">
          {more ? (
            <button
              type="button"
              className="seg wide"
              onClick={() => {
                asked.current = true;
                setLimit((n) => n + STEP);
              }}
            >
              {t("collection.more")}
            </button>
          ) : (
            <p ref={done} tabIndex={-1} className="muted">
              {t("collection.allShown")}
            </p>
          )}
        </div>
      )}
    </>
  );
}
