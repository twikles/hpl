import type { OffRiftMode } from "../../generated/OffRiftMode";
import { t } from "../../i18n";

/** ARAM et Arène : aucune donnée collectée, rien n'est proposé ni importé. */
export default function OffRift({ mode }: { mode: OffRiftMode }) {
  return (
    <div className="sx-offrift" role="status">
      <p>{t(mode === "arena" ? "aram.arena" : "aram.off")}</p>
    </div>
  );
}
