import Info from "../page/Info";
import type { Catalog } from "../../generated/Catalog";
import type { ChampionPlayers } from "../../generated/ChampionPlayers";
import { t } from "../../i18n";
import ApexTable from "../ladder/ApexTable";

interface Props {
  /** `undefined` : en cours ; `null` : erreur ; `"old"` : serveur sans cette liste. */
  data: ChampionPlayers | "old" | null | undefined;
  catalog: Catalog | null;
  onOpen(gameName: string, tagLine: string): void;
  onAll(): void;
}

export default function TopPlayers({ data, catalog, onOpen, onAll }: Props) {
  const found = data && data !== "old" ? data : null;
  return (
    <section className="card cp-players" aria-label={t("otp.top")}>
      <h2 className="label" aria-label={t("otp.top")}>
        {t("otp.top")} <Info text={t("otp.source")} />
      </h2>
      {!found ? (
        <p className="muted" role="status">
          {data === undefined ? t("common.loading") : data === "old" ? t("otp.oldServer") : t("otp.unavailable")}
        </p>
      ) : found.players.length === 0 ? (
        <p className="muted" role="status">
          {t("otp.pendingChampion", { n: found.minGames })}
        </p>
      ) : (
        <>
          <ApexTable players={found.players} catalog={catalog} label={t("otp.top")} onOpen={onOpen} />
          <button type="button" className="seg wide" onClick={onAll}>
            {t("otp.all")}
          </button>
        </>
      )}
    </section>
  );
}
