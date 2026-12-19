import { useEffect, useMemo, useState } from "react";
import { useBridge } from "../bridge";
import RoleIcon from "../components/tierlist/RoleIcon";
import TierTable from "../components/tierlist/TierTable";
import { buildRows, sortRows, type SortDir, type SortKey } from "../components/tierlist/format";
import { ENOUGH_MATCHES } from "../components/home/format";
import type { Bracket } from "../generated/Bracket";
import type { Role } from "../generated/Role";
import type { TierListResponse } from "../generated/TierListResponse";
import { BRACKET_OPTIONS, count, ROLE_BUTTONS, ROLE_LABEL } from "../format";
import { t } from "../i18n";
import { championName, profileErrorText } from "../profile-format";
import type { TabProps } from "../tabs";

type Load = { status: "loading" } | { status: "failed"; err: unknown } | { status: "ready"; data: TierListResponse };

/** Tier list du patch : toutes les voies sont demandées une fois, voie et recherche filtrent côté écran. */
export default function TierList({ state, catalog, onSettings }: TabProps) {
  const bridge = useBridge();
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [nonce, setNonce] = useState(0);
  const [role, setRole] = useState<Role | null>(null);
  const [bracket, setBracket] = useState<Bracket | null>(null);
  const [patch, setPatch] = useState<string | null>(null);
  const [known, setKnown] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; dir: SortDir }>({ key: "rank", dir: "asc" });
  const ready = state !== null;
  const tier = bracket ?? state?.bracket ?? null;
  const max = bracket ? null : (state?.bracketMax ?? null);

  useEffect(() => {
    if (!ready) return;
    let alive = true;
    setLoad({ status: "loading" });
    bridge
      .getTierlist(null, tier, max, patch)
      .then((data) => {
        if (!alive) return;
        setKnown((k) => {
          const all = new Set([...k, data.patch, ...(data.previousPatch ? [data.previousPatch] : [])]);
          return [...all].sort((a, b) => cmpPatch(b, a));
        });
        setLoad({ status: "ready", data });
      })
      .catch((err: unknown) => {
        console.error("get_tierlist", err);
        if (alive) setLoad({ status: "failed", err });
      });
    return () => {
      alive = false;
    };
  }, [bridge, ready, tier, max, patch, nonce]);

  const data = load.status === "ready" ? load.data : null;
  const rows = useMemo(
    () =>
      data
        ? sortRows(
            buildRows({ entries: data.entries, role, query, nameOf: (id) => championName(catalog, id, "") }),
            sort.key,
            sort.dir,
          )
        : [],
    [data, role, query, catalog, sort],
  );

  return (
    <main className="tierlist" aria-label={t("tierlist.title")}>
      <section className="card tl-bar" aria-label={t("tierlist.filters")}>
        <div className="tl-roles" role="group" aria-label={t("tierlist.roles")}>
          <button type="button" className="seg" aria-pressed={role === null} onClick={() => setRole(null)}>
            <RoleIcon role={null} /> {t("tierlist.allRoles")}
          </button>
          {ROLE_BUTTONS.map((r) => (
            <button
              key={r.role}
              type="button"
              className="seg"
              aria-pressed={role === r.role}
              aria-label={ROLE_LABEL[r.role]}
              title={ROLE_LABEL[r.role]}
              onClick={() => setRole(r.role)}
            >
              <RoleIcon role={r.role} /> {r.short}
            </button>
          ))}
        </div>
        <label className="tl-field">
          <span className="label">{t("tierlist.bracket")}</span>
          <select value={tier ?? ""} onChange={(e) => setBracket(e.target.value as Bracket)}>
            {tier === null && <option value="" />}
            {BRACKET_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <label className="tl-field">
          <span className="label">{t("tierlist.patch")}</span>
          <select value={patch ?? data?.patch ?? ""} onChange={(e) => setPatch(e.target.value)} disabled={known.length === 0}>
            {known.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </label>
        <label className="tl-field grow">
          <span className="label">{t("tierlist.search")}</span>
          <input
            type="search"
            value={query}
            placeholder={t("tierlist.searchPlaceholder")}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        {/* Le serveur écarte déjà les couples sous le seuil de parties : rien à afficher de plus. */}
        <label className="tl-offmeta" title={t("tierlist.offMetaWhy")}>
          <input type="checkbox" disabled aria-describedby="tl-offmeta-why" />
          <span>{t("tierlist.offMeta")}</span>
          <span id="tl-offmeta-why" className="sr-only">
            {t("tierlist.offMetaWhy")}
          </span>
        </label>
      </section>

      {load.status === "failed" ? (
        <section className="card home-empty">
          <p role="alert">{load.err === "unreachable" ? t("tierlist.unreachable") : profileErrorText(load.err)}</p>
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
          {t("tierlist.loading")}
        </p>
      ) : (
        <section className="card tl-card">
          <p className="muted tl-sub">
            {t("tierlist.sub", { patch: data.patch, n: count(data.matches) })}
            {data.previousPatch === null && <> {t("tierlist.noPrevious")}</>}
          </p>
          {data.matches < ENOUGH_MATCHES && (
            <p className="home-fill" role="status">
              {t("tierlist.fill", { n: count(ENOUGH_MATCHES - data.matches) })}
            </p>
          )}
          {data.entries.length === 0 ? (
            <p role="status">{t("tierlist.empty")}</p>
          ) : rows.length === 0 ? (
            <p role="status">{t("tierlist.noMatch")}</p>
          ) : (
            <TierTable
              rows={rows}
              catalog={catalog}
              sort={sort}
              onSort={(key, dir) => setSort({ key, dir })}
              hasPrevious={data.previousPatch !== null}
            />
          )}
        </section>
      )}
    </main>
  );
}

/** Compare deux patchs `26.10` / `26.9` numériquement. */
function cmpPatch(a: string, b: string): number {
  const [a1 = 0, a2 = 0] = a.split(".").map(Number);
  const [b1 = 0, b2 = 0] = b.split(".").map(Number);
  return a1 - b1 || a2 - b2;
}
