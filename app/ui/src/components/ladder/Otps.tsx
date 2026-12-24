import Info from "../page/Info";
import { useRef } from "react";
import { useKept } from "../tierlist/useKept";
import ClearSearch from "../tierlist/ClearSearch";
import { useBridge } from "../../bridge";
import type { Catalog } from "../../generated/Catalog";
import type { ChampionPlayers } from "../../generated/ChampionPlayers";
import { count } from "../../format";
import { t, LOCALE } from "../../i18n";
import { championName, profileErrorText } from "../../profile-format";
import { useMode } from "../tierlist/useMode";
import Icon from "../Icon";
import EmptyBox from "../page/EmptyBox";
import ApexTable from "./ApexTable";

/** Le serveur en rend 100 au plus. */
const LIMIT = 100;

const fold = (s: string) => s.normalize("NFD").replace(/[^\p{L}\p{N}]/gu, "").toLocaleLowerCase(LOCALE);

interface Props {
  catalog: Catalog | null;
  /** Champion demandé par sa page : lui seul, et pas ceux au nom voisin. */
  only: number | null;
  query: string;
  onQuery(query: string): void;
  onOpen(gameName: string, tagLine: string): void;
}

/** L'onglet OTP : la liste des joueurs d'apex. */
export default function Otps({ catalog, only, query, onQuery, onOpen }: Props) {
  const bridge = useBridge();
  // Un champion demandé : tous ses joueurs, comme sur sa page ; sinon ceux qui jouent surtout un champion.
  const [load, retry] = useMode<ChampionPlayers>(
    `otps:${only}`,
    () => (only !== null ? bridge.getChampionPlayers(only, LIMIT) : bridge.getOtps(LIMIT)),
    () => (only !== null ? bridge.peek?.("getChampionPlayers", only, LIMIT) : bridge.peek?.("getOtps", LIMIT)),
  );

  const data = useKept(load.status === "ready" ? load.data : undefined, load.status === "loading") ?? null;
  const busy = load.status === "loading" && data !== null;
  const search = useRef<HTMLInputElement>(null);
  const needle = fold(query);
  const shown = (data?.players ?? []).filter((p) => (only !== null || !needle || fold(championName(catalog, p.championId, "")).includes(needle)));

  return (
    <>
      <p className="apex-note">
        <Info text={`${t("otp.source")}${only !== null && data ? ` ${t("otp.allOf", { n: data.minGames })}` : ""}`} />
      </p>
      {load.status === "failed" ? (
        <EmptyBox>
          <p role="alert">{load.err === "not_found" ? t("otp.oldServer") : profileErrorText(load.err)}</p>
          {load.err !== "not_found" && (
            <button type="button" className="seg wide" onClick={retry}>
              {t("common.retry")}
            </button>
          )}
        </EmptyBox>
      ) : !data || (busy && data.players.length === 0) ? (
        <p className="apex-note" role="status">
          {t("common.loading")}
        </p>
      ) : data.players.length === 0 && only === null ? (
        <EmptyBox>
          <p role="status">{t("otp.pending", { n: data.minGames })}</p>
        </EmptyBox>
      ) : (
        <>
          <label className="tl-search apex-search">
            <span className="sr-only">{t("tierlist.searchPlaceholder")}</span>
            <input ref={search} type="search" value={only !== null ? championName(catalog, only, "") : query} placeholder={t("tierlist.searchPlaceholder")} onChange={(e) => onQuery(e.target.value)} />
            <Icon name="search" size={15} />
          </label>
          {data.total > data.players.length && <p className="apex-note">{t("otp.cut", { n: count(data.players.length), total: count(data.total) })}</p>}
          {shown.length === 0 && busy ? (
            <p className="apex-note" role="status">
              {t("common.loading")}
            </p>
          ) : shown.length === 0 ? (
            <EmptyBox
              actions={
                data.players.length > 0 && (
                  <ClearSearch
                    onClear={() => {
                      onQuery("");
                      search.current?.focus();
                    }}
                  />
                )
              }
            >
              <p role="status">{data.players.length === 0 ? t("otp.pendingChampion", { n: data.minGames }) : t("otp.none")}</p>
            </EmptyBox>
          ) : (
            <div className="kept" aria-busy={busy || undefined}>
              <ApexTable players={shown} catalog={catalog} label={t("otp.tab")} champions onOpen={onOpen} />
            </div>
          )}
        </>
      )}
    </>
  );
}
