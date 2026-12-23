import { useEffect, useState } from "react";
import { useBridge } from "../../bridge";
import type { Catalog } from "../../generated/Catalog";
import type { ChampionPlayers } from "../../generated/ChampionPlayers";
import { count } from "../../format";
import { t } from "../../i18n";
import { championName, profileErrorText } from "../../profile-format";
import { isTransient } from "../../retry";
import Icon from "../Icon";
import EmptyBox from "../page/EmptyBox";
import ApexTable from "./ApexTable";

/** Le serveur en rend 100 au plus. */
const LIMIT = 100;

type Load = { status: "loading" } | { status: "failed"; err: unknown } | { status: "ready"; data: ChampionPlayers };

const fold = (s: string) => s.normalize("NFD").replace(/[^\p{L}\p{N}]/gu, "").toLocaleLowerCase("fr-FR");

interface Props {
  catalog: Catalog | null;
  /** Champion demandé par sa page : lui seul, et pas ceux au nom voisin. */
  only: number | null;
  query: string;
  onQuery(query: string): void;
  onOpen(gameName: string, tagLine: string): void;
}

/** Les joueurs d'apex qui jouent surtout un champion. */
export default function Otps({ catalog, only, query, onQuery, onOpen }: Props) {
  const bridge = useBridge();
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    let alive = true;
    const kept = bridge.peek?.("getOtps", LIMIT);
    setLoad(kept ? { status: "ready", data: kept } : { status: "loading" });
    bridge
      .getOtps(LIMIT)
      .then((data) => alive && setLoad({ status: "ready", data }))
      .catch((err: unknown) => {
        console.error("get_otps", err);
        if (alive && !(kept && isTransient(err))) setLoad({ status: "failed", err });
      });
    return () => {
      alive = false;
    };
  }, [bridge, nonce]);

  const data = load.status === "ready" ? load.data : null;
  const needle = fold(query);
  const shown = (data?.players ?? []).filter((p) => (only !== null ? p.championId === only : !needle || fold(championName(catalog, p.championId, "")).includes(needle)));

  return (
    <>
      <p className="apex-note">{t("otp.source")}</p>
      {load.status === "failed" ? (
        <EmptyBox>
          <p role="alert">{load.err === "not_found" ? t("otp.oldServer") : profileErrorText(load.err)}</p>
          {load.err !== "not_found" && (
            <button type="button" className="seg wide" onClick={() => setNonce((n) => n + 1)}>
              {t("common.retry")}
            </button>
          )}
        </EmptyBox>
      ) : !data ? (
        <p className="apex-note" role="status">
          {t("common.loading")}
        </p>
      ) : data.players.length === 0 ? (
        <EmptyBox>
          <p role="status">{t("otp.pending", { n: data.minGames })}</p>
        </EmptyBox>
      ) : (
        <>
          <label className="tl-search apex-search">
            <span className="sr-only">{t("tierlist.searchPlaceholder")}</span>
            <input type="search" value={only !== null ? championName(catalog, only, "") : query} placeholder={t("tierlist.searchPlaceholder")} onChange={(e) => onQuery(e.target.value)} />
            <Icon name="search" size={15} />
          </label>
          {data.total > data.players.length && <p className="apex-note">{t("otp.cut", { n: count(data.players.length), total: count(data.total) })}</p>}
          {shown.length === 0 ? (
            <EmptyBox>
              <p role="status">{t("otp.none")}</p>
            </EmptyBox>
          ) : (
            <ApexTable players={shown} catalog={catalog} label={t("otp.tab")} champions onOpen={onOpen} />
          )}
        </>
      )}
    </>
  );
}
