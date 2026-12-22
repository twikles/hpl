import Browser from "../components/collection/Browser";
import { useCollection } from "../components/collection/useCollection";
import Icon from "../components/Icon";
import EmptyBox from "../components/page/EmptyBox";
import PageHead from "../components/page/PageHead";
import type { Collection as Data } from "../generated/Collection";
import { t } from "../i18n";
import type { TabProps } from "../tabs";

const dateFmt = new Intl.DateTimeFormat("fr-FR", { dateStyle: "long", timeStyle: "short" });

const account = ({ riotId }: Data) => (riotId ? `${riotId.gameName}#${riotId.tagLine}` : t("collection.thisAccount"));

/** Champions et skins possédés par le compte connecté au client League. */
export default function Collection({ state, catalog }: TabProps) {
  const { view, failed, busy, reload } = useCollection(state === null ? null : state.lcu !== "disconnected");
  const collection = view?.collection ?? null;
  const retry = (
    <button type="button" className="seg wide" onClick={reload}>
      {t("common.retry")}
    </button>
  );

  return (
    <main className="page collection" aria-label={t("tab.collection")}>
      <PageHead icon={<Icon name="collection" size={22} />} title={t("tab.collection")} subtitle={t("page.collection.sub")}>
        <button type="button" className="seg wide" aria-disabled={busy} onClick={busy ? undefined : reload}>
          {t("collection.refresh")}
        </button>
      </PageHead>
      {collection ? (
        <>
          {(view!.issue || failed) && (
            <p className="page-warn" role="status">
              {t(view!.issue === "clientClosed" ? "collection.stale.closed" : "collection.stale.failed", {
                name: account(collection),
                date: dateFmt.format(collection.capturedAtMs),
              })}
            </p>
          )}
          <Browser collection={collection} catalog={catalog} />
        </>
      ) : view?.issue === "clientClosed" && !failed ? (
        <EmptyBox>
          <p role="status">{t("collection.closedEmpty")}</p>
          {retry}
        </EmptyBox>
      ) : view || failed ? (
        <EmptyBox>
          <p role="alert">{t(failed ? "collection.failed" : "collection.readFailed")}</p>
          {retry}
        </EmptyBox>
      ) : (
        <EmptyBox pulse>
          <p role="status">{t("collection.loading")}</p>
        </EmptyBox>
      )}
    </main>
  );
}
