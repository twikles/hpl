// Les tuiles de la troisième rangée : overlay en jeu, point fort.
import { t, type TKey } from "../../../i18n";
import type { Axis, StrongPoint } from "../../profile/dashboard-format";

/** L'overlay en jeu est désactivé par défaut : la carte mène à son réglage. */
export function OverlaysTile({ onOpen }: { onOpen(): void }) {
  return (
    <section className="dbox dovl" aria-labelledby="dash-overlays">
      {/* Un écran de jeu et deux panneaux posés dessus, aux couleurs de HPL. */}
      <svg className="dovl-art" viewBox="0 0 320 120" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
        <rect className="screen" x="56" y="8" width="208" height="104" rx="10" />
        <path className="lane" d="M70 98 250 24M70 24h60M190 98h60" />
        <rect className="panel" x="28" y="24" width="72" height="44" rx="7" />
        <path className="line" d="M38 36h34M38 46h50M38 56h24" />
        <rect className="panel" x="224" y="52" width="68" height="48" rx="7" />
        <circle className="dial" cx="258" cy="76" r="14" />
        <path className="line" d="M258 68v8l6 4" />
      </svg>
      <div className="dovl-text">
        <h2 id="dash-overlays">{t("dash.overlays")}</h2>
        <button type="button" onClick={onOpen}>
          {t("dash.overlays.open")}
        </button>
      </div>
    </section>
  );
}

const AXIS: Record<Axis, TKey> = {
  combat: "dash.axis.combat",
  survival: "dash.axis.survival",
  vision: "dash.axis.vision",
  objectives: "dash.axis.objectives",
  farm: "dash.axis.farm",
};

export function StrongTile({ point, loading }: { point: StrongPoint | null; loading: boolean }) {
  const s = point?.series ?? [];
  const lo = Math.min(...s);
  const span = Math.max(...s) - lo || 1;
  const path = s.map((v, i) => `${i === 0 ? "M" : "L"}${((i * 200) / Math.max(1, s.length - 1)).toFixed(1)},${(68 - ((v - lo) / span) * 60).toFixed(1)}`).join(" ");
  return (
    <section className="dbox dstrong" aria-labelledby="dash-strong">
      <h2 id="dash-strong">{t("dash.strong")}</h2>
      {point ? (
        <>
          <svg viewBox="0 0 200 76" preserveAspectRatio="none" aria-hidden="true">
            <path d={path} fill="none" />
          </svg>
          <p>
            <span className="muted">{t(AXIS[point.axis])}</span>
            <strong>
              {point.value}
              <small>/100</small>
            </strong>
            <span className="sr-only">{t("dash.strong.games", { n: point.games })}</span>
          </p>
        </>
      ) : (
        loading ? <span className="skel fill" aria-hidden="true" /> : <p className="dbox-empty">{t("dash.strong.empty")}</p>
      )}
    </section>
  );
}
