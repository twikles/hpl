import Icon from "../components/Icon";
import { useEffect, useState } from "react";
import { useBridge } from "../bridge";
import BuildPanel from "../components/BuildPanel";
import ChampionData from "../components/ChampionData";
import { statLabel } from "../components/home/stat-labels";
import Art from "../components/home/dash/Art";
import { splashOf } from "../components/home/dash/dash-data";
import EmptyBox from "../components/page/EmptyBox";
import Grade from "../components/page/Grade";
import PageHead from "../components/page/PageHead";
import RoleIcon from "../components/tierlist/RoleIcon";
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
      <main className="page champion" aria-label={t("tab.champion")}>
        <PageHead icon={<Icon name="champion" size={22} />} title={t("page.champion.title")} subtitle={t("page.champion.sub")} />
        <EmptyBox>
          <p role="status">{t("champpage.none")}</p>
        </EmptyBox>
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

  return (
    <main className="page champion" aria-label={name}>
      <PageHead icon={img ? <img src={img} alt="" width="36" height="36" /> : <Icon name="champion" size={22} />} title={name} subtitle={t("page.champion.sub")}>
        <button type="button" className="seg" onClick={() => onNavigate("tierlist")}>
          {t("champpage.back")}
        </button>
      </PageHead>

      {load.status === "loading" ? (
        <EmptyBox pulse>
          <p role="status">{t("champpage.loading")}</p>
        </EmptyBox>
      ) : load.status === "failed" ? (
        <EmptyBox>
          <p role="alert">{load.err === "unreachable" ? t("champpage.unreachable") : profileErrorText(load.err)}</p>
        </EmptyBox>
      ) : entries.length === 0 ? (
        <EmptyBox>
          <p role="status">{t("champpage.noData")}</p>
        </EmptyBox>
      ) : (
        <section className="dbox champ-hero" aria-label={t("champpage.lanes")}>
          <Art className="dbox-art" src={splashOf(catalog, championId, "")} />
          <ul className="champ-lanes">
            {entries.map((e) => {
              const share = shares.get(`${e.championId}:${e.role}`);
              return (
                <li key={e.role} className="champ-lane">
                  <strong>
                    <RoleIcon role={e.role} />{" "}
                    {t("champpage.lane", { role: ROLE_LABEL[e.role], share: share === undefined ? "\u2014" : pct(share) })}
                  </strong>
                  <span>
                    <Grade grade={e.grade} /> <span className="muted">{t("champpage.games", { n: count(e.games) })}</span>
                  </span>
                  <span className="mono champ-wr">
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
            <button type="button" className="seg wide" onClick={() => void bridge.importNow()}>
              {t("champpage.import")}
            </button>
          </>
        ) : (
          <p className="muted">{t("champpage.buildOnlyInSelect")}</p>
        )}
      </section>
      <ChampionData championId={championId} tier={tier} max={max} catalog={catalog} />
    </main>
  );
}
