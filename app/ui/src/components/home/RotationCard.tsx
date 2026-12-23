import GameIcon from "../GameIcon";
import { useBridge } from "../../bridge";
import type { Catalog } from "../../generated/Catalog";
import { t } from "../../i18n";
import { championImage, championName } from "../../profile-format";
import { useServerCard } from "./useServerCard";

function Champs({ ids, catalog, label }: { ids: number[]; catalog: Catalog | null; label: string }) {
  if (ids.length === 0) return null;
  return (
    <div className="home-list">
      <h3 className="label">{label}</h3>
      <ul className="rot-list" aria-label={label}>
        {ids.map((id) => {
          const name = championName(catalog, id, "");
          const img = championImage(catalog, id, "");
          return (
            <li key={id} className="rot-champ">
              <GameIcon src={img || undefined} fallback={<span className="tl-noimg" aria-hidden="true" />} />
              <span>{name}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

interface Props {
  catalog: Catalog | null;
  onNavigate(tab: string): void;
}

export default function RotationCard({ catalog, onNavigate }: Props) {
  const bridge = useBridge();
  const { state, retry } = useServerCard(() => bridge.getRotation(), () => bridge.peek?.("getRotation"));
  if (state.status === "absent") return null;
  const data = state.status === "ready" ? state.data : null;
  const empty = data !== null && data.freeChampionIds.length === 0 && data.freeChampionIdsForNewPlayers.length === 0;
  return (
    <section className="card home-card" aria-labelledby="home-rotation">
      <div className="card-head">
        <h2 id="home-rotation" className="label">
          {t("rotation.title")}
        </h2>
      </div>
      {state.status === "loading" ? (
        <p role="status" className="muted">
          {t("rotation.loading")}
        </p>
      ) : state.status === "failed" ? (
        <div className="home-empty">
          <p role="alert">{t("rotation.error")}</p>
          <button type="button" className="seg" onClick={retry}>
            {t("common.retry")}
          </button>
        </div>
      ) : empty ? (
        <p role="status" className="muted">
          {t("rotation.empty")}
        </p>
      ) : (
        <>
          <Champs ids={data!.freeChampionIds} catalog={catalog} label={t("rotation.free")} />
          <Champs
            ids={data!.freeChampionIdsForNewPlayers}
            catalog={catalog}
            label={t("rotation.newPlayers", { level: data!.maxNewPlayerLevel })}
          />
          <button type="button" className="seg wide" onClick={() => onNavigate("tierlist")}>
            {t("rotation.seeTierlist")}
          </button>
        </>
      )}
    </section>
  );
}
