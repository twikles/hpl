import type { AppState } from "../../generated/AppState";
import type { Catalog } from "../../generated/Catalog";
import type { OffRift as Off } from "../../generated/OffRift";
import { nameOr, STATS_ERROR_TEXT } from "../../format";
import { t } from "../../i18n";
import GameIcon from "../GameIcon";

interface Props {
  state: AppState;
  off: Off;
  catalog: Catalog | null;
  importing: boolean;
  failed: boolean;
  onImport(): void;
}

/** ARAM et Arène : le build de la Faille n'y est ni montré ni importé. */
export default function OffRift({ state, off, catalog, importing, failed, onImport }: Props) {
  if (off.mode === "arena") {
    return (
      <div className="sx-offrift" role="status">
        <p>{t("aram.arena")}</p>
      </div>
    );
  }
  const build = off.build;
  if (!build) {
    const error = state.statsError;
    return (
      <div className="sx-offrift" role="status">
        <h2>{t("aram.title")}</h2>
        <p>{error === "no_data" ? t("aram.noData") : error ? `${STATS_ERROR_TEXT[error]} ${t("aram.nothing")}` : t("aram.loading")}</p>
      </div>
    );
  }
  const last = state.lastImport?.result;
  const why = [last?.spellsError, last?.itemsError].filter(Boolean).join(" ");
  const tile = (id: number, names: Record<number, string> | undefined, icons: Record<number, string> | undefined) => (
    <li key={id}>
      <GameIcon src={icons?.[id]} fallback={null} />
      <span>{nameOr(names, id)}</span>
    </li>
  );
  return (
    <div className="sx-offrift">
      <h2>{t("aram.title")}</h2>
      <p className="muted">{t("aram.games", { games: build.games, patch: build.patch })}</p>
      {build.lowData && <p className="banner">{t("aram.lowData")}</p>}
      {build.spells && (
        <>
          <h3>{t("aram.spells")}</h3>
          <ul>{build.spells.map((id) => tile(id, catalog?.spellNames, catalog?.spellIcons))}</ul>
        </>
      )}
      {build.items.length > 0 && (
        <>
          <h3>{t("aram.items")}</h3>
          <ul>{build.items.map((id) => tile(id, catalog?.itemNames, catalog?.itemIcons))}</ul>
        </>
      )}
      <p>{t("aram.noRunes")}</p>
      <button type="button" className="import" disabled={importing} aria-busy={importing || undefined} onClick={onImport}>
        {t("aram.import")}
      </button>
      <p role="status">{importing ? t("runes.importing") : failed ? t("runes.importFailed") : why || (last ? t("aram.imported") : "")}</p>
    </div>
  );
}
