// Les tuiles de la troisième rangée : rotation gratuite, point fort.
import Icon from "../../Icon";
import type { Catalog } from "../../../generated/Catalog";
import type { ChampionRotation } from "../../../generated/ChampionRotation";
import { t, type TKey } from "../../../i18n";
import { championImage, championName } from "../../../profile-format";
import GameIcon from "../../GameIcon";
import type { Axis, StrongPoint } from "../../profile/dashboard-format";
import type { useServerCard } from "../useServerCard";
import Art from "./Art";
import { splashOf } from "./dash-data";

function Title({ label, onOpen }: { label: string; onOpen(): void }) {
  return (
    <button type="button" className="dbox-link" onClick={onOpen}>
      {label}
      <Icon name="open" size={12} />
    </button>
  );
}

interface RotationProps {
  /** Lu par l'Accueil : la tuile peut être remontée sans redemander la rotation. */
  rotation: ReturnType<typeof useServerCard<ChampionRotation>>;
  catalog: Catalog | null;
  onOpen(): void;
}

export function RotationTile({ rotation: { state, retry }, catalog, onOpen }: RotationProps) {
  const ids = state.status === "ready" ? state.data.freeChampionIds : [];
  const names = ids.map((id) => championName(catalog, id, ""));
  return (
    <div className="dbox drot">
      {ids[0] !== undefined && <Art className="dbox-art" src={splashOf(catalog, ids[0], "")} />}
      {state.status === "loading" ? (
        <p className="dbox-note">{t("rotation.loading")}</p>
      ) : state.status === "failed" ? (
        <div className="dbox-note">
          <p>{t("rotation.error")}</p>
          <button type="button" className="seg" onClick={retry}>
            {t("dash.rotation.retry")}
          </button>
        </div>
      ) : ids.length === 0 ? (
        <p className="dbox-note">{t("rotation.empty")}</p>
      ) : (
        <ul className="drot-icons" aria-label={t("dash.rotation.list", { names: names.join(", ") })}>
          {ids.slice(0, 4).map((id) => (
            <li key={id} title={championName(catalog, id, "")}>
              <GameIcon src={championImage(catalog, id, "")} fallback={<span className="dnoimg" />} />
            </li>
          ))}
        </ul>
      )}
      <Title label={t("rotation.title")} onOpen={onOpen} />
    </div>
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
        <p className="dbox-empty">{t(loading ? "tiles.loading" : "dash.strong.empty")}</p>
      )}
    </section>
  );
}
