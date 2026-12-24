import { t } from "../../i18n";

/** Action d'une recherche sans résultat. */
export default function ClearSearch({ onClear }: { onClear(): void }) {
  return (
    <button type="button" className="seg wide" onClick={onClear}>
      {t("uxmeta.clearSearch")}
    </button>
  );
}
