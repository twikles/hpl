import { useEffect, useState } from "react";
import { useBridge } from "../bridge";
import Podium, { nameOf } from "../components/ladder/Podium";
import RoleIcon from "../components/tierlist/RoleIcon";
import type { LadderEntry } from "../generated/LadderEntry";
import type { LadderQueue } from "../generated/LadderQueue";
import type { LadderResponse } from "../generated/LadderResponse";
import type { Role } from "../generated/Role";
import { count, pct, ROLE_BUTTONS, ROLE_LABEL } from "../format";
import { t } from "../i18n";
import { profileErrorText, tierFr } from "../profile-format";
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

  return (
    <main className="ladder" aria-label={t("ladder.title")}>
      <h1 className="sr-only">{t("tab.ladder")}</h1>
      <section className="card tl-bar">
        <div className="tl-roles" role="group" aria-label={t("ladder.queues")}>
          {QUEUES.map((q) => (
            <button key={q.id} type="button" className="seg" aria-pressed={queue === q.id} onClick={() => setQueue(q.id)}>
              {t(q.label)}
            </button>
          ))}
        </div>
        {roles && (
          <div className="tl-roles" role="group" aria-label={t("ladder.roles")}>
            <button type="button" className="seg" aria-pressed={role === null} onClick={() => setRole(null)}>
              {t("ladder.allRoles")}
            </button>
            {ROLE_BUTTONS.map((r) => (
              <button key={r.role} type="button" className="seg" aria-pressed={role === r.role} aria-label={ROLE_LABEL[r.role]} onClick={() => setRole(r.role)}>
                <RoleIcon role={r.role} /> {r.short}
              </button>
            ))}
          </div>
        )}
        {data && !isEmpty && (
          <span className="muted">
            {t("ladder.updated", {
              n: count(data.total),
              date: data.updatedAt === null ? "\u2014" : new Date(data.updatedAt).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" }),
            })}
          </span>
        )}
      </section>

      {load.status === "failed" ? (
        <section className="card home-empty">
          <p role="alert">{load.err === "unreachable" ? t("ladder.unreachable") : profileErrorText(load.err)}</p>
          <div className="home-actions">
            <button type="button" className="seg wide" onClick={() => setNonce((n) => n + 1)}>
              {t("common.retry")}
            </button>
            <button type="button" className="seg wide" onClick={onSettings}>
              {t("common.openSettings")}
            </button>
          </div>
        </section>
      ) : !data ? (
        <p role="status" className="muted">
          {t("ladder.loading")}
        </p>
      ) : isEmpty ? (
        <p role="status" className="card">
          {t("ladder.empty")}
        </p>
      ) : (
        <>
          {data.podium.length > 0 && (
            <section className="card">
              <Podium entries={data.podium} catalog={catalog} onOpen={open} />
            </section>
          )}
          {data.entries.length > 0 && (
            <section className="card tl-card">
              <div className="tl-scroll">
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
                              <button type="button" className="tl-sort" aria-label={t("ladder.open", { name })} onClick={() => open(e)}>
                                {name}
                              </button>
                            ) : (
                              <span className="muted">{t("ladder.unnamed")}</span>
                            )}
                          </th>
                          {roles && <td>{e.mainRole ? ROLE_LABEL[e.mainRole] : "\u2014"}</td>}
                          <td>{tierFr(e.tier)}</td>
                          <td className="num mono">{count(e.lp)}</td>
                          <td className="num mono">
                            {e.wins} / {e.losses}
                          </td>
                          <td className="num mono">{pct(e.winRate)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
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
            </section>
          )}
        </>
      )}
    </main>
  );
}
