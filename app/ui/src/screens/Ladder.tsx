import { tip } from "../ui/Tips";
import { rowClick } from "../components/tierlist/rowClick";
import Glider from "../components/Glider";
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
import type { Region } from "../generated/Region";
import type { Role } from "../generated/Role";
import { count, initials, pct, ROLE_LABEL, toned } from "../format";
import { t, LOCALE, numberFormat } from "../i18n";
import { isTransient } from "../retry";
import { profileErrorText, profileIconUrl, tierFr, tierKey } from "../profile-format";
import { centeredOf } from "../components/home/dash/dash-data";
import { useScene } from "../scene/store";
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

type Load = { status: "loading" } | { status: "failed"; err: unknown } | { status: "ready"; data: LadderResponse; key: string };

const QUEUES: readonly { id: LadderQueue; label: "ladder.queue.solo" | "ladder.queue.flex" }[] = [
  { id: "solo", label: "ladder.queue.solo" },
  { id: "flex", label: "ladder.queue.flex" },
];

export default function Ladder({ catalog, onSearch, onNavigate, onSettings, ladder = LADDER_VIEW, onLadder }: TabProps) {
  const bridge = useBridge();
  const [queue, setQueue] = useState<LadderQueue>("solo");
  const [role, setRole] = useState<Role | null>(null);
  // `null` : la région des réglages.
  const [picked, setPicked] = useState<Region | null>(null);
  const [own, setOwn] = useState<Region | null>(null);
  const [pro, setPro] = useState(false);
  const [page, setPage] = useState(0);
  const [nonce, setNonce] = useState(0);
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const otp = ladder.otp;
  const wanted = JSON.stringify([queue, role, picked, pro]);
  useEffect(() => {
    if (otp) return;
    let alive = true;
    const args: Parameters<typeof bridge.getLeaderboard> = pro ? [queue, role, picked, true] : [queue, role, picked];
    const kept = bridge.peek?.("getLeaderboard", ...args);
    // Les lignes restent (grisées) ; le squelette ne sert qu'au premier chargement.
    if (kept) setLoad({ status: "ready", data: kept, key: wanted });
    else setLoad((prev) => (prev.status === "ready" ? prev : { status: "loading" }));
    setPage(0);
    bridge
      .getLeaderboard(...args)
      .then((data) => alive && setLoad({ status: "ready", data, key: wanted }))
      .catch((err: unknown) => {
        console.error("get_leaderboard", err);
        if (alive && !(kept && isTransient(err))) setLoad({ status: "failed", err });
      });
    return () => {
      alive = false;
    };
  }, [bridge, queue, role, picked, pro, nonce, otp]);

  // La recherche d'un profil suit la région des réglages, pas celle du classement.
  useEffect(() => {
    let alive = true;
    bridge
      .getSettings()
      .then((s) => alive && setOwn(s.region))
      .catch((err: unknown) => console.error("get_settings", err));
    return () => {
      alive = false;
    };
  }, [bridge]);

  const openPlayer = (gameName: string, tagLine: string) => {
    onSearch({ gameName, tagLine });
    onNavigate("profile");
  };
  const open = (e: LadderEntry) => {
    // Une ligne de l'ancien filtre peut venir d'une autre région.
    if (busy) return;
    if (e.gameName && e.tagLine) openPlayer(e.gameName, e.tagLine);
  };
  const data = load.status === "ready" ? load.data : null;
  // Le premier du classement prête son champion à la teinte de l'écran.
  const lead = data?.podium[0]?.topChampions[0];
  useScene(lead === undefined ? null : centeredOf(catalog, lead, ""), "veil");
  const busy = load.status === "ready" && load.key !== wanted;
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
  const shownRegion: Region | null = picked ?? (data ? (regionName(data.region) === "KR" ? "kr" : "euw") : own);
  const elsewhere = own !== null && shownRegion !== null && shownRegion !== own;
  const filtered = role !== null || pro;

  return (
    <main className="page ladder" aria-label={t("ladder.title")}>
      <PageHead title={t("tab.ladder")}>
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
          <section className="filterbar">
            {roles && <RoleFilter label={t("ladder.roles")} allLabel={t("ladder.allRoles")} value={role} onChange={setRole} />}
            <div className="seg-group lad-region" role="group" aria-label={t("ladder.region")}>
              <Glider />
              <span className="muted">{t("ladder.region")}</span>
              {(["euw", "kr"] as const).map((r) => (
                <button key={r} type="button" aria-pressed={shownRegion === r} onClick={() => setPicked(r)}>
                  {t(r === "kr" ? "settings.regionKr" : "settings.regionEuw")}
                </button>
              ))}
            </div>
            {(pro || data?.proAvailable) && (
              <label className="lad-pro">
                <input type="checkbox" role="switch" checked={pro} onChange={(e) => setPro(e.target.checked)} />
                {t("ladder.pro")}
              </label>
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
          {data && roles && data.roleKnown > 0 && <p className="muted lad-note">{t("ladder.roleKnown", { n: count(data.roleKnown) })}</p>}
          {elsewhere && data && !isEmpty && <p className="muted lad-note">{t("ladder.otherRegion")}</p>}

          {load.status === "failed" ? (
            <EmptyBox>
              <p role="alert">{load.err === "unreachable" ? t("ladder.unreachable") : profileErrorText(load.err)}</p>
              <div className="home-actions">
                <button type="button" className="seg wide" onClick={() => setNonce((n) => n + 1)}>
                  {t("common.retry")}
                </button>
                <button type="button" className="seg wide" onClick={() => onSettings("server")}>
                  {t("common.openSettings")}
                </button>
              </div>
            </EmptyBox>
          ) : !data || (busy && isEmpty) ? (
            <LadderSkeleton label={t("ladder.loading")} bar={!roles} />
          ) : isEmpty ? (
            <EmptyBox>
              <p role="status">{t(filtered ? "ladder.noMatch" : "ladder.empty")}</p>
            </EmptyBox>
          ) : (
            <>
              {data.podium.length > 0 && <Podium entries={data.podium} region={region} catalog={catalog} onOpen={elsewhere ? undefined : open} />}
              {data.entries.length > 0 && (
                <div className="lad-list" aria-busy={busy || undefined}>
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
                          <tr key={e.puuid} className={name && !elsewhere ? "is-clickable" : undefined} onClick={name && !elsewhere ? rowClick(() => open(e)) : undefined}>
                            <td className="num mono muted">{e.rank}</td>
                            <th scope="row">
                              <span className="lad-zone">{region}</span>
                              <span className="lad-avatar" aria-hidden="true">
                                <GameIcon src={e.profileIconId === null ? undefined : profileIconUrl(catalog, e.profileIconId)} fallback={initials(e.gameName ?? "?").slice(0, 1)} />
                              </span>
                              {name && !elsewhere ? (
                                <button type="button" className="tl-open lad-player" aria-label={t("ladder.open", { name })} onClick={() => open(e)}>
                                  <strong>{e.gameName}</strong>
                                  <small className="muted">#{e.tagLine}</small>
                                </button>
                              ) : (
                                <span className={name ? "lad-player" : "muted"}>{name ?? t("ladder.unnamed")}</span>
                              )}
                              {e.pro && <span className="lad-probadge">{t("ladder.pro")}</span>}
                            </th>
                            {lanes && (
                              <td>
                                {e.mainRole ? (
                                  <span className="lad-lane" {...tip(ROLE_LABEL[e.mainRole])}>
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
