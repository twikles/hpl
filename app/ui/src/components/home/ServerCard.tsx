import type { SettingsPage } from "../../settings-pages";
import type { HomeResponse } from "../../generated/HomeResponse";
import type { CrawlerStatus } from "../../generated/CrawlerStatus";
import type { ServerAlert } from "../../generated/ServerAlert";
import { count } from "../../format";
import { t } from "../../i18n";

/** Un serveur plus récent peut envoyer un statut inconnu : texte de repli à l'affichage. */
const CRAWLER_TEXT: Record<CrawlerStatus, string> = {
  ok: t("home.server.crawlerOk"),
  idle: t("home.server.crawlerIdle"),
  rate_limited: t("home.server.crawlerLimited"),
  auth_error: t("home.server.crawlerAuth"),
};

const ALERT_TEXT: Record<ServerAlert, string> = {
  riot_key_refused: t("home.server.alertKey"),
  collect_stalled: t("home.server.alertStalled"),
  disk_low: t("home.server.alertDisk"),
  backup_failed: t("home.server.alertBackup"),
  unknown: t("home.server.alertOther"),
};

interface Props {
  home: HomeResponse | null;
  failed: boolean;
  onSettings(page?: SettingsPage): void;
  onRetry(): void;
}

export default function ServerCard({ home, failed, onSettings, onRetry }: Props) {
  return (
    <section className="card home-card" aria-labelledby="home-server">
      <div className="card-head">
        <h2 id="home-server" className="label">
          {t("home.server.title")}
        </h2>
        <span className="conn" role="img" aria-label={failed ? t("home.server.offline") : t("home.server.online")}>
          <span className={home ? "dot on" : "dot"} aria-hidden="true" />
        </span>
      </div>
      {failed ? (
        <div className="home-empty">
          <p role="alert">{t("home.server.unreachable")}</p>
          <div className="home-actions">
            <button type="button" className="seg" onClick={onRetry}>
              {t("common.retry")}
            </button>
            <button type="button" className="seg" onClick={() => onSettings("server")}>
              {t("common.openSettings")}
            </button>
          </div>
        </div>
      ) : !home ? (
        <p role="status" className="muted">
          {t("home.loading")}
        </p>
      ) : (
        <dl className="home-dl">
          <div>
            <dt>{t("home.server.patch")}</dt>
            <dd className="mono">{home.patch}</dd>
          </div>
          <div>
            <dt>{t("home.server.matches")}</dt>
            <dd className="mono">{count(home.totalMatches)}</dd>
          </div>
          <div>
            <dt>{t("home.server.crawler")}</dt>
            <dd>{CRAWLER_TEXT[home.crawler.status] ?? t("home.server.crawlerUnknown")}</dd>
          </div>
        </dl>
      )}
      {!failed && !!home?.crawler.alerts?.length && (
        <ul className="home-alerts" aria-label={t("home.server.alerts")}>
          {home.crawler.alerts.map((a) => (
            <li key={a}>{ALERT_TEXT[a] ?? ALERT_TEXT.unknown}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
