import type { SettingsPage } from "../../settings-pages";
import type { Catalog } from "../../generated/Catalog";
import type { HomeResponse } from "../../generated/HomeResponse";
import type { TierEntry } from "../../generated/TierEntry";
import { count, pct, ROLE_LABEL } from "../../format";
import { t } from "../../i18n";
import { championName } from "../../profile-format";
import { deltaPoints, ENOUGH_MATCHES } from "./format";

function Delta({ e }: { e: TierEntry }) {
  return <span className="mono muted">{deltaPoints(e.winRateDelta ?? null)}</span>;
}

function Movers({ title, entries, catalog }: { title: string; entries: TierEntry[]; catalog: Catalog | null }) {
  if (entries.length === 0) return null;
  return (
    <div className="home-list">
      <h3 className="label">{title}</h3>
      <ul>
        {entries.map((e) => (
          <li key={`${e.championId}-${e.role}`}>
            <span>{championName(catalog, e.championId, "")}</span>
            <span className="muted">{ROLE_LABEL[e.role]}</span>
            <Delta e={e} />
          </li>
        ))}
      </ul>
    </div>
  );
}

interface Props {
  /** `null` : serveur injoignable ou réponse pas encore reçue (voir `failed`). */
  home: HomeResponse | null;
  failed: boolean;
  catalog: Catalog | null;
  onSettings(page?: SettingsPage): void;
  onNavigate(tab: string): void;
}

export default function MetaCard({ home, failed, catalog, onSettings, onNavigate }: Props) {
  return (
    <section className="card home-card" aria-labelledby="home-meta">
      <div className="card-head">
        <h2 id="home-meta" className="label">
          {home ? t("home.meta.titleWithPatch", { patch: home.patch }) : t("home.meta.title")}
        </h2>
      </div>
      {failed ? (
        <div className="home-empty">
          <p role="alert">{t("home.meta.unreachable")}</p>
          <button type="button" className="seg wide" onClick={() => onSettings("server")}>
            {t("common.openSettings")}
          </button>
        </div>
      ) : !home ? (
        <p role="status" className="muted">
          {t("home.loading")}
        </p>
      ) : (
        <>
          {/* Les listes viennent de la tranche affichée : c'est son compteur qui compte,
              pas le total tous rangs (la tranche peut être presque vide dans une base bien remplie). */}
          {home.matches < ENOUGH_MATCHES && (
            <p className="home-fill" role="status">
              {t("home.meta.fill", { n: count(ENOUGH_MATCHES - home.matches) })}
            </p>
          )}
          <div className="home-roles">
            {home.topByRole.map((r) => (
              <div key={r.role} className="home-list">
                <h3 className="label">{ROLE_LABEL[r.role]}</h3>
                <ul>
                  {r.entries.map((e) => (
                    <li key={e.championId}>
                      <span>{championName(catalog, e.championId, "")}</span>
                      <span className="mono">{pct(e.winRate)}</span>
                      <span className="muted mono">{e.grade}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
          <div className="home-movers">
            <Movers title={t("home.meta.rising")} entries={home.rising} catalog={catalog} />
            <Movers title={t("home.meta.falling")} entries={home.falling} catalog={catalog} />
            {home.mostBanned.length > 0 && (
              <div className="home-list">
                <h3 className="label">{t("home.meta.banned")}</h3>
                <ul>
                  {home.mostBanned.map((b) => (
                    <li key={b.championId}>
                      <span>{championName(catalog, b.championId, "")}</span>
                      <span className="mono muted">{pct(b.banRate)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
          <button type="button" className="seg wide" onClick={() => onNavigate("tierlist")}>
            {t("home.meta.seeTierlist")}
          </button>
        </>
      )}
    </section>
  );
}
