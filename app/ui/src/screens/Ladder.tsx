import Icon from "../components/Icon";
import { useEffect, useState } from "react";
import { useBridge } from "../bridge";
import ChampRow from "../components/ladder/ChampRow";
import Podium, { nameOf } from "../components/ladder/Podium";
import EmptyBox from "../components/page/EmptyBox";
import PageHead from "../components/page/PageHead";
import RoleFilter from "../components/page/RoleFilter";
import { TierGem } from "../components/profile/RankCard";
import RoleIcon from "../components/tierlist/RoleIcon";
import type { LadderEntry } from "../generated/LadderEntry";
import type { LadderQueue } from "../generated/LadderQueue";
import type { LadderResponse } from "../generated/LadderResponse";
import type { Role } from "../generated/Role";
import { count, pct, ROLE_LABEL } from "../format";
import { t } from "../i18n";
import { profileErrorText, tierFr, tierKey } from "../profile-format";
import type { TabProps } from "../tabs";

/** Places par page du tableau (le serveur renvoie déjà la liste ; la pagination se fait ici). */
export const PAGE_SIZE = 10;

type Load = { status: "loading" } | { status: "failed"; err: unknown } | { status: "ready"; data: LadderResponse };

const QUEUES: readonly { id: LadderQueue; label: "ladder.queue.solo" | "ladder.queue.flex" }[] = [
  { id: "solo", label: "ladder.queue.solo" },
  { id: "flex", label: "ladder.queue.flex" },
];

export default function Ladder({ catalog, onSearch, onNavigate, onSettings }: TabProps) {
  const bridge = useBridge();
  const [queue, setQueue] = useState<LadderQueue>("solo");
  const [role, setRole] = useState<Role | null>(null);
  const [page, setPage] = useState(0);
  const [nonce, setNonce] = useState(0);
  const [load, setLoad] = useState<Load>({ status: "loading" });
  useEffect(() => {
    let alive = true;
    setLoad({ status: "loading" });
    setPage(0);
    bridge
      .getLeaderboard(queue, role, null)
      .then((data) => alive && setLoad({ status: "ready", data }))
      .catch((err: unknown) => {
        console.error("get_leaderboard", err);
        if (alive) setLoad({ status: "failed", err });
      });
    return () => {
      alive = false;
    };
  }, [bridge, queue, role, nonce]);

  const open = (e: LadderEntry) => {
    if (!e.gameName || !e.tagLine) return;
    onSearch({ gameName: e.gameName, tagLine: e.tagLine });
    onNavigate("profile");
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

  // Colonne des champions seulement si le serveur en connaît pour au moins un joueur affiché.
  const champs = data !== null && data.entries.some((e) => e.topChampions.length > 0);

  return (
    <main className="page ladder" aria-label={t("ladder.title")}>
      <PageHead icon={<Icon name="trophy" size={22} />} title={t("tab.ladder")} subtitle={t("page.ladder.sub")}>
        <div className="head-tabs" role="group" aria-label={t("ladder.queues")}>
          {QUEUES.map((q) => (
            <button key={q.id} type="button" aria-pressed={queue === q.id} onClick={() => setQueue(q.id)}>
              {t(q.label)}
            </button>
          ))}
        </div>
      </PageHead>
      {(roles || (data && !isEmpty)) && (
        <section className="filterbar">
          {roles && <RoleFilter label={t("ladder.roles")} allLabel={t("ladder.allRoles")} value={role} onChange={setRole} />}
          {data && !isEmpty && (
            <span className="filterbar-info">
              {t("ladder.updated", {
                n: count(data.total),
                date: data.updatedAt === null ? "\u2014" : new Date(data.updatedAt).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" }),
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
        <EmptyBox pulse>
          <p role="status">{t("ladder.loading")}</p>
        </EmptyBox>
      ) : isEmpty ? (
        <EmptyBox>
          <p role="status">{t("ladder.empty")}</p>
        </EmptyBox>
      ) : (
        <>
          {data.podium.length > 0 && <Podium entries={data.podium} catalog={catalog} onOpen={open} />}
          {data.entries.length > 0 && (
            <div className="table-box">
              <table className="tl-table">
                <caption className="sr-only">{t("ladder.table")}</caption>
                <thead>
                  <tr>
                    <th scope="col" className="num">{t("ladder.col.rank")}</th>
                    <th scope="col">{t("ladder.col.player")}</th>
                    {roles && <th scope="col">{t("ladder.col.role")}</th>}
                    <th scope="col">{t("ladder.col.tier")}</th>
                    <th scope="col" className="num">{t("ladder.col.lp")}</th>
                    <th scope="col" className="num">{t("ladder.col.record")}</th>
                    <th scope="col" className="num">{t("ladder.col.winRate")}</th>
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
                          {name ? (
                            <button type="button" className="tl-open lad-player" aria-label={t("ladder.open", { name })} onClick={() => open(e)}>
                              {e.gameName}
                              <span className="muted">#{e.tagLine}</span>
                            </button>
                          ) : (
                            <span className="muted">{t("ladder.unnamed")}</span>
                          )}
                        </th>
                        {roles && (
                          <td>
                            {e.mainRole ? (
                              <span className="tl-lane">
                                <RoleIcon role={e.mainRole} />
                                <span>{ROLE_LABEL[e.mainRole]}</span>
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
                          </span>
                        </td>
                        <td className="num mono lad-lp">{count(e.lp)}</td>
                        <td className="num mono">
                          {e.wins} / {e.losses}
                        </td>
                        <td className="num mono">
                          <span className={e.winRate < 0.5 ? "wr-pill low" : "wr-pill"}>{pct(e.winRate)}</span>
                        </td>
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
                <nav className="lad-pager" aria-label={t("ladder.table")}>
                  <button type="button" className="seg" disabled={page === 0} onClick={() => setPage(page - 1)}>
                    {t("ladder.prev")}
                  </button>
                  <span className="muted">{t("ladder.page", { page: page + 1, pages })}</span>
                  <button type="button" className="seg" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>
                    {t("ladder.next")}
                  </button>
                </nav>
              )}
            </div>
          )}
        </>
      )}
    </main>
  );
}
