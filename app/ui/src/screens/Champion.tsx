import { useEffect, useState } from "react";
import { useBridge } from "../bridge";
import BuildPanel from "../components/BuildPanel";
import { statLabel } from "../components/home/stat-labels";
import { deltaPoints } from "../components/home/format";
import { roleShares } from "../components/tierlist/format";
import type { ChampionChange } from "../generated/ChampionChange";
import type { TierEntry } from "../generated/TierEntry";
import type { TierListResponse } from "../generated/TierListResponse";
import { count, pct, ROLE_LABEL } from "../format";
import { t } from "../i18n";
import { championImage, championName, profileErrorText } from "../profile-format";
import type { TabProps } from "../tabs";

type Load = { status: "loading" } | { status: "failed"; err: unknown } | { status: "ready"; data: TierListResponse };

const num = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2 });

/** Page d'un champion : chiffres par voie (tier list), changements du patch, build pendant la sélection. */
export default function Champion({ state, catalog, championId, onNavigate }: TabProps) {
  const bridge = useBridge();
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [changes, setChanges] = useState<{ patch: string; change: ChampionChange | null } | null>(null);
  const ready = state !== null && championId !== null;
  const tier = state?.bracket ?? null;
  const max = state?.bracketMax ?? null;

  useEffect(() => {
    if (!ready) return;
    let alive = true;
    setLoad({ status: "loading" });
    bridge
      .getTierlist(null, tier, max, null)
      .then((data) => alive && setLoad({ status: "ready", data }))
      .catch((err: unknown) => {
        console.error("get_tierlist", err);
        if (alive) setLoad({ status: "failed", err });
      });
    return () => {
      alive = false;
    };
  }, [bridge, ready, tier, max, championId]);

  // Changements du patch : facultatif (ancien serveur ou erreur : la section n'apparaît pas).
  useEffect(() => {
    if (championId === null) return;
    let alive = true;
    setChanges(null);
    bridge
      .getPatchChanges()
      .then((p) => alive && setChanges({ patch: p.patch, change: p.champions.find((c) => c.championId === championId) ?? null }))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [bridge, championId]);

  if (championId === null) {
    return (
      <main className="champion" aria-label={t("tab.champion")}>
        <p role="status" className="card">
          {t("champpage.none")}
        </p>
      </main>
    );
  }
  const name = championName(catalog, championId, "");
  const img = championImage(catalog, championId, "");
  const entries: TierEntry[] =
    load.status === "ready" ? load.data.entries.filter((e) => e.championId === championId).sort((a, b) => b.games - a.games) : [];
  const shares = load.status === "ready" ? roleShares(load.data.entries) : new Map<string, number>();
  const hasPrevious = load.status === "ready" && load.data.previousPatch !== null;
  // Le build vient de la sélection en cours : il n'existe que pour le champion sélectionné.
  const stats = state?.stats && state.stats.championId === championId ? state.stats : null;
  const canImport = stats !== null && state?.selection?.championId === championId;

  return (
    <main className="champion" aria-label={name}>
      <div className="card champ-head">
        <button type="button" className="seg" onClick={() => onNavigate("tierlist")}>
          {t("champpage.back")}
        </button>
        {img && <img src={img} alt="" width="56" height="56" />}
        <h1>{name}</h1>
      </div>

      {load.status === "loading" ? (
        <p role="status" className="muted">
          {t("champpage.loading")}
        </p>
      ) : load.status === "failed" ? (
        <p role="alert" className="card">
          {load.err === "unreachable" ? t("champpage.unreachable") : profileErrorText(load.err)}
        </p>
      ) : entries.length === 0 ? (
        <p role="status" className="card">
          {t("champpage.noData")}
        </p>
      ) : (
        <section className="card" aria-label={t("champpage.lanes")}>
          <ul className="champ-lanes">
            {entries.map((e) => {
              const share = shares.get(`${e.championId}:${e.role}`);
              return (
                <li key={e.role} className="champ-lane">
                  <strong>
                    {t("champpage.lane", { role: ROLE_LABEL[e.role], share: share === undefined ? "\u2014" : pct(share) })}
                  </strong>
                  <span>
                    <span className="tl-grade">{e.grade}</span> <span className="muted">{t("champpage.games", { n: count(e.games) })}</span>
                  </span>
                  <span className="mono">
                    {t("champpage.winRate")} {pct(e.winRate)}
                    {hasPrevious && e.winRateDelta != null && e.winRateDelta !== 0 && (
                      <span className="muted"> {"\u00b7"} {t("champpage.vsPrevious", { delta: deltaPoints(e.winRateDelta) })}</span>
                    )}
                  </span>
                  <span className="mono muted">
                    {t("champpage.pickRate")} {pct(e.pickRate)} {"\u00b7"} {t("champpage.banRate")} {pct(e.banRate)}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {changes && (
        <section className="card" aria-label={t("champpage.changes", { patch: changes.patch })}>
          <h2 className="label">{t("champpage.changes", { patch: changes.patch })}</h2>
          {changes.change ? (
            <ul className="pc-entry">
              {changes.change.stats.map((s) => (
                <li key={s.stat}>
                  <span>{statLabel(s.stat)}</span>
                  <span className="mono">
                    {num.format(s.before)} {"\u2192"} {num.format(s.after)}{" "}
                    <span aria-hidden="true">{s.after > s.before ? "\u25b2" : "\u25bc"}</span>
                    <span className="sr-only">{s.after > s.before ? t("patchchanges.up") : t("patchchanges.down")}</span>
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">{t("champpage.noChanges", { patch: changes.patch })}</p>
          )}
        </section>
      )}

      <section className="card" aria-label={t("champpage.build")}>
        {stats ? (
          <>
            <BuildPanel stats={stats} labels={state?.labels ?? null} viewKey={`${stats.championId}:${stats.role}`} />
            {canImport && (
              <button type="button" className="seg wide" onClick={() => void bridge.importNow()}>
                {t("champpage.import")}
              </button>
            )}
          </>
        ) : (
          <p className="muted">{t("champpage.buildOnlyInSelect")}</p>
        )}
      </section>
      <p className="muted">{t("champpage.matchups")}</p>
    </main>
  );
}
