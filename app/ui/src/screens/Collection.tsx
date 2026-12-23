import Glider from "../components/Glider";
import { useState } from "react";
import Browser from "../components/collection/Browser";
import Wards from "../components/collection/Wards";
import type { View } from "../components/collection/format";
import { useCollection } from "../components/collection/useCollection";
import Icon from "../components/Icon";
import EmptyBox from "../components/page/EmptyBox";
import PageHead from "../components/page/PageHead";
import type { Collection as Data } from "../generated/Collection";
import { t } from "../i18n";
import type { TabProps } from "../tabs";

type Shown = View | "wards";
const VIEWS: readonly Shown[] = ["skins", "champions", "wards"];
const dateFmt = new Intl.DateTimeFormat("fr-FR", { dateStyle: "long", timeStyle: "short" });

const account = ({ riotId }: Data) => (riotId ? `${riotId.gameName}#${riotId.tagLine}` : t("collection.thisAccount"));

/** Skins et champions possédés par le compte connecté au client League. */
export default function Collection({ state, catalog }: TabProps) {
  const { view, failed, busy, reload } = useCollection(state === null ? null : state.lcu !== "disconnected");
  const [shown, setShown] = useState<Shown>("skins");
  const collection = view?.collection ?? null;
  const retry = (
    <button type="button" className="seg wide" onClick={reload}>
      {t("common.retry")}
    </button>
  );
  const notice = collection && (view!.issue || failed) && (
    <div className="page-warn col-stale" role="status">
      <p>
        {t(view!.issue === "clientClosed" ? "collection.stale.closed" : "collection.stale.failed", {
          name: account(collection),
          date: dateFmt.format(collection.capturedAtMs),
        })}
      </p>
      <button type="button" className="seg wide" aria-disabled={busy} onClick={busy ? undefined : reload}>
        {t("collection.refresh")}
      </button>
    </div>
  );

  return (
    <main className="page collection" aria-label={t("tab.collection")}>
      <PageHead icon={<Icon name="collection" size={22} />} title={t("tab.collection")} subtitle={t("page.collection.sub")}>
        {collection && (
          <div className="head-tabs" role="group" aria-label={t("collection.tabs")}>
            <Glider />
            {VIEWS.map((v) => (
              <button key={v} type="button" aria-pressed={shown === v} onClick={() => setShown(v)}>
                {t(`collection.${v}`)}
              </button>
            ))}
          </div>
        )}
      </PageHead>
      {collection ? (
        shown === "wards" ? (
          <Wards collection={collection} notice={notice} />
        ) : (
          <Browser collection={collection} catalog={catalog} view={shown} notice={notice} />
        )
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
