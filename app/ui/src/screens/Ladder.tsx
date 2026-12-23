import Glider from "../components/Glider";
import Icon from "../components/Icon";
import GameIcon from "../components/GameIcon";
import { useEffect, useState } from "react";
import { useBridge } from "../bridge";
import ChampRow from "../components/ladder/ChampRow";
import Otps from "../components/ladder/Otps";
import Podium, { nameOf } from "../components/ladder/Podium";
import EmptyBox from "../components/page/EmptyBox";
import PageHead from "../components/page/PageHead";
import RoleFilter from "../components/page/RoleFilter";
import { TierGem } from "../components/profile/RankCard";
import RoleIcon from "../components/tierlist/RoleIcon";
import { LadderSkeleton } from "./Skeletons";
import type { LadderEntry } from "../generated/LadderEntry";
import type { LadderQueue } from "../generated/LadderQueue";
import type { LadderResponse } from "../generated/LadderResponse";
import type { Role } from "../generated/Role";
import { count, initials, pct, ROLE_LABEL, toned } from "../format";
import { t, LOCALE, numberFormat } from "../i18n";
import { isTransient } from "../retry";
import { profileErrorText, profileIconUrl, tierFr, tierKey } from "../profile-format";
import { LADDER_VIEW, type TabProps } from "../tabs";

/** Places par page du tableau (le serveur renvoie déjà la liste ; la pagination se fait ici). */
export const PAGE_SIZE = 50;

const ratio = numberFormat({ minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Couleur de la pastille selon la tranche de victoires. */
const wrTone = (r: number) => (r < 0.5 ? "low" : r >= 0.6 ? "top" : r >= 0.57 ? "high" : r >= 0.53 ? "good" : "");

/** `euw1` → `EUW`. */
const regionName = (platform: string) => platform.replace(/\d+$/, "").toUpperCase();

/** 1 2 3 … 20 : les bords, la page courante et ses voisines. `null` = coupure. */
function pageNumbers(page: number, pages: number): (number | null)[] {
  const keep = [...Array(pages).keys()].filter((i) => i === 0 || i === pages - 1 || Math.abs(i - page) <= 2);
  return keep.flatMap((i, at) => (at > 0 && i - keep[at - 1]! > 1 ? [null, i] : [i]));
}

type Load = { status: "loading" } | { status: "failed"; err: unknown } | { status: "ready"; data: LadderResponse };

const QUEUES: readonly { id: LadderQueue; label: "ladder.queue.solo" | "ladder.queue.flex" }[] = [
  { id: "solo", label: "ladder.queue.solo" },
  { id: "flex", label: "ladder.queue.flex" },
];

export default function Ladder({ catalog, onSearch, onNavigate, onSettings, ladder = LADDER_VIEW, onLadder }: TabProps) {
  const bridge = useBridge();
  const [queue, setQueue] = useState<LadderQueue>("solo");
  const [role, setRole] = useState<Role | null>(null);
  const [page, setPage] = useState(0);
  const [nonce, setNonce] = useState(0);
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const otp = ladder.otp;
  useEffect(() => {
    if (otp) return;
    let alive = true;
    const kept = bridge.peek?.("getLeaderboard", queue, role, null);
    setLoad(kept ? { status: "ready", data: kept } : { status: "loading" });
    setPage(0);
    bridge
      .getLeaderboard(queue, role, null)
      .then((data) => alive && setLoad({ status: "ready", data }))
      .catch((err: unknown) => {
        console.error("get_leaderboard", err);
        if (alive && !(kept && isTransient(err))) setLoad({ status: "failed", err });
      });
    return () => {
      alive = false;
    };
  }, [bridge, queue, role, nonce, otp]);

  const openPlayer = (gameName: string, tagLine: string) => {
    onSearch({ gameName, tagLine });
    onNavigate("profile");
  };
  const open = (e: LadderEntry) => {
    if (e.gameName && e.tagLine) openPlayer(e.gameName, e.tagLine);
  };
  const data = load.status === "ready" ? load.data : null;
  // Le serveur ne connaît pas (encore) la voie : un filtre resté actif renverrait un classement vide.
  useEffect(() => {
    if (data && !data.roleFilterAvailable && role !== null) setRole(null);
  }, [data, role]);
  // Colonne et filtre de voie seulement si le serveur connaît la voie des joueurs.
  const roles = data?.roleFilterAvailable === true;
  const pages = data ? Math.max(1, Math.ceil(data.entries.length / PAGE_SIZE)) : 1;
  const shown = data ? data.entries.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE) : [];
  const isEmpty = data !== null && data.podium.length === 0 && data.entries.length === 0;

  // Voie, KDA et champions viennent des parties stockées : colonnes seulement si un joueur en a.
  const champs = data !== null && data.entries.some((e) => e.topChampions.length > 0);
  const lanes = data !== null && data.entries.some((e) => e.mainRole);
  const kdas = data !== null && data.entries.some((e) => typeof e.kda === "number");
  const region = data ? regionName(data.region) : "";

  return (
    <main className="page ladder" aria-label={t("ladder.title")}>
      <PageHead icon={<Icon name="trophy" size={22} />} title={t("tab.ladder")} subtitle={t("page.ladder.sub")}>
        <div className="head-tabs" role="group" aria-label={t("ladder.queues")}>
            <Glider />
          {QUEUES.map((q) => (
            <button
              key={q.id}
              type="button"
              aria-pressed={!otp && queue === q.id}
              onClick={() => {
                onLadder?.({ ...ladder, otp: false });
                setQueue(q.id);
              }}
            >
              {t(q.label)}
            </button>
          ))}
          <button type="button" aria-pressed={otp} onClick={() => onLadder?.({ ...ladder, otp: true })}>
            {t("otp.tab")}
          </button>
        </div>
      </PageHead>
      {otp ? (
        <Otps catalog={catalog} only={ladder.only} query={ladder.query} onQuery={(query) => onLadder?.({ ...ladder, only: null, query })} onOpen={openPlayer} />
      ) : (
        <>
          {(roles || (data && !isEmpty)) && (
            <section className="filterbar">
              {roles && <RoleFilter label={t("ladder.roles")} allLabel={t("ladder.allRoles")} value={role} onChange={setRole} />}
              {data && !isEmpty && (
                <span className="lad-region">
                  <span className="muted">{t("ladder.region")}</span> <strong>{region}</strong>
                </span>
              )}
              {data && !isEmpty && (
                <span className="filterbar-info">
                  {t("ladder.updated", {
                    n: count(data.total),
                    date: data.updatedAt === null ? "\u2014" : new Date(data.updatedAt).toLocaleString(LOCALE, { dateStyle: "short", timeStyle: "short" }),
                  })}
                </span>
              )}
            </section>
          )}

          {load.status === "failed" ? (
            <EmptyBox>
              <p role="alert">{load.err === "unreachable" ? t("ladder.unreachable") : profileErrorText(load.err)}</p>
              <div className="home-actions">
                <button type="button" className="seg wide" onClick={() => setNonce((n) => n + 1)}>
                  {t("common.retry")}
                </button>
                <button type="button" className="seg wide" onClick={onSettings}>
                  {t("common.openSettings")}
                </button>
              </div>
            </EmptyBox>
          ) : !data ? (
            <LadderSkeleton label={t("ladder.loading")} bar={!roles} />
          ) : isEmpty ? (
            <EmptyBox>
              <p role="status">{t("ladder.empty")}</p>
            </EmptyBox>
          ) : (
            <>
              {data.podium.length > 0 && <Podium entries={data.podium} region={region} catalog={catalog} onOpen={open} />}
              {data.entries.length > 0 && (
                <div className={champs || lanes || kdas ? "lad-list" : "lad-list bare"}>
                  <table className="lad-table">
                    <caption className="sr-only">{t("ladder.table")}</caption>
                    <thead>
                      <tr>
                        <th scope="col" className="num">{t("ladder.col.rank")}</th>
                        <th scope="col">{t("ladder.col.player")}</th>
                        {lanes && <th scope="col">{t("ladder.col.role")}</th>}
                        <th scope="col">{t("ladder.col.tier")}</th>
                        <th scope="col">{t("ladder.col.winRate")}</th>
                        {kdas && <th scope="col" className="num">{t("ladder.col.kda")}</th>}
                        {champs && <th scope="col">{t("page.col.champions")}</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {shown.map((e) => {
                        const name = nameOf(e);
                        return (
                          <tr key={e.puuid}>
                            <td className="num mono muted">{e.rank}</td>
                            <th scope="row">
                              <span className="lad-zone">{region}</span>
                              <span className="lad-avatar" aria-hidden="true">
                                <GameIcon src={e.profileIconId === null ? undefined : profileIconUrl(catalog, e.profileIconId)} fallback={initials(e.gameName ?? "?").slice(0, 1)} />
                              </span>
                              {name ? (
                                <button type="button" className="tl-open lad-player" aria-label={t("ladder.open", { name })} onClick={() => open(e)}>
                                  <strong>{e.gameName}</strong>
                                  <small className="muted">#{e.tagLine}</small>
                                </button>
                              ) : (
                                <span className="muted">{t("ladder.unnamed")}</span>
                              )}
                            </th>
                            {lanes && (
                              <td>
                                {e.mainRole ? (
                                  <span className="lad-lane" title={ROLE_LABEL[e.mainRole]}>
                                    <RoleIcon role={e.mainRole} />
                                    <span className="sr-only">{ROLE_LABEL[e.mainRole]}</span>
                                  </span>
                                ) : (
                                  "\u2014"
                                )}
                              </td>
                            )}
                            <td>
                              <span className={`lad-tier tier-${tierKey(e.tier)}`}>
                                <TierGem tier={e.tier} />
                                {tierFr(e.tier)}
                                <strong className="mono">{count(e.lp)} LP</strong>
                              </span>
                            </td>
                            <td className="mono">
                              <span className="lad-record">
                                {t("rank.wins", { n: e.wins })} {t("rank.losses", { n: e.losses })}
                              </span>
                              <span className={`wr-pill ${toned(e.games) ? wrTone(e.winRate) : ""}`}>{pct(e.winRate)}</span>
                            </td>
                            {kdas && <td className="num mono">{typeof e.kda === "number" ? ratio.format(e.kda) : "\u2014"}</td>}
                            {champs && (
                              <td>
                                <ChampRow ids={e.topChampions} catalog={catalog} />
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  {pages > 1 && (
                    <nav className="lad-pager" aria-label={t("ladder.pages")}>
                      <button type="button" className="seg" disabled={page === 0} onClick={() => setPage(page - 1)}>
                        {t("ladder.prev")}
                      </button>
                      {pageNumbers(page, pages).map((n, i) =>
                        n === null ? (
                          <span key={`gap-${i}`} className="muted" aria-hidden="true">
                            {"\u2026"}
                          </span>
                        ) : (
                          <button key={n} type="button" className="lad-num mono" aria-current={n === page ? "page" : undefined} aria-label={t("ladder.goto", { page: n + 1 })} onClick={() => setPage(n)}>
                            {n + 1}
                          </button>
                        ),
                      )}
                      <button type="button" className="seg" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>
                        {t("ladder.next")}
                      </button>
                      <span className="sr-only" role="status">
                        {t("ladder.page", { page: page + 1, pages })}
                      </span>
                    </nav>
                  )}
                </div>
              )}
            </>
          )}
        </>
      )}
    </main>
  );
}
